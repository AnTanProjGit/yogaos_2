import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.dependencies import ADMIN_ROLES, StudioAccess, require_roles, studio_access
from app.models import StudentHealth, StudentHealthAudit, User
from app.practice import audit_health, check_practice, require_health_access
from app.students import find_student, require_personal_data
from app.studio_schemas import (
    HealthAuditRead,
    HealthExerciseCheck,
    HealthExerciseResult,
    HealthStudioRead,
    StudentHealthRead,
    StudentHealthUpdate,
)
from app.studio_settings import studio_config

router = APIRouter(prefix="/students/{student_id}/health")
admin_access = require_roles(*ADMIN_ROLES)
CONSENT_VERSION = "practice-health-v1"


def read_profile(profile: StudentHealth, *, include_conditions: bool) -> StudentHealthRead:
    details = dict(profile.details)
    if not include_conditions:
        details["conditions"] = []
    return StudentHealthRead(
        **details, version=profile.version, consent_recorded_at=profile.consent_recorded_at,
        consent_version=profile.consent_version, updated_at=profile.updated_at,
    )


@router.get("", response_model=HealthStudioRead)
async def get_health(
    student_id: uuid.UUID,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    config = await studio_config(db, organization.id)
    can_edit = membership.role in ADMIN_ROLES
    require_health_access(membership, config)
    student = await find_student(db, organization.id, student_id)
    profile = await db.get(StudentHealth, student_id)
    if profile:
        audit_health(db, student_id, membership.user_id, "read")
        await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return HealthStudioRead(
        can_edit=can_edit and student.anonymized_at is None,
        profile=read_profile(profile, include_conditions=can_edit) if profile else None,
        exercises=config.exercises,
    )


@router.put("", response_model=StudentHealthRead)
async def save_health(
    student_id: uuid.UUID,
    payload: StudentHealthUpdate,
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    require_personal_data(await find_student(db, organization.id, student_id, lock=True))
    profile = await db.get(StudentHealth, student_id)
    version = profile.version if profile else None
    if payload.version != version:
        raise HTTPException(409, "Health profile changed")
    details = payload.model_dump(mode="json", exclude={"version", "consent"})
    now = datetime.now(UTC)
    if profile is None:
        profile = StudentHealth(
            student_id=student_id, version=uuid.uuid4(), details=details, updated_at=now,
            consent_recorded_at=now, consent_version=CONSENT_VERSION,
        )
        db.add(profile)
    else:
        profile.version = uuid.uuid4()
        profile.details = details
        profile.updated_at = now
    audit_health(db, student_id, membership.user_id, "save")
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return read_profile(profile, include_conditions=True)


@router.delete("", status_code=204)
async def withdraw_health_consent(
    student_id: uuid.UUID,
    version: uuid.UUID,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    await find_student(db, organization.id, student_id, lock=True)
    profile = await db.get(StudentHealth, student_id)
    if profile:
        if profile.version != version:
            raise HTTPException(409, "Health profile changed")
        await db.delete(profile)
        audit_health(db, student_id, membership.user_id, "withdraw")
        await db.commit()
    return Response(status_code=204)


@router.post("/check", response_model=list[HealthExerciseResult])
async def check_exercises(
    student_id: uuid.UUID,
    payload: HealthExerciseCheck,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    config = await studio_config(db, organization.id)
    require_health_access(membership, config)
    student = await find_student(db, organization.id, student_id, lock=True)
    catalog = {exercise.id: exercise for exercise in config.exercises}
    if not set(payload.exercise_ids) <= catalog.keys():
        raise HTTPException(422, "Exercise is unavailable in this studio")
    profile = await db.get(StudentHealth, student_id)
    results = check_practice(student, profile, catalog, payload.exercise_ids)
    audit_health(db, student_id, membership.user_id, "check")
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return results


@router.get("/audit", response_model=list[HealthAuditRead])
async def get_health_audit(
    student_id: uuid.UUID,
    response: Response,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    await find_student(db, access[0].id, student_id)
    response.headers["Cache-Control"] = "private, no-store"
    return (await db.execute(
        select(
            StudentHealthAudit.id, StudentHealthAudit.actor_id, User.full_name.label("actor_name"),
            StudentHealthAudit.action, StudentHealthAudit.created_at,
        )
        .outerjoin(User, User.id == StudentHealthAudit.actor_id)
        .where(StudentHealthAudit.student_id == student_id)
        .order_by(StudentHealthAudit.created_at.desc(), StudentHealthAudit.id.desc())
        .offset(offset).limit(limit)
    )).mappings().all()
