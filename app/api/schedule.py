import uuid
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import case, func, or_, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, defer

from app.api.classes import find_class
from app.class_schemas import ClassPlanInput
from app.core.db import get_db
from app.dependencies import (
    ADMIN_ROLES,
    INSTRUCTOR_ROLES,
    StudioAccess,
    admin_access,
    student_access,
    studio_access,
)
from app.learner import PaymentInput, PaymentRead, save_payment
from app.models import Booking, BookingPayment, Membership, Schedule, Student, StudentHealth, User
from app.practice import audit_health, check_practice
from app.schedule_schemas import (
    AttendanceInput,
    BookingPage,
    BookingRead,
    BookInput,
    InstructorRead,
    ScheduleCreate,
    ScheduleDetail,
    ScheduleEdit,
    SchedulePage,
    ScheduleRead,
    WorkedMinutesInput,
)
from app.students import find_student, linked_student, student_name
from app.studio_schemas import ExerciseSettings
from app.studio_settings import lock_studio, studio_config
from app.teacher_scope import instructor as lookup_instructor
from app.teacher_scope import teacher_scope

router = APIRouter()


def local_time(value: datetime, zone: ZoneInfo) -> datetime:
    candidates = set()
    for fold in (0, 1):
        instant = value.replace(tzinfo=zone, fold=fold).astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == value:
            candidates.add(instant)
    if len(candidates) != 1:
        raise HTTPException(422, "Local time is ambiguous or does not exist")
    return candidates.pop()


async def require_slot_available(
    db: AsyncSession, organization_id: uuid.UUID, payload: ScheduleEdit,
    room_key: str, first: datetime, last: datetime, schedule_id: uuid.UUID | None = None,
) -> None:
    query = select(Schedule.id).where(
        Schedule.organization_id == organization_id, Schedule.cancelled_at.is_(None),
        Schedule.starts_at < last, Schedule.ends_at > first,
        or_(Schedule.room_key == room_key, Schedule.instructor_id == payload.instructor_id),
    )
    if schedule_id is not None:
        query = query.where(Schedule.id != schedule_id)
    if await db.scalar(query.limit(1)) is not None:
        raise HTTPException(409, "Instructor or room already booked")


def summary(schedule: Schedule, confirmed: int = 0, waitlisted: int = 0) -> ScheduleRead:
    return ScheduleRead(
        id=schedule.id, series_id=schedule.series_id, class_id=schedule.class_id, class_version=schedule.class_version,
        title=schedule.plan["title"], instructor_id=schedule.instructor_id,
        instructor_name=schedule.instructor_name, room=schedule.room, timezone=schedule.timezone,
        starts_at=schedule.starts_at, ends_at=schedule.ends_at, capacity=schedule.capacity,
        waitlist_enabled=schedule.waitlist_enabled, cancelled_at=schedule.cancelled_at,
        confirmed=confirmed, waitlisted=waitlisted,
        worked_minutes=schedule.worked_minutes,
    )


async def counts(db: AsyncSession, schedule_ids: list[uuid.UUID]) -> dict[tuple[uuid.UUID, str], int]:
    if not schedule_ids:
        return {}
    rows = await db.execute(
        select(Booking.schedule_id, Booking.status, func.count()).where(
            Booking.schedule_id.in_(schedule_ids), Booking.status.in_(("confirmed", "waitlisted")),
        ).group_by(Booking.schedule_id, Booking.status),
    )
    return {(schedule_id, status): count for schedule_id, status, count in rows}


async def find_schedule(db: AsyncSession, organization_id: uuid.UUID, schedule_id: uuid.UUID) -> Schedule:
    schedule = await db.scalar(select(Schedule).where(
        Schedule.id == schedule_id, Schedule.organization_id == organization_id,
    ))
    if schedule is None:
        raise HTTPException(404, "Schedule not found")
    return schedule


@router.get("/schedules", response_model=SchedulePage)
async def list_schedules(
    start: date | None = None,
    days: int = Query(default=7, ge=1, le=31),
    limit: int = Query(default=30, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    config = await studio_config(db, organization_id)
    zone = ZoneInfo(config.timezone)
    start = start or datetime.now(zone).date()
    if not 1900 <= start.year <= 9998:
        raise HTTPException(422, "Schedule date outside supported range")
    end = start + timedelta(days=days)
    first = datetime.combine(start, time.min, tzinfo=zone)
    last = datetime.combine(end, time.min, tzinfo=zone)
    query = select(Schedule).options(defer(Schedule.exercises)).where(
        Schedule.organization_id == organization_id, Schedule.starts_at >= first, Schedule.starts_at < last,
    )
    if scope:
        query = query.where(Schedule.instructor_id == scope)
    entries = (await db.scalars(query.order_by(Schedule.starts_at, Schedule.id).offset(offset).limit(limit + 1))).all()
    entries_to_show = entries[:limit]
    stats = await counts(db, [entry.id for entry in entries_to_show])
    return SchedulePage(
        timezone=config.timezone, start=start, end=end,
        items=[summary(entry, stats.get((entry.id, "confirmed"), 0), stats.get((entry.id, "waitlisted"), 0))
               for entry in entries_to_show],
        has_more=len(entries) > limit,
    )


@router.get("/schedules/instructors", response_model=list[InstructorRead])
async def list_instructors(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    return (await db.execute(
        select(User.id, User.full_name).join(Membership, Membership.user_id == User.id)
        .where(Membership.organization_id == access[0].id, Membership.role.in_(INSTRUCTOR_ROLES), User.is_active)
        .distinct().order_by(User.full_name, User.id).offset(offset).limit(limit),
    )).mappings().all()


@router.post("/schedules", response_model=ScheduleRead, status_code=201)
async def create_schedule(
    payload: ScheduleCreate,
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    await lock_studio(db, organization_id)
    config = await studio_config(db, organization_id)
    if payload.timezone != config.timezone:
        raise HTTPException(409, "Studio timezone changed")
    zone = ZoneInfo(config.timezone)
    starts_at, ends_at = local_time(payload.starts_at, zone), local_time(payload.ends_at, zone)
    existing = await db.get(Schedule, payload.id)
    if existing is not None:
        fields = payload.model_dump(exclude={"starts_at", "ends_at", "occurrences"})
        series_count = await db.scalar(
            select(func.count()).select_from(Schedule).where(
                Schedule.organization_id == organization_id, Schedule.series_id == payload.id,
            ),
        ) if existing.series_id == payload.id else int(existing.series_id is None)
        if existing.organization_id != organization_id or any(
            getattr(existing, key) != value for key, value in fields.items()
        ) or (existing.starts_at, existing.ends_at) != (starts_at, ends_at) or series_count != payload.occurrences:
            raise HTTPException(409, "Schedule identifier already used")
        response.status_code = 200
        stats = await counts(db, [existing.id])
        return summary(existing, stats.get((existing.id, "confirmed"), 0), stats.get((existing.id, "waitlisted"), 0))
    if starts_at <= datetime.now(UTC) or ends_at - starts_at > timedelta(hours=12):
        raise HTTPException(422, "Schedule must be in the future and at most twelve hours")
    plan = await find_class(db, organization_id, payload.class_id, lock=True, shared=True)
    if plan.version != payload.class_version:
        raise HTTPException(409, "Class plan changed")
    if plan.is_template or not plan.blocks:
        raise HTTPException(422, "Choose a saved class plan with blocks")
    snapshot = ClassPlanInput.model_validate(plan)
    minimum_duration = timedelta(minutes=sum(block.minutes for block in snapshot.blocks))
    catalog = {exercise.id: exercise for exercise in config.exercises}
    ids = dict.fromkeys(block.exercise_id for block in snapshot.blocks)
    if not ids.keys() <= catalog.keys():
        raise HTTPException(422, "Exercise is unavailable in this studio")
    instructor = await db.scalar(
        select(User.full_name).join(Membership, Membership.user_id == User.id).where(
            User.id == payload.instructor_id, User.is_active,
            Membership.organization_id == organization_id, Membership.role.in_(INSTRUCTOR_ROLES),
        ),
    )
    if instructor is None:
        raise HTTPException(422, "Instructor is unavailable in this studio")
    room_key = " ".join(payload.room.casefold().split())
    series_id = payload.id if payload.occurrences > 1 else None
    fields = payload.model_dump(exclude={"id", "starts_at", "ends_at", "occurrences"})
    exercises = [catalog[item].model_dump(mode="json") for item in ids]
    schedules = []
    for week in range(payload.occurrences):
        delta = timedelta(weeks=week)
        first = local_time(payload.starts_at + delta, zone)
        last = local_time(payload.ends_at + delta, zone)
        if last - first < minimum_duration:
            raise HTTPException(422, "Schedule is shorter than its class plan")
        if last - first > timedelta(hours=12):
            raise HTTPException(422, "Schedule must be in the future and at most twelve hours")
        await require_slot_available(db, organization_id, payload, room_key, first, last)
        schedules.append(Schedule(
            id=payload.id if week == 0 else uuid.uuid4(), series_id=series_id,
            organization_id=organization_id, instructor_name=instructor, room_key=room_key,
            plan=snapshot.model_dump(mode="json"), exercises=exercises, starts_at=first, ends_at=last, **fields,
        ))
    db.add_all(schedules)
    await db.commit()
    return summary(schedules[0])


@router.put("/schedules/{schedule_id}", response_model=ScheduleRead)
async def update_schedule(
    schedule_id: uuid.UUID, payload: ScheduleEdit, access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    org_id = access[0].id
    await lock_studio(db, org_id)
    schedule = await find_schedule(db, org_id, schedule_id)
    now = datetime.now(UTC)
    require_upcoming(schedule, now)
    if payload.timezone != schedule.timezone:
        raise HTTPException(409, "Studio timezone changed")
    zone = ZoneInfo(schedule.timezone)
    first, last = local_time(payload.starts_at, zone), local_time(payload.ends_at, zone)
    if first <= now or last - first > timedelta(hours=12):
        raise HTTPException(422, "Schedule must be in the future and at most twelve hours")
    if last - first < timedelta(minutes=sum(block["minutes"] for block in schedule.plan["blocks"])):
        raise HTTPException(422, "Schedule is shorter than its class plan")
    room_key = " ".join(payload.room.casefold().split())
    await require_slot_available(db, org_id, payload, room_key, first, last, schedule_id)
    instructor = await lookup_instructor(db, org_id, payload.instructor_id)
    stats = await counts(db, [schedule_id])
    confirmed = stats.get((schedule_id, "confirmed"), 0)
    waitlisted = stats.get((schedule_id, "waitlisted"), 0)
    if payload.capacity < confirmed:
        raise HTTPException(409, "Schedule capacity is below confirmed bookings")
    if (first, last) != (schedule.starts_at, schedule.ends_at):
        other_booking = aliased(Booking)
        overlap = await db.scalar(
            select(other_booking.id)
            .join(Schedule, Schedule.id == other_booking.schedule_id)
            .join(Booking, Booking.student_id == other_booking.student_id)
            .where(
                Booking.schedule_id == schedule_id, Booking.status == "confirmed",
                other_booking.schedule_id != schedule_id, other_booking.status == "confirmed",
                Schedule.organization_id == org_id, Schedule.cancelled_at.is_(None),
                Schedule.starts_at < last, Schedule.ends_at > first,
            ).limit(1)
        )
        if overlap is not None:
            raise HTTPException(409, "Student already booked at this time")
    schedule.starts_at, schedule.ends_at = first, last
    schedule.instructor_id, schedule.instructor_name = instructor.id, instructor.full_name
    schedule.room, schedule.room_key = payload.room, room_key
    schedule.capacity, schedule.waitlist_enabled = payload.capacity, payload.waitlist_enabled
    if payload.capacity > confirmed and waitlisted:
        config = await studio_config(db, org_id)
        catalog = {exercise.id: exercise for exercise in config.exercises}
        await promote_waitlist(db, schedule, access[1].user_id, catalog, payload.capacity - confirmed)
        stats = await counts(db, [schedule_id])
        confirmed, waitlisted = stats.get((schedule_id, "confirmed"), 0), stats.get((schedule_id, "waitlisted"), 0)
    await db.commit()
    return summary(schedule, confirmed, waitlisted)


@router.put("/schedules/{schedule_id}/timesheet", status_code=204)
async def update_timesheet(
    schedule_id: uuid.UUID, payload: WorkedMinutesInput,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    schedule = await find_schedule(db, access[0].id, schedule_id)
    if not schedule.instructor_id or schedule.cancelled_at or schedule.ends_at > datetime.now(UTC):
        raise HTTPException(409, "Only completed, non-cancelled lessons can be recorded in the timesheet")
    schedule.worked_minutes = payload.worked_minutes
    await db.commit()
    return Response(status_code=204)


@router.get("/schedules/{schedule_id}", response_model=ScheduleDetail)
async def read_schedule(
    schedule_id: uuid.UUID,
    access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    schedule = await find_schedule(db, access[0].id, schedule_id)
    check_roster_access(schedule, access, scope)
    stats = await counts(db, [schedule_id])
    return ScheduleDetail(
        **summary(schedule, stats.get((schedule_id, "confirmed"), 0), stats.get((schedule_id, "waitlisted"), 0)).model_dump(),
        plan=ClassPlanInput.model_validate(schedule.plan),
        exercises=[ExerciseSettings.model_validate(item) for item in schedule.exercises],
    )


def require_upcoming(schedule: Schedule, now: datetime) -> None:
    if schedule.cancelled_at or schedule.starts_at <= now:
        raise HTTPException(409, "Schedule is closed for booking changes")


@router.post("/schedules/{schedule_id}/cancel", response_model=ScheduleRead)
async def cancel_schedule(
    schedule_id: uuid.UUID,
    future_series: bool = False,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    schedule = await find_schedule(db, access[0].id, schedule_id)
    now = datetime.now(UTC)
    if future_series and schedule.series_id is not None:
        ids = (await db.scalars(select(Schedule.id).where(
            Schedule.organization_id == access[0].id, Schedule.series_id == schedule.series_id,
            Schedule.cancelled_at.is_(None), Schedule.starts_at > now, Schedule.starts_at >= schedule.starts_at,
        ))).all()
    elif schedule.cancelled_at is None:
        require_upcoming(schedule, now)
        ids = [schedule.id]
    else:
        ids = []
    if ids:
        await db.execute(update(Schedule).where(Schedule.id.in_(ids)).values(cancelled_at=now))
        await db.execute(update(Booking).where(Booking.schedule_id.in_(ids)).values(
            status="cancelled", confirmed_by_student_at=None,
        ))
        await db.commit()
        await db.refresh(schedule)
    stats = await counts(db, [schedule_id])
    return summary(schedule, stats.get((schedule_id, "confirmed"), 0), stats.get((schedule_id, "waitlisted"), 0))


def booking_read(
    booking: Booking, student_name: str, position: int | None = None, payment: BookingPayment | None = None,
) -> BookingRead:
    return BookingRead(
        id=booking.id, student_id=booking.student_id, student_name=student_name,
        status=booking.status, attendance=booking.attendance, requested_at=booking.requested_at,
        position=position,
        confirmed_at=booking.confirmed_by_student_at,
        payment=PaymentRead.model_validate(payment) if payment else None,
    )


def check_roster_access(schedule: Schedule, access: StudioAccess, scope: uuid.UUID | None = None) -> None:
    if access[1].role not in ADMIN_ROLES:
        scope = access[1].user_id
    if scope is not None and schedule.instructor_id != scope:
        raise HTTPException(403, "Roster access is restricted")


@router.get("/schedules/{schedule_id}/bookings", response_model=BookingPage)
async def list_bookings(
    schedule_id: uuid.UUID,
    response: Response,
    limit: int = Query(default=30, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    schedule = await find_schedule(db, access[0].id, schedule_id)
    check_roster_access(schedule, access, scope)
    position = func.row_number().over(
        partition_by=Booking.status, order_by=(Booking.requested_at, Booking.id),
    )
    entries = (await db.execute(
        select(Booking, Student.full_name, position, BookingPayment).join(Student, Student.id == Booking.student_id)
        .outerjoin(BookingPayment, BookingPayment.booking_id == Booking.id)
        .where(Booking.schedule_id == schedule_id)
        .order_by(case({"confirmed": 0, "waitlisted": 1}, value=Booking.status, else_=2),
                  Booking.requested_at, Booking.id)
        .offset(offset).limit(limit + 1),
    )).all()
    response.headers["Cache-Control"] = "private, no-store"
    return BookingPage(
        items=[booking_read(
            entry, student_name(entry.student_id, name, access[1].role), rank if entry.status == "waitlisted" else None,
            payment if access[1].role in ADMIN_ROLES else None,
        ) for entry, name, rank, payment in entries[:limit]],
        has_more=len(entries) > limit,
    )


async def find_booking(
    db: AsyncSession, organization_id: uuid.UUID, booking_id: uuid.UUID,
) -> tuple[Booking, Schedule, str]:
    row = (await db.execute(
        select(Booking, Schedule, Student.full_name)
        .join(Schedule, Schedule.id == Booking.schedule_id)
        .join(Student, Student.id == Booking.student_id)
        .where(Booking.id == booking_id, Schedule.organization_id == organization_id),
    )).one_or_none()
    if row is None:
        raise HTTPException(404, "Booking not found")
    return row[0], row[1], row[2]


async def eligibility(
    db: AsyncSession, schedule: Schedule, student: Student, actor_id: uuid.UUID,
    catalog: dict[uuid.UUID, ExerciseSettings],
) -> str | None:
    snapshot = [ExerciseSettings.model_validate(item) for item in schedule.exercises]
    profile = await db.get(StudentHealth, student.id)
    audit_health(db, student.id, actor_id, "schedule_check")
    checks = check_practice(student, profile, catalog, [item.id for item in snapshot])
    if any(check.status == "blocked" for check in checks):
        return "Student practice restrictions block booking"
    # A weaker rule in the current atlas must not clear a conflict with the scheduled version.
    frozen_catalog = {item.id: item for item in snapshot}
    checks = check_practice(student, profile, frozen_catalog, list(frozen_catalog))
    if any(check.status == "blocked" for check in checks):
        return "Student practice restrictions block booking"
    conflict = await db.scalar(select(Booking.id).join(Schedule, Schedule.id == Booking.schedule_id).where(
        Booking.student_id == student.id, Booking.status == "confirmed",
        Schedule.id != schedule.id, Schedule.cancelled_at.is_(None),
        Schedule.starts_at < schedule.ends_at, Schedule.ends_at > schedule.starts_at,
    ).limit(1))
    return "Student already booked at this time" if conflict else None


async def promote_waitlist(
    db: AsyncSession, schedule: Schedule, actor_id: uuid.UUID,
    catalog: dict[uuid.UUID, ExerciseSettings], available: int,
) -> int:
    if available <= 0 or not schedule.waitlist_enabled:
        return available
    queued = (await db.scalars(
        select(Booking).where(Booking.schedule_id == schedule.id, Booking.status == "waitlisted")
        .order_by(Booking.requested_at, Booking.id),
    )).all()
    for entry in queued:
        student = await find_student(db, schedule.organization_id, entry.student_id, lock=True)
        if await eligibility(db, schedule, student, actor_id, catalog) is None:
            entry.status = "confirmed"
            available -= 1
            if not available:
                break
    return available


async def booking_position(db: AsyncSession, booking: Booking) -> int | None:
    if booking.status != "waitlisted":
        return None
    return 1 + (await db.scalar(select(func.count()).select_from(Booking).where(
        Booking.schedule_id == booking.schedule_id, Booking.status == "waitlisted",
        tuple_(Booking.requested_at, Booking.id) < tuple_(booking.requested_at, booking.id),
    )))


@router.post("/schedules/{schedule_id}/book", response_model=BookingRead, status_code=201)
async def book_student(
    schedule_id: uuid.UUID,
    payload: BookInput,
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    return await admit_student(db, access, schedule_id, payload.student_id, response)


@router.post("/student/schedules/{schedule_id}/book", response_model=BookingRead, status_code=201)
async def self_book(
    schedule_id: uuid.UUID, response: Response,
    access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    student = await linked_student(db, access)
    config = await studio_config(db, access[0].id)
    if config.max_bot and not config.max_bot.allow_self_booking:
        raise HTTPException(403, "Self booking is disabled")
    return await admit_student(db, access, schedule_id, student.id, response)


async def admit_student(
    db: AsyncSession, access: StudioAccess, schedule_id: uuid.UUID, student_id: uuid.UUID, response: Response,
):
    organization, membership = access
    # Serialize capacity changes and admissions for this studio, including overlapping sessions.
    await lock_studio(db, organization.id)
    schedule = await find_schedule(db, organization.id, schedule_id)
    student = await find_student(db, organization.id, student_id, lock=True)
    booking = await db.scalar(select(Booking).where(
        Booking.schedule_id == schedule_id, Booking.student_id == student.id,
    ))
    if booking is not None and booking.status != "cancelled":
        response.status_code = 200
        response.headers["Cache-Control"] = "private, no-store"
        return booking_read(booking, student.full_name, await booking_position(db, booking))
    require_upcoming(schedule, datetime.now(UTC))
    config = await studio_config(db, organization.id)
    catalog = {exercise.id: exercise for exercise in config.exercises}
    reason = await eligibility(db, schedule, student, membership.user_id, catalog)
    if reason is not None:
        await db.commit()
        raise HTTPException(409, reason)
    stats = await counts(db, [schedule_id])
    available = schedule.capacity - stats.get((schedule_id, "confirmed"), 0)
    available = await promote_waitlist(db, schedule, membership.user_id, catalog, available)
    if available <= 0 and not schedule.waitlist_enabled:
        await db.commit()
        raise HTTPException(409, "Schedule is full")
    now = datetime.now(UTC)
    status = "confirmed" if available > 0 else "waitlisted"
    if booking is None:
        booking = Booking(schedule_id=schedule_id, student_id=student.id, status=status, requested_at=now)
        db.add(booking)
    else:
        booking.status = status
        booking.requested_at = now
        booking.confirmed_by_student_at = None
        booking.adapted_plan = None
    await db.flush()
    result = booking_read(booking, student.full_name, await booking_position(db, booking))
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return result


@router.post("/bookings/{booking_id}/cancel", status_code=204)
async def cancel_booking(
    booking_id: uuid.UUID,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    return await release_booking(db, access, booking_id)


@router.post("/student/bookings/{booking_id}/cancel", status_code=204)
async def self_cancel(
    booking_id: uuid.UUID, access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    student = await linked_student(db, access)
    return await release_booking(db, access, booking_id, student_id=student.id)


async def release_booking(
    db: AsyncSession, access: StudioAccess, booking_id: uuid.UUID, *, student_id: uuid.UUID | None = None,
):
    organization, membership = access
    await lock_studio(db, organization.id)
    booking, schedule, _ = await find_booking(db, organization.id, booking_id)
    if student_id is not None and booking.student_id != student_id:
        raise HTTPException(404, "Booking not found")
    if booking.status == "cancelled":
        return Response(status_code=204)
    require_upcoming(schedule, datetime.now(UTC))
    was_confirmed = booking.status == "confirmed"
    booking.status = "cancelled"
    booking.confirmed_by_student_at = None
    await db.flush()
    if was_confirmed:
        config = await studio_config(db, organization.id)
        catalog = {exercise.id: exercise for exercise in config.exercises}
        stats = await counts(db, [schedule.id])
        available = schedule.capacity - stats.get((schedule.id, "confirmed"), 0)
        await promote_waitlist(db, schedule, membership.user_id, catalog, available)
    await db.commit()
    return Response(status_code=204)


@router.post("/attendance/{booking_id}", response_model=BookingRead)
async def mark_attendance(
    booking_id: uuid.UUID,
    payload: AttendanceInput,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    booking, schedule, name = await find_booking(db, access[0].id, booking_id)
    check_roster_access(schedule, access, scope)
    if schedule.cancelled_at or schedule.starts_at > datetime.now(UTC) or booking.status != "confirmed":
        raise HTTPException(409, "Attendance is only available after the start for confirmed bookings")
    booking.attendance = payload.attendance
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return booking_read(booking, student_name(booking.student_id, name, access[1].role))


@router.put("/bookings/{booking_id}/payment", response_model=PaymentRead)
async def verify_payment(
    booking_id: uuid.UUID, payload: PaymentInput, response: Response,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    booking, _, _ = await find_booking(db, access[0].id, booking_id)
    if booking.status != "confirmed" and await db.get(BookingPayment, booking_id) is None:
        raise HTTPException(409, "Booking is not confirmed")
    response.headers["Cache-Control"] = "private, no-store"
    return await save_payment(db, booking.id, payload.amount_minor, paid=True)
