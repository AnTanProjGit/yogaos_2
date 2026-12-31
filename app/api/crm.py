import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.api.schedule import counts, find_schedule, summary
from app.core.db import get_db
from app.crm_models import CrmLead, FinanceTransaction, PaymentSchedule, SubscriptionPlan
from app.crm_schemas import (
    AttendanceRow,
    FinanceStatusUpdate,
    GroupPaymentSummary,
    LeadInput,
    LeadRead,
    LeadUpdate,
    PaymentCreate,
    PaymentRead,
    PaymentReport,
    PaymentTotals,
    FinanceSummary, FinanceTransactionInput, FinanceTransactionRead,
    PaymentUpdate,
    SubscriptionInput,
    SubscriptionRead,
    SubscriptionSelect,
    SubscriptionUpdate,
)
from app.dependencies import StudioAccess, admin_access, student_access, studio_access
from app.models import Booking, Role, Schedule, Student, User
from app.schedule_schemas import ScheduleRead
from app.students import find_student, linked_student, require_personal_data, student_name
from app.studio_settings import lock_studio
from app.teacher_scope import instructor, teacher_scope, teacher_students

router = APIRouter()


@router.get("/finance/transactions", response_model=list[FinanceTransactionRead])
async def list_finance_transactions(
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    rows = await db.execute(
        select(FinanceTransaction, User.full_name)
        .outerjoin(User, User.id == FinanceTransaction.instructor_id)
        .where(FinanceTransaction.organization_id == access[0].id)
        .order_by(FinanceTransaction.occurred_on.desc(), FinanceTransaction.created_at.desc())
    )
    return [FinanceTransactionRead(
        **FinanceTransactionInput.model_validate(row).model_dump(), id=row.id,
        organization_id=row.organization_id, instructor_name=name, created_at=row.created_at,
    ) for row, name in rows]


@router.get("/finance/summary", response_model=FinanceSummary)
async def finance_summary(
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    rows = (await db.scalars(select(FinanceTransaction).where(
        FinanceTransaction.organization_id == access[0].id,
        FinanceTransaction.status != "cancelled",
    ))).all()
    income = sum(row.amount_minor for row in rows if row.kind == "income" and row.status == "paid")
    expenses = sum(row.amount_minor for row in rows if row.kind == "expense" and row.status == "paid")
    planned = sum(row.amount_minor for row in rows if row.kind == "expense" and row.status == "planned")
    by_category: dict[str, int] = {}
    for row in rows:
        sign = 1 if row.kind == "income" else -1
        by_category[row.category] = by_category.get(row.category, 0) + sign * row.amount_minor
    return FinanceSummary(
        income_minor=income, expense_minor=expenses, profit_minor=income - expenses,
        planned_expense_minor=planned, by_category=by_category,
    )


@router.post("/finance/transactions", response_model=FinanceTransactionRead, status_code=201)
async def create_finance_transaction(
    payload: FinanceTransactionInput, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    if payload.instructor_id:
        await instructor(db, access[0].id, payload.instructor_id)
    row = FinanceTransaction(organization_id=access[0].id, **payload.model_dump())
    db.add(row)
    await db.flush()
    name = await db.scalar(select(User.full_name).where(User.id == row.instructor_id)) if row.instructor_id else None
    await db.commit()
    return FinanceTransactionRead(
        **FinanceTransactionInput.model_validate(row).model_dump(), id=row.id,
        organization_id=row.organization_id, instructor_name=name, created_at=row.created_at,
    )


@router.delete("/finance/transactions/{transaction_id}", status_code=204)
async def delete_finance_transaction(
    transaction_id: uuid.UUID, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    row = await db.scalar(select(FinanceTransaction).where(
        FinanceTransaction.id == transaction_id, FinanceTransaction.organization_id == access[0].id,
    ))
    if row is None:
        raise HTTPException(404, "Finance transaction not found")
    await db.delete(row)
    await db.commit()
    return Response(status_code=204)


@router.patch("/finance/transactions/{transaction_id}/status", status_code=204)
async def update_finance_status(
    transaction_id: uuid.UUID, payload: FinanceStatusUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await lock_studio(db, access[0].id)
    row = await studio_record(
        db, FinanceTransaction, access[0].id, transaction_id, "Finance transaction not found",
    )
    row.status = payload.status
    await db.commit()
    return Response(status_code=204)


@router.get("/crm/schedules", response_model=list[ScheduleRead])
async def crm_schedules(
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    schedules = (await db.scalars(
        select(Schedule).options(defer(Schedule.exercises)).where(Schedule.organization_id == access[0].id)
        .order_by(Schedule.starts_at.desc(), Schedule.id).offset(offset).limit(limit)
    )).all()
    stats = await counts(db, [row.id for row in schedules])
    return [
        summary(row, stats.get((row.id, "confirmed"), 0), stats.get((row.id, "waitlisted"), 0))
        for row in schedules
    ]


async def studio_record(db, model, organization_id, record_id, message):
    record = await db.scalar(select(model).where(
        model.id == record_id, model.organization_id == organization_id,
    ))
    if record is None:
        raise HTTPException(404, message)
    return record


async def validate_references(db, org_id, values):
    if values.get("instructor_id"):
        await instructor(db, org_id, values["instructor_id"])
    if values.get("student_id"):
        require_personal_data(await find_student(db, org_id, values["student_id"]))
    if values.get("schedule_id"):
        await find_schedule(db, org_id, values["schedule_id"])
    if values.get("subscription_plan_id"):
        await studio_record(db, SubscriptionPlan, org_id, values["subscription_plan_id"], "Subscription plan not found")


async def write_record(db, model, org_id, payload, record_id=None, missing="Record not found"):
    await lock_studio(db, org_id)
    values = payload.model_dump(exclude_unset=record_id is not None)
    if "installments" in values:
        values["installments"] = [item.model_dump(mode="json") for item in payload.installments]
    await validate_references(db, org_id, values)
    if record_id is None:
        row = model(organization_id=org_id, **values)
        db.add(row)
    else:
        row = await studio_record(db, model, org_id, record_id, missing)
        if isinstance(row, PaymentSchedule) and values.get("paid_amount_minor", row.paid_amount_minor) != row.paid_amount_minor:
            row.reported_amount_minor = None
        for key, value in values.items():
            setattr(row, key, value)
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return row


async def delete_record(db, model, org_id, record_id, message):
    await lock_studio(db, org_id)
    await db.delete(await studio_record(db, model, org_id, record_id, message))
    await db.commit()
    return Response(status_code=204)


async def subscriptions(db, org_id, *conditions, student=False):
    sort = [SubscriptionPlan.price_minor, SubscriptionPlan.title] if student else [
        User.full_name, SubscriptionPlan.title,
    ]
    rows = await db.execute(
        select(SubscriptionPlan, User.full_name).outerjoin(User, User.id == SubscriptionPlan.instructor_id)
        .where(SubscriptionPlan.organization_id == org_id, *conditions).order_by(*sort, SubscriptionPlan.id)
    )
    return [
        SubscriptionRead(
            **SubscriptionInput.model_validate(plan).model_dump(), id=plan.id,
            organization_id=plan.organization_id, created_at=plan.created_at, updated_at=plan.updated_at,
            instructor_name=name or "Общий поток",
        )
        for plan, name in rows
    ]


@router.get("/crm/subscriptions", response_model=list[SubscriptionRead])
async def list_subscriptions(
    instructor_id: uuid.UUID | None = None,
    access: StudioAccess = Depends(studio_access), scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = []
    if scope:
        conditions.append(or_(SubscriptionPlan.instructor_id.is_(None), SubscriptionPlan.instructor_id == scope))
    if instructor_id:
        conditions.append(SubscriptionPlan.instructor_id == instructor_id)
    return await subscriptions(db, access[0].id, *conditions)


@router.post("/crm/subscriptions", status_code=201, response_model=SubscriptionRead)
async def create_subscription(
    payload: SubscriptionInput, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    row = await write_record(db, SubscriptionPlan, access[0].id, payload)
    result = (await subscriptions(db, access[0].id, SubscriptionPlan.id == row.id))[0]
    await db.commit()
    return result


@router.put("/crm/subscriptions/{id}", response_model=SubscriptionRead)
async def update_subscription(
    id: uuid.UUID, payload: SubscriptionUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await write_record(db, SubscriptionPlan, access[0].id, payload, id, "Subscription plan not found")
    result = (await subscriptions(db, access[0].id, SubscriptionPlan.id == id))[0]
    await db.commit()
    return result


@router.delete("/crm/subscriptions/{id}", status_code=204)
async def delete_subscription(
    id: uuid.UUID, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    return await delete_record(db, SubscriptionPlan, access[0].id, id, "Subscription plan not found")


async def leads(db, org_id, *conditions):
    rows = await db.execute(
        select(CrmLead, User.full_name, SubscriptionPlan.title)
        .outerjoin(User, User.id == CrmLead.instructor_id)
        .outerjoin(SubscriptionPlan, SubscriptionPlan.id == CrmLead.subscription_plan_id)
        .where(CrmLead.organization_id == org_id, *conditions).order_by(CrmLead.updated_at.desc(), CrmLead.id)
    )
    return [
        LeadRead(
            **LeadInput.model_validate(row).model_dump(), id=row.id, organization_id=row.organization_id,
            updated_at=row.updated_at, instructor_name=name or "Общий поток", subscription_title=title,
        )
        for row, name, title in rows
    ]


@router.get("/crm/leads", response_model=list[LeadRead])
async def list_leads(
    instructor_id: uuid.UUID | None = None, access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope), db: AsyncSession = Depends(get_db),
):
    conditions = [CrmLead.instructor_id == target for target in (instructor_id, scope) if target]
    return await leads(db, access[0].id, *conditions)


@router.post("/crm/leads", status_code=201, response_model=LeadRead)
async def create_lead(
    payload: LeadInput, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    row = await write_record(db, CrmLead, access[0].id, payload)
    result = (await leads(db, access[0].id, CrmLead.id == row.id))[0]
    await db.commit()
    return result


@router.put("/crm/leads/{id}", response_model=LeadRead)
async def update_lead(
    id: uuid.UUID, payload: LeadUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await write_record(db, CrmLead, access[0].id, payload, id, "Lead not found")
    result = (await leads(db, access[0].id, CrmLead.id == id))[0]
    await db.commit()
    return result


@router.delete("/crm/leads/{id}", status_code=204)
async def delete_lead(
    id: uuid.UUID, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    return await delete_record(db, CrmLead, access[0].id, id, "Lead not found")


effective_instructor = func.coalesce(PaymentSchedule.instructor_id, Schedule.instructor_id, SubscriptionPlan.instructor_id)


async def payments(db, org_id, role, *conditions, scope=None):
    query = (
        select(PaymentSchedule, Student.full_name, effective_instructor, User.full_name, SubscriptionPlan.title)
        .join(Student, Student.id == PaymentSchedule.student_id)
        .outerjoin(Schedule, Schedule.id == PaymentSchedule.schedule_id)
        .outerjoin(SubscriptionPlan, SubscriptionPlan.id == PaymentSchedule.subscription_plan_id)
        .outerjoin(User, User.id == effective_instructor)
        .where(PaymentSchedule.organization_id == org_id, *conditions)
    )
    if scope:
        query = query.where(or_(
            effective_instructor == scope,
            effective_instructor.is_(None) & PaymentSchedule.student_id.in_(teacher_students(org_id, scope)),
        ))
    rows = await db.execute(query.order_by(PaymentSchedule.updated_at.desc(), PaymentSchedule.id))
    result = []
    for row, name, teacher_id, teacher_name, subscription_title in rows:
        values = PaymentCreate.model_validate(row).model_dump()
        values["instructor_id"] = teacher_id
        values["discount_minor"] = discount = min(row.discount_minor, row.base_amount_minor)
        net = row.base_amount_minor - discount
        debt = max(0, net - row.paid_amount_minor)
        status = "unpaid"
        if net > 0 and debt == 0:
            status = "paid"
        elif row.reported_amount_minor:
            status = "reported"
        elif row.paid_amount_minor > 0:
            status = "partial"
        result.append(PaymentRead(
            **values, id=row.id, organization_id=row.organization_id, updated_at=row.updated_at,
            student_name=name if role == Role.student else student_name(row.student_id, name, role),
            instructor_name=teacher_name, subscription_title=subscription_title, net_amount_minor=net,
            debt_minor=debt, debt_ratio=round(debt / net, 2) if net else 0, payment_status=status,
        ))
    return sorted(result, key=lambda row: row.debt_minor, reverse=True)


def payment_totals(rows):
    return PaymentTotals(
        total_expected_minor=sum(item.net_amount_minor for item in rows),
        total_discount_minor=sum(item.discount_minor for item in rows),
        total_paid_minor=sum(item.paid_amount_minor for item in rows),
        total_debt_minor=sum(item.debt_minor for item in rows),
    )


@router.get("/payment-schedules", response_model=list[PaymentRead])
async def list_payments(
    student_id: uuid.UUID | None = None, instructor_id: uuid.UUID | None = None,
    subscription_plan_id: uuid.UUID | None = None,
    access: StudioAccess = Depends(studio_access), scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    conditions = [
        column == value for column, value in (
            (PaymentSchedule.student_id, student_id), (effective_instructor, instructor_id),
            (PaymentSchedule.subscription_plan_id, subscription_plan_id),
        ) if value is not None
    ]
    return await payments(db, access[0].id, access[1].role, *conditions, scope=scope)


@router.post("/payment-schedules", status_code=201, response_model=PaymentRead)
async def create_payment(
    payload: PaymentCreate, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    row = await write_record(db, PaymentSchedule, access[0].id, payload)
    result = (await payments(db, access[0].id, access[1].role, PaymentSchedule.id == row.id))[0]
    await db.commit()
    return result


@router.put("/payment-schedules/{id}", response_model=PaymentRead)
async def update_payment(
    id: uuid.UUID, payload: PaymentUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    await write_record(db, PaymentSchedule, access[0].id, payload, id, "Payment schedule not found")
    result = (await payments(db, access[0].id, access[1].role, PaymentSchedule.id == id))[0]
    await db.commit()
    return result


@router.delete("/payment-schedules/{id}", status_code=204)
async def delete_payment(
    id: uuid.UUID, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    return await delete_record(db, PaymentSchedule, access[0].id, id, "Payment schedule not found")


@router.get("/crm/attendance", response_model=list[AttendanceRow])
async def list_attendance(
    instructor_id: uuid.UUID | None = None, access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope), db: AsyncSession = Depends(get_db),
):
    org, membership = access
    conditions = [Schedule.instructor_id == target for target in (instructor_id, scope) if target]
    rows = (await db.execute(
        select(Booking, Schedule, Student.full_name).join(Schedule).join(Student)
        .where(Schedule.organization_id == org.id, *conditions)
        .order_by(Schedule.starts_at, Student.full_name, Booking.id)
    )).all()
    student_ids = {booking.student_id for booking, _, _ in rows}
    ledger = await payments(db, org.id, membership.role, PaymentSchedule.student_id.in_(student_ids), scope=scope)
    indexed = {}
    for payment in ledger:
        indexed.setdefault((payment.student_id, payment.schedule_id), payment)
    return [
        AttendanceRow(
            booking_id=booking.id, schedule_id=schedule.id, schedule_title=schedule.plan["title"],
            starts_at=schedule.starts_at, ends_at=schedule.ends_at, timezone=schedule.timezone,
            room=schedule.room, instructor_id=schedule.instructor_id, instructor_name=schedule.instructor_name,
            student_id=booking.student_id, student_name=student_name(booking.student_id, name, membership.role),
            booking_status=booking.status, attendance=booking.attendance, requested_at=booking.requested_at,
            confirmed_at=booking.confirmed_by_student_at,
            payment_schedule=indexed.get((booking.student_id, schedule.id)) or indexed.get((booking.student_id, None)),
        )
        for booking, schedule, name in rows
    ]


@router.get("/schedules/{schedule_id}/payment-summary", response_model=GroupPaymentSummary)
async def group_payments(
    schedule_id: uuid.UUID, access: StudioAccess = Depends(studio_access),
    scope: uuid.UUID | None = Depends(teacher_scope), db: AsyncSession = Depends(get_db),
):
    org, membership = access
    schedule = await find_schedule(db, org.id, schedule_id)
    if scope and schedule.instructor_id != scope:
        raise HTTPException(403, "Roster access is restricted")
    active = select(Booking.student_id).where(Booking.schedule_id == schedule.id, Booking.status != "cancelled")
    rows = await payments(
        db, org.id, membership.role, PaymentSchedule.student_id.in_(active),
        or_(PaymentSchedule.schedule_id == schedule.id, PaymentSchedule.schedule_id.is_(None)), scope=scope,
    )
    return GroupPaymentSummary(
        **payment_totals(rows).model_dump(), schedule_id=schedule.id, items=rows,
        paid_count=sum(item.payment_status == "paid" for item in rows),
        debt_count=sum(item.debt_minor > 0 for item in rows),
    )


@router.get("/student/subscriptions", response_model=list[SubscriptionRead])
async def student_subscription_list(access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db)):
    await linked_student(db, access)
    return await subscriptions(db, access[0].id, SubscriptionPlan.is_active, student=True)


@router.post("/student/subscriptions/select", status_code=201, response_model=PaymentRead)
async def select_subscription(
    payload: SubscriptionSelect, access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    org = access[0]
    await lock_studio(db, org.id)
    student = await linked_student(db, access)
    plan = await studio_record(db, SubscriptionPlan, org.id, payload.subscription_plan_id, "Subscription plan not found")
    if not plan.is_active:
        raise HTTPException(404, "Subscription plan not found")
    due = datetime.now(UTC) + timedelta(days=7)
    existing = await db.scalar(
        select(PaymentSchedule).where(
            PaymentSchedule.organization_id == org.id, PaymentSchedule.student_id == student.id,
            PaymentSchedule.subscription_plan_id == plan.id,
            PaymentSchedule.paid_amount_minor < PaymentSchedule.base_amount_minor - PaymentSchedule.discount_minor,
        ).order_by(PaymentSchedule.updated_at.desc()).limit(1)
    )
    if existing is None:
        existing = PaymentSchedule(
            organization_id=org.id, student_id=student.id, instructor_id=plan.instructor_id,
            subscription_plan_id=plan.id, title=plan.title, base_amount_minor=plan.price_minor,
            discount_minor=0, paid_amount_minor=0, due_date=due,
            installments=[{
                "id": str(uuid.uuid4()), "due_date": due.isoformat(), "amount_minor": plan.price_minor,
                "status": "pending", "note": f"Выбран учеником в кабинете · {plan.sessions_count} занятий",
            }],
        )
        db.add(existing)
        await db.flush()
    result = (await payments(db, org.id, Role.student, PaymentSchedule.id == existing.id))[0]
    await db.commit()
    return result


@router.get("/student/payment-schedules", response_model=list[PaymentRead])
async def student_payment_schedules(access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db)):
    student = await linked_student(db, access)
    return await payments(db, access[0].id, Role.student, PaymentSchedule.student_id == student.id)


@router.post("/student/payment-schedules/{id}/report-payment", response_model=PaymentRead)
async def report_payment(
    id: uuid.UUID, payload: PaymentReport,
    access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    org = access[0]
    await lock_studio(db, org.id)
    student = await linked_student(db, access)
    row = await db.scalar(select(PaymentSchedule).where(
        PaymentSchedule.id == id, PaymentSchedule.organization_id == org.id, PaymentSchedule.student_id == student.id,
    ))
    if row is None:
        raise HTTPException(404, "Payment schedule not found")
    if row.paid_amount_minor >= row.base_amount_minor - row.discount_minor:
        raise HTTPException(409, "Payment is already verified")
    if row.reported_amount_minor != payload.amount_minor:
        row.reported_amount_minor = payload.amount_minor
        row.updated_at = datetime.now(UTC)
        receipt = f"Ученик сообщил об оплате {payload.amount_minor / 100:.2f} ₽"
        if payload.note.strip():
            receipt += f": {payload.note.strip()}"
        row.notes = "\n".join(filter(None, (row.notes, receipt)))[-10000:]
    result = (await payments(db, org.id, Role.student, PaymentSchedule.id == id))[0]
    await db.commit()
    return result
