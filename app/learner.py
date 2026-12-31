import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.crm_models import PaymentSchedule
from app.dependencies import StudioAccess
from app.models import Booking, BookingPayment, Schedule
from app.students import linked_student
from app.studio_settings import lock_studio


class PaymentInput(BaseModel):
    amount_minor: int = Field(strict=True, ge=1, le=100_000_000)


class PaymentRead(PaymentInput):
    model_config = ConfigDict(from_attributes=True)

    status: Literal["reported", "paid"]
    updated_at: datetime


class PortalBooking(BaseModel):
    id: uuid.UUID
    title: str
    room: str
    timezone: str
    starts_at: datetime
    status: Literal["confirmed", "waitlisted"]
    confirmed_at: datetime | None
    payment: PaymentRead | None
    schedule_id: uuid.UUID
    objective: str
    instructor_name: str
    ends_at: datetime
    format: Literal["group", "individual"]


class AvailableSchedule(BaseModel):
    id: uuid.UUID
    title: str
    objective: str
    room: str
    instructor_name: str
    format: Literal["group", "individual"]
    timezone: str
    starts_at: datetime
    ends_at: datetime
    capacity: int
    confirmed: int
    available_places: int
    waitlisted: int
    waitlist_enabled: bool
    my_booking_id: uuid.UUID | None
    my_booking_status: Literal["confirmed", "waitlisted"] | None
    my_confirmed_at: datetime | None


class StudentReminder(BaseModel):
    id: str
    kind: Literal["visit", "payment"]
    urgency: Literal["high", "medium", "low"]
    title: str
    subtitle: str
    due_at: datetime
    booking_id: uuid.UUID | None = None
    schedule_id: uuid.UUID | None = None
    payment_schedule_id: uuid.UUID | None = None
    amount_minor: int | None = None


class StudentPortalRead(BaseModel):
    bookings: list[PortalBooking]
    recent: list[PortalBooking]
    available_schedules: list[AvailableSchedule] = Field(default_factory=list)
    reminders: list[StudentReminder] = Field(default_factory=list)


class ParticipationRead(BaseModel):
    confirmed_at: datetime


def schedule_format(schedule: Schedule) -> Literal["group", "individual"]:
    title = schedule.plan["title"].casefold()
    return "individual" if schedule.capacity <= 2 or "индивидуал" in title or "персональн" in title else "group"


async def available_schedules(
    db: AsyncSession, organization_id: uuid.UUID, student_id: uuid.UUID | None = None, limit: int = 100,
) -> list[AvailableSchedule]:
    now = datetime.now(UTC)
    schedules = (await db.scalars(
        select(Schedule).where(
            Schedule.organization_id == organization_id, Schedule.cancelled_at.is_(None),
            Schedule.starts_at >= now, Schedule.starts_at <= now + timedelta(days=7),
        ).order_by(Schedule.starts_at, Schedule.id).limit(limit),
    )).all()
    ids = [row.id for row in schedules]
    totals = {
        schedule_id: (confirmed, waitlisted)
        for schedule_id, confirmed, waitlisted in await db.execute(select(
            Booking.schedule_id, func.count().filter(Booking.status == "confirmed"),
            func.count().filter(Booking.status == "waitlisted"),
        ).where(Booking.schedule_id.in_(ids)).group_by(Booking.schedule_id))
    }
    mine = {}
    if student_id is not None:
        rows = await db.scalars(select(Booking).where(
            Booking.schedule_id.in_(ids), Booking.student_id == student_id, Booking.status != "cancelled",
        ))
        mine = {row.schedule_id: row for row in rows}

    def entry(schedule):
        booking = mine.get(schedule.id)
        confirmed, waitlisted = totals.get(schedule.id, (0, 0))
        return AvailableSchedule(
            id=schedule.id, title=schedule.plan["title"], objective=schedule.plan.get("objective", ""),
            room=schedule.room, instructor_name=schedule.instructor_name, format=schedule_format(schedule),
            timezone=schedule.timezone, starts_at=schedule.starts_at, ends_at=schedule.ends_at,
            capacity=schedule.capacity, confirmed=confirmed, waitlisted=waitlisted,
            available_places=max(0, schedule.capacity - confirmed),
            waitlist_enabled=schedule.waitlist_enabled, my_booking_id=booking.id if booking else None,
            my_booking_status=booking.status if booking else None,
            my_confirmed_at=booking.confirmed_by_student_at if booking else None,
        )

    return [entry(schedule) for schedule in schedules]


async def student_reminders(db, org_id, student_id, bookings, now):
    reminders = []
    for booking in bookings:
        if booking.status != "confirmed" or booking.starts_at > now + timedelta(days=7):
            continue
        if booking.confirmed_at is None:
            reminders.append(StudentReminder(
                id=f"rem-visit-{booking.id}", kind="visit",
                urgency="high" if booking.starts_at <= now + timedelta(days=1) else "medium",
                title=f"Подтвердите посещение: {booking.title}", subtitle=f"{booking.room} · {booking.instructor_name}",
                due_at=booking.starts_at, booking_id=booking.id, schedule_id=booking.schedule_id,
            ))
        if booking.payment is None:
            reminders.append(StudentReminder(
                id=f"rem-pay-booking-{booking.id}", kind="payment",
                urgency="high" if booking.starts_at <= now + timedelta(days=2) else "low",
                title=f"Оплата занятия: {booking.title}", subtitle="Оплата пока не отмечена",
                due_at=booking.starts_at, booking_id=booking.id, schedule_id=booking.schedule_id,
            ))
    ledger = await db.scalars(select(PaymentSchedule).where(
        PaymentSchedule.organization_id == org_id, PaymentSchedule.student_id == student_id,
        PaymentSchedule.paid_amount_minor < PaymentSchedule.base_amount_minor - PaymentSchedule.discount_minor,
        PaymentSchedule.reported_amount_minor.is_(None),
    ))
    for row in ledger:
        overdue = row.due_date is not None and row.due_date < now
        reminders.append(StudentReminder(
            id=f"rem-pay-ps-{row.id}", kind="payment", urgency="high" if overdue else "medium",
            title=f"Платёж по абонементу: {row.title}",
            subtitle="Срок оплаты наступил" if overdue else "Остаток по графику платежей",
            due_at=row.due_date or now + timedelta(days=7), schedule_id=row.schedule_id,
            payment_schedule_id=row.id, amount_minor=row.base_amount_minor - row.discount_minor - row.paid_amount_minor,
        ))
    priority = {"high": 0, "medium": 1, "low": 2}
    return sorted(reminders, key=lambda row: (priority[row.urgency], row.due_at, row.id))


async def student_portal_data(
    db: AsyncSession, access: StudioAccess, *, include_calendar: bool = False,
) -> StudentPortalRead:
    student = await linked_student(db, access)
    now = datetime.now(UTC)
    query = (
        select(Booking, Schedule, BookingPayment)
        .join(Schedule, Schedule.id == Booking.schedule_id)
        .outerjoin(BookingPayment, BookingPayment.booking_id == Booking.id)
        .where(
            Booking.student_id == student.id, Schedule.organization_id == access[0].id,
            Schedule.cancelled_at.is_(None),
        )
    )
    future = await db.execute(query.where(
        Schedule.starts_at >= now, Schedule.starts_at <= now + timedelta(days=14 if include_calendar else 7),
        Booking.status.in_(("confirmed", "waitlisted")),
    ).order_by(Schedule.starts_at, Schedule.id).limit(50))
    recent = await db.execute(query.where(
        Schedule.starts_at < now, Schedule.starts_at >= now - timedelta(days=30), Booking.status == "confirmed",
    ).order_by(Schedule.starts_at.desc(), Schedule.id).limit(30))

    def rows(result):
        return [
            PortalBooking(
                id=booking.id, title=schedule.plan["title"], room=schedule.room, timezone=schedule.timezone,
                starts_at=schedule.starts_at, ends_at=schedule.ends_at, instructor_name=schedule.instructor_name,
                schedule_id=schedule.id, objective=schedule.plan.get("objective", ""), format=schedule_format(schedule),
                status=booking.status, confirmed_at=booking.confirmed_by_student_at,
                payment=PaymentRead.model_validate(payment) if payment else None,
            )
            for booking, schedule, payment in result
        ]

    result = StudentPortalRead(bookings=rows(future), recent=rows(recent))
    if include_calendar:
        calendar = await available_schedules(db, access[0].id, student.id)
        reminders = await student_reminders(db, access[0].id, student.id, result.bookings, now)
        if calendar:
            result.available_schedules = calendar
        if reminders:
            result.reminders = reminders
    return result


async def own_confirmed_booking(
    db: AsyncSession, access: StudioAccess, booking_id: uuid.UUID,
) -> tuple[Booking, Schedule]:
    student = await linked_student(db, access)
    row = (await db.execute(
        select(Booking, Schedule).join(Schedule, Schedule.id == Booking.schedule_id)
        .where(Booking.id == booking_id, Booking.student_id == student.id,
               Schedule.organization_id == access[0].id),
    )).one_or_none()
    if row is None:
        raise HTTPException(404, "Booking not found")
    booking, schedule = row
    if booking.status != "confirmed" or schedule.cancelled_at is not None:
        raise HTTPException(409, "Booking is not confirmed")
    return booking, schedule


async def confirm_participation(db: AsyncSession, access: StudioAccess, booking_id: uuid.UUID) -> datetime:
    await lock_studio(db, access[0].id)
    booking, schedule = await own_confirmed_booking(db, access, booking_id)
    now = datetime.now(UTC)
    if schedule.starts_at <= now:
        raise HTTPException(409, "Schedule is closed for booking changes")
    if booking.confirmed_by_student_at is None:
        booking.confirmed_by_student_at = now
    await db.commit()
    return booking.confirmed_by_student_at


async def save_payment(db: AsyncSession, booking_id: uuid.UUID, amount_minor: int, paid: bool) -> PaymentRead:
    receipt = await db.get(BookingPayment, booking_id)
    status = "paid" if paid else "reported"
    if receipt and receipt.status == "paid" and not paid:
        raise HTTPException(409, "Payment is already verified")
    if not receipt:
        receipt = BookingPayment(
            booking_id=booking_id, status=status, amount_minor=amount_minor, updated_at=datetime.now(UTC),
        )
        db.add(receipt)
    elif receipt.status != status or receipt.amount_minor != amount_minor:
        receipt.status, receipt.amount_minor, receipt.updated_at = status, amount_minor, datetime.now(UTC)
    await db.commit()
    return PaymentRead.model_validate(receipt)


async def report_payment(
    db: AsyncSession, access: StudioAccess, booking_id: uuid.UUID, amount_minor: int,
) -> PaymentRead:
    await lock_studio(db, access[0].id)
    booking, schedule = await own_confirmed_booking(db, access, booking_id)
    if schedule.starts_at < datetime.now(UTC) - timedelta(days=30):
        raise HTTPException(409, "Payment reporting period has ended")
    return await save_payment(db, booking.id, amount_minor, paid=False)
