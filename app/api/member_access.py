import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StringConstraints
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.api.password_recovery import RecoveryLink, issue_recovery_link, recovery_origin
from app.core.config import get_settings
from app.core.db import get_db
from app.core.security import hash_password, is_local_development
from app.dependencies import ADMIN_ROLES, StudioAccess, admin_access
from app.models import Membership, Role, Schedule, Student, StudioInvitation, User
from app.schemas import MemberRead, UserRead
from app.students import find_student
from app.studio_settings import lock_studio

router = APIRouter(prefix="/organizations/{organization_id}/members")


class MemberAccessRead(MemberRead):
    allowed_roles: list[Role]
    can_reset_password: bool
    can_revoke_access: bool
    student_id: uuid.UUID | None


class MemberRoleUpdate(BaseModel):
    role: Role
    student_id: uuid.UUID | None = None


class PasswordReset(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True, extra="forbid")

    password: SecretStr = Field(min_length=8, max_length=128)


class MemberProfileUpdate(BaseModel):
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)]


def local_access_admin(request: Request, actor: User) -> bool:
    settings = get_settings()
    configured_email = settings.development_access_admin_email
    return bool(configured_email and configured_email.casefold() == actor.email.casefold() and is_local_development(request))


def manage_role(actor_role: Role | None, target_role: Role, development_admin: bool) -> bool:
    return (
        actor_role == Role.owner
        or (actor_role == Role.admin and (development_admin or target_role not in ADMIN_ROLES))
    )


def can_reset_password(actor: Membership, target: Membership, target_roles, actor_roles, development_admin):
    return actor.user_id == target.user_id or all(
        manage_role(actor_roles.get(org_id), role, development_admin) for org_id, role in target_roles
    )


async def membership_roles(db: AsyncSession, user_ids: set[uuid.UUID]):
    roles = defaultdict(list)
    rows = await db.execute(select(Membership.user_id, Membership.organization_id, Membership.role).where(
        Membership.user_id.in_(user_ids),
    ))
    for user_id, org_id, role in rows:
        roles[user_id].append((org_id, role))
    return roles


def allowed_roles(actor: Membership, target: Membership, owner_count: int, development_admin: bool) -> list[Role]:
    if actor.user_id == target.user_id or not manage_role(actor.role, target.role, development_admin):
        return []
    if target.role == Role.owner and owner_count <= 1:
        return []
    if actor.role == Role.owner or development_admin:
        return list(Role)
    return [Role.teacher, Role.student]


@router.get("/access", response_model=list[MemberAccessRead])
async def list_member_access(
    request: Request, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    members = (await db.scalars(
        select(Membership).join(User).options(selectinload(Membership.user))
        .where(Membership.organization_id == org.id).order_by(User.full_name, Membership.id)
    )).all()
    development_admin = local_access_admin(request, await db.get(User, actor.user_id))
    roles = await membership_roles(db, {member.user_id for member in members})
    actor_roles = dict(roles[actor.user_id])
    links = dict((await db.execute(
        select(Student.user_id, Student.id).where(
            Student.organization_id == org.id, Student.user_id.is_not(None), Student.is_active,
            Student.anonymized_at.is_(None),
        )
    )).all())
    owner_count = sum(member.role == Role.owner for member in members)
    result = []
    for member in members:
        choices = allowed_roles(actor, member, owner_count, development_admin)
        result.append(MemberAccessRead(
            id=member.id, user=UserRead.model_validate(member.user), role=member.role,
            allowed_roles=choices, can_revoke_access=bool(choices), student_id=links.get(member.user_id),
            can_reset_password=can_reset_password(actor, member, roles[member.user_id], actor_roles, development_admin),
        ))
    return result


async def lock_member(db: AsyncSession, access: StudioAccess, member_id: uuid.UUID):
    org, actor = access
    await lock_studio(db, org.id)
    current_actor = await db.get(Membership, actor.id, populate_existing=True)
    if current_actor is None or current_actor.role not in ADMIN_ROLES:
        raise HTTPException(403, "Insufficient role")
    target = await db.scalar(select(Membership).where(
        Membership.id == member_id, Membership.organization_id == org.id,
    ))
    if target is None:
        raise HTTPException(404, "Member not found")
    user = await db.get(User, target.user_id, with_for_update=True, populate_existing=True)
    return target, user


async def changeable_roles(db, actor, target, request):
    development_admin = local_access_admin(request, await db.get(User, actor.user_id))
    owners = (await db.scalars(select(Membership.id).where(
        Membership.organization_id == actor.organization_id, Membership.role == Role.owner,
    ).limit(2))).all()
    return allowed_roles(actor, target, len(owners), development_admin)


@router.patch("/{member_id}/role", status_code=204)
async def change_role(
    member_id: uuid.UUID, payload: MemberRoleUpdate, request: Request,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    target, user = await lock_member(db, access, member_id)
    if payload.role not in await changeable_roles(db, actor, target, request):
        raise HTTPException(403, "Member role cannot be changed")
    if target.role != payload.role and not user.is_active:
        raise HTTPException(409, "Account is inactive")
    linked = None
    if Role.student in {target.role, payload.role}:
        linked = await db.scalar(select(Student).where(
            Student.organization_id == org.id, Student.user_id == user.id,
        ).with_for_update())
    if payload.role == Role.student and (target.role != Role.student or payload.student_id is not None):
        if linked is not None and payload.student_id not in {None, linked.id}:
            raise HTTPException(409, "Student account cannot be linked")
        if linked is None and payload.student_id is not None:
            linked = await find_student(db, org.id, payload.student_id, lock=True)
        if (
            linked is None or not linked.is_active or linked.anonymized_at is not None
            or linked.user_id not in {None, user.id}
            or (linked.user_id is None and linked.email and linked.email.casefold() != user.email.casefold())
        ):
            raise HTTPException(409, "Student account cannot be linked")
        linked.user_id = user.id
    if payload.role != Role.student and linked is not None:
        linked.user_id = None
    target.role = payload.role
    await db.commit()
    return Response(status_code=204)


@router.put("/{member_id}/password", status_code=204)
async def reset_password(
    member_id: uuid.UUID, payload: PasswordReset, request: Request,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    _, actor = access
    target, user = await lock_member(db, access, member_id)
    development_admin = local_access_admin(request, await db.get(User, actor.user_id))
    roles = await membership_roles(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], dict(roles[actor.user_id]), development_admin):
        raise HTTPException(403, "Member password cannot be changed")
    user.password_hash = await run_in_threadpool(hash_password, payload.password.get_secret_value())
    user.auth_version += 1
    await db.commit()
    return Response(status_code=204)


@router.post("/{member_id}/recovery-link", response_model=RecoveryLink)
async def member_recovery_link(
    member_id: uuid.UUID, request: Request,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    _, actor = access
    target, user = await lock_member(db, access, member_id)
    development_admin = local_access_admin(request, await db.get(User, actor.user_id))
    roles = await membership_roles(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], dict(roles[actor.user_id]), development_admin):
        raise HTTPException(403, "Member password cannot be changed")
    if not user.is_active:
        raise HTTPException(409, "Account is inactive")
    link = await issue_recovery_link(db, user, recovery_origin(request), datetime.now(UTC))
    await db.commit()
    return link


@router.patch("/{member_id}/profile", response_model=UserRead)
async def update_member_profile(
    member_id: uuid.UUID, payload: MemberProfileUpdate, request: Request,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    _, actor = access
    target, user = await lock_member(db, access, member_id)
    development_admin = local_access_admin(request, await db.get(User, actor.user_id))
    roles = await membership_roles(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], dict(roles[actor.user_id]), development_admin):
        raise HTTPException(403, "Member profile cannot be changed")
    user.full_name = payload.full_name
    await db.execute(update(Schedule).where(
        Schedule.instructor_id == user.id, Schedule.starts_at >= datetime.now(UTC),
        Schedule.organization_id.in_([org_id for org_id, _ in roles[user.id]]),
    ).values(instructor_name=payload.full_name))
    await db.commit()
    return user


@router.delete("/{member_id}", status_code=204)
async def revoke_member_access(
    member_id: uuid.UUID, request: Request,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    target, user = await lock_member(db, access, member_id)
    if not await changeable_roles(db, actor, target, request):
        raise HTTPException(403, "Member access cannot be revoked")
    student = await db.scalar(select(Student).where(
        Student.organization_id == org.id, Student.user_id == user.id,
    ).with_for_update())
    if student is not None:
        student.user_id = None
    await db.execute(delete(StudioInvitation).where(
        StudioInvitation.organization_id == org.id, StudioInvitation.email == user.email.casefold(),
    ))
    await db.delete(target)
    await db.commit()
    return Response(status_code=204)
