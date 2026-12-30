import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.classes import propose_class
from app.api.schedule import check_roster_access, find_schedule
from app.class_schemas import ClassDraftInput, ClassPlanInput
from app.dependencies import ADMIN_ROLES, StudioAccess
from app.models import Booking, Schedule, Student, StudentHealth
from app.practice import (
    INTENSITY,
    audit_health,
    check_practice,
    exercise_conflicts,
    require_health_access,
)
from app.students import student_alias
from app.studio_schemas import ExerciseSettings, StudentHealthDetails
from app.studio_settings import lock_studio, studio_config


class GroupBlock(BaseModel):
    exercise_id: uuid.UUID
    title: str
    minutes: int
    intensity: str


class GroupMember(BaseModel):
    booking_id: uuid.UUID
    code: str
    needs_review: bool
    warnings: list[str]
    proposed: list[GroupBlock] | None
    applied: bool


class GroupRead(BaseModel):
    schedule_id: uuid.UUID
    title: str
    starts_at: datetime
    timezone: str
    room: str
    blocks: list[GroupBlock]
    members: list[GroupMember]


def block_read(exercise: ExerciseSettings, minutes: int) -> GroupBlock:
    return GroupBlock(exercise_id=exercise.id, title=exercise.title, minutes=minutes, intensity=exercise.intensity)


async def next_group(db: AsyncSession, access: StudioAccess, scope: uuid.UUID | None = None) -> Schedule:
    now = datetime.now(UTC)
    query = select(Schedule).where(
        Schedule.organization_id == access[0].id, Schedule.cancelled_at.is_(None),
        Schedule.ends_at > now, Schedule.starts_at <= now + timedelta(days=7),
    )
    if access[1].role not in ADMIN_ROLES:
        scope = access[1].user_id
    if scope is not None:
        query = query.where(Schedule.instructor_id == scope)
    schedule = await db.scalar(query.order_by(Schedule.starts_at, Schedule.id).limit(1))
    if schedule is None:
        raise HTTPException(404, "No upcoming group")
    return schedule


def assess_member(
    plan: ClassPlanInput, original: dict[uuid.UUID, ExerciseSettings],
    current: dict[uuid.UUID, ExerciseSettings], booking: Booking, student: Student, health: StudentHealth | None,
) -> GroupMember:
    ids = list(dict.fromkeys(block.exercise_id for block in plan.blocks))
    frozen = {check.id: check for check in check_practice(student, health, original, ids)}
    live = {check.id: check for check in check_practice(student, health, current, ids)}
    details = StudentHealthDetails.model_validate(health.details) if health else None
    warnings = []
    proposed = []
    changed = False
    incomplete = False
    for index, block in enumerate(plan.blocks, start=1):
        source = original[block.exercise_id]
        old, new = frozen[source.id], live[source.id]
        reasons = list(dict.fromkeys(old.reasons + new.reasons))
        if not reasons:
            proposed.append(block_read(source, block.minutes))
            continue
        warnings.append(f"{index}. {source.title}: {' '.join(reasons)}")
        # A group membership or an expired consent cannot be adapted into a valid exercise.
        if not student.is_active or not details or details.review_level in {"pending", "hold"}:
            incomplete = True
            continue
        options = sorted((
            item for item in current.values()
            if item.id != source.id and item.kind == source.kind and item.group == source.group
            and INTENSITY[item.intensity] <= INTENSITY[source.intensity] and not exercise_conflicts(item, details)
        ), key=lambda item: (INTENSITY[item.intensity], item.title, item.id))
        if not options:
            incomplete = True
            continue
        proposed.append(block_read(options[0], block.minutes))
        changed = True
    replacement = proposed if changed and not incomplete else None
    if incomplete:
        warnings.append("Для части блоков требуется решение тренера или специалиста.")
    return GroupMember(
        booking_id=booking.id, code=student_alias(student.id),
        needs_review=details is None or details.review_level != "standard" or bool(warnings),
        warnings=warnings, proposed=replacement,
        applied=replacement is not None and booking.adapted_plan == {
            "blocks": [item.model_dump(mode="json") for item in replacement],
        },
    )


async def prepare_group(
    db: AsyncSession, access: StudioAccess, schedule_id: uuid.UUID | None = None,
    *, apply_to: uuid.UUID | None = None, scope: uuid.UUID | None = None,
) -> GroupRead:
    organization, membership = access
    await lock_studio(db, organization.id)
    schedule = await find_schedule(db, organization.id, schedule_id) if schedule_id else await next_group(db, access, scope)
    check_roster_access(schedule, access, scope)
    config = await studio_config(db, organization.id)
    require_health_access(membership, config)
    if schedule.cancelled_at is not None or (apply_to and schedule.ends_at <= datetime.now(UTC)):
        raise HTTPException(409, "Group plan is closed")
    plan = ClassPlanInput.model_validate(schedule.plan)
    snapshot = [ExerciseSettings.model_validate(item) for item in schedule.exercises]
    original = {item.id: item for item in snapshot}
    current = {item.id: item for item in config.exercises}
    query = (
        select(Booking, Student, StudentHealth)
        .join(Student, Student.id == Booking.student_id)
        .outerjoin(StudentHealth, StudentHealth.student_id == Student.id)
        .where(Booking.schedule_id == schedule.id, Booking.status == "confirmed")
        .order_by(Booking.requested_at, Booking.id)
        .with_for_update(of=Student)
    )
    if apply_to:
        query = query.where(Booking.id == apply_to)
    members = []
    for booking, student, health in await db.execute(query):
        if apply_to:
            # The student row lock serializes concurrent edits of the health profile.
            health = await db.get(StudentHealth, student.id, populate_existing=True)
        audit_health(db, student.id, membership.user_id, "group_review")
        member = assess_member(plan, original, current, booking, student, health)
        if apply_to:
            if member.proposed is None:
                await db.commit()
                raise HTTPException(409, "No checked adaptation for this booking")
            booking.adapted_plan = {"blocks": [block.model_dump(mode="json") for block in member.proposed]}
            member.applied = True
            audit_health(db, student.id, membership.user_id, "group_adapt")
        members.append(member)
    if apply_to and not members:
        raise HTTPException(404, "Booking not found")
    result = GroupRead(
        schedule_id=schedule.id, title=plan.title, starts_at=schedule.starts_at,
        timezone=schedule.timezone, room=schedule.room,
        blocks=[block_read(original[block.exercise_id], block.minutes) for block in plan.blocks],
        members=members,
    )
    await db.commit()
    return result


async def draft_group(
    db: AsyncSession, access: StudioAccess, schedule_id: uuid.UUID | None = None,
    *, scope: uuid.UUID | None = None, atlas_fallback: bool = False,
) -> list[GroupBlock]:
    schedule = await find_schedule(db, access[0].id, schedule_id) if schedule_id else await next_group(db, access, scope)
    check_roster_access(schedule, access, scope)
    if schedule.cancelled_at:
        raise HTTPException(409, "Group plan is closed")
    # The methodist receives the studio plan and its atlas, without the roster and health profiles.
    draft = await propose_class(db, access[0].id, ClassDraftInput(
        title=schedule.plan["title"], objective=schedule.plan["objective"],
        target_minutes=schedule.plan["target_minutes"],
    ), atlas_fallback=atlas_fallback)
    config = await studio_config(db, access[0].id)
    catalog = {item.id: item for item in config.exercises}
    if any(item.exercise_id not in catalog for item in draft.blocks):
        raise HTTPException(409, "Class plan changed")
    return [block_read(catalog[block.exercise_id], block.minutes) for block in draft.blocks]
