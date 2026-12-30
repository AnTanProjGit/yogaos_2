import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crm import payment_totals, payments
from app.core.db import get_db
from app.crm_schemas import PaymentTotals
from app.dependencies import INSTRUCTOR_ROLES, StudioAccess, admin_access, studio_access
from app.knowledge import index_source
from app.models import (
    Booking,
    BookingPayment,
    ClassPlan,
    KnowledgeChunk,
    KnowledgeSource,
    Membership,
    Schedule,
    Student,
    User,
)
from app.studio_settings import lock_studio, studio_config
from app.teacher_scope import teacher_scope, teacher_students

router = APIRouter(prefix="/studio")


class Overview(BaseModel):
    active_students: int
    total_students: int
    upcoming_classes: int
    class_plans: int
    templates: int
    atlas_count: int
    indexed_sources: int
    pending_payments: int
    waitlisted_count: int
    timezone: str
    debt_total_minor: int
    collected_minor: int
    is_isolated_teacher: bool


class LibraryStats(BaseModel):
    total_sources: int
    indexed_sources: int
    student_visible_sources: int
    total_chunks: int


class InstructorStats(BaseModel):
    id: uuid.UUID
    name: str
    classes_count: int
    students_count: int
    paid_minor: int
    debt_minor: int


class BusinessSummary(PaymentTotals):
    active_students: int
    total_students: int
    upcoming_classes: int
    reported_payments_count: int
    attendance_rate: int
    avg_fill_rate: int
    instructors: list[InstructorStats]
    rag: LibraryStats


class ReindexResult(BaseModel):
    reindexed: int
    total_chunks: int


async def student_counts(db, org_id, scope=None):
    query = select(func.count(), func.count().filter(Student.is_active)).where(Student.organization_id == org_id)
    if scope:
        query = query.where(Student.id.in_(teacher_students(org_id, scope)))
    return (await db.execute(query)).one()


async def chunk_count(db, org_id):
    return await db.scalar(
        select(func.count()).select_from(KnowledgeChunk).join(KnowledgeSource)
        .where(KnowledgeSource.organization_id == org_id)
    )


@router.get("/overview", response_model=Overview)
async def overview(
    access: StudioAccess = Depends(studio_access), scope: uuid.UUID | None = Depends(teacher_scope),
    db: AsyncSession = Depends(get_db),
):
    org, membership = access
    now = datetime.now(UTC)
    students, active = await student_counts(db, org.id, scope)
    schedule_filters = [Schedule.organization_id == org.id, Schedule.cancelled_at.is_(None)]
    if scope:
        schedule_filters.append(Schedule.instructor_id == scope)
    upcoming = await db.scalar(
        select(func.count()).select_from(Schedule).where(
            *schedule_filters, Schedule.ends_at > now, Schedule.starts_at <= now + timedelta(days=7),
        )
    )
    waitlisted, reported = (await db.execute(
        select(func.count().filter(Booking.status == "waitlisted"), func.count().filter(BookingPayment.status == "reported"))
        .select_from(Booking).join(Schedule).outerjoin(BookingPayment).where(*schedule_filters)
    )).one()
    plans, templates = (await db.execute(
        select(func.count().filter(~ClassPlan.is_template), func.count().filter(ClassPlan.is_template))
        .where(ClassPlan.organization_id == org.id)
    )).one()
    indexed = await db.scalar(
        select(func.count()).select_from(KnowledgeSource).where(
            KnowledgeSource.organization_id == org.id, KnowledgeSource.status == "indexed",
        )
    )
    config = await studio_config(db, org.id)
    ledger = await payments(db, org.id, membership.role, scope=scope)
    return Overview(
        active_students=active, total_students=students, upcoming_classes=upcoming, class_plans=plans,
        templates=templates, atlas_count=len(config.exercises), indexed_sources=indexed,
        pending_payments=reported + sum(row.payment_status == "reported" for row in ledger),
        waitlisted_count=waitlisted, timezone=config.timezone, debt_total_minor=sum(row.debt_minor for row in ledger),
        collected_minor=sum(row.paid_amount_minor for row in ledger), is_isolated_teacher=scope is not None,
    )


@router.get("/business-summary", response_model=BusinessSummary)
async def business_summary(access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db)):
    org, membership = access
    ledger = await payments(db, org.id, membership.role)
    students, active = await student_counts(db, org.id)
    schedule_filters = (Schedule.organization_id == org.id, Schedule.cancelled_at.is_(None))
    upcoming, capacity = (await db.execute(select(
        func.count().filter(Schedule.ends_at > datetime.now(UTC)), func.coalesce(func.sum(Schedule.capacity), 0),
    ).where(*schedule_filters))).one()
    confirmed, marked, present, reported = (await db.execute(select(
        func.count().filter(Booking.status == "confirmed"), func.count(Booking.attendance),
        func.count().filter(Booking.attendance == "present"), func.count().filter(BookingPayment.status == "reported"),
    ).select_from(Booking).join(Schedule).outerjoin(BookingPayment).where(*schedule_filters))).one()
    instructor_rows = await db.execute(
        select(User.id, User.full_name, func.count(func.distinct(Schedule.id)), func.count(func.distinct(Booking.student_id)))
        .join(Membership, Membership.user_id == User.id)
        .outerjoin(Schedule, (Schedule.instructor_id == User.id) & (Schedule.organization_id == org.id) & Schedule.cancelled_at.is_(None))
        .outerjoin(Booking, (Booking.schedule_id == Schedule.id) & (Booking.status != "cancelled"))
        .where(Membership.organization_id == org.id, Membership.role.in_(INSTRUCTOR_ROLES), User.is_active)
        .group_by(User.id, User.full_name).order_by(User.full_name, User.id)
    )
    ledger_by_teacher = {}
    for entry in ledger:
        ledger_by_teacher.setdefault(entry.instructor_id, []).append(entry)
    all_sources, indexed, published = (await db.execute(select(
        func.count(), func.count().filter(KnowledgeSource.status == "indexed"),
        func.count().filter(KnowledgeSource.student_visible),
    ).where(KnowledgeSource.organization_id == org.id))).one()
    return BusinessSummary(
        **payment_totals(ledger).model_dump(), active_students=active, total_students=students,
        upcoming_classes=upcoming, reported_payments_count=reported + sum(row.payment_status == "reported" for row in ledger),
        attendance_rate=round(100 * present / marked) if marked else 0,
        avg_fill_rate=round(100 * confirmed / capacity) if capacity else 0,
        instructors=[
            InstructorStats(
                id=id, name=name, classes_count=classes, students_count=pupils,
                paid_minor=sum(item.paid_amount_minor for item in ledger_by_teacher.get(id, [])),
                debt_minor=sum(item.debt_minor for item in ledger_by_teacher.get(id, [])),
            )
            for id, name, classes, pupils in instructor_rows
        ],
        rag=LibraryStats(
            total_sources=all_sources, indexed_sources=indexed,
            student_visible_sources=published, total_chunks=await chunk_count(db, org.id),
        ),
    )


@router.post("/rag/reindex-all", response_model=ReindexResult)
async def reindex_all(access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db)):
    org = access[0]
    await lock_studio(db, org.id)
    sources = (await db.scalars(select(KnowledgeSource).where(KnowledgeSource.organization_id == org.id))).all()
    config = await studio_config(db, org.id)
    for source in sources:
        await index_source(db, source, config=config)
        if source.status != "indexed":
            source.student_visible = False
    await db.flush()
    result = ReindexResult(reindexed=len(sources), total_chunks=await chunk_count(db, org.id))
    await db.commit()
    return result
