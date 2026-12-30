import uuid

from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.dependencies import INSTRUCTOR_ROLES, StudioAccess, studio_access
from app.models import Booking, Membership, Role, Schedule, User


async def instructor(
    db: AsyncSession, organization_id: uuid.UUID, user_id: uuid.UUID,
) -> User:
    user = await db.scalar(
        select(User).join(Membership).where(
            Membership.organization_id == organization_id, Membership.user_id == user_id,
            Membership.role.in_(INSTRUCTOR_ROLES), User.is_active,
        )
    )
    if user is None:
        raise HTTPException(404, "Instructor is unavailable in this studio")
    return user


async def teacher_scope(
    access: StudioAccess = Depends(studio_access),
    x_teacher_scope: uuid.UUID | None = Header(default=None),
    teacher_id: uuid.UUID | None = None,
    db: AsyncSession = Depends(get_db),
) -> uuid.UUID | None:
    org, membership = access
    if membership.role == Role.teacher:
        return membership.user_id
    target = x_teacher_scope or teacher_id
    if target is not None:
        await instructor(db, org.id, target)
    return target


def teacher_students(organization_id: uuid.UUID, instructor_id: uuid.UUID):
    return (
        select(Booking.student_id).join(Schedule).where(
            Schedule.organization_id == organization_id, Schedule.instructor_id == instructor_id,
            Booking.status != "cancelled",
        )
    )
