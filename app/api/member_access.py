import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, StringConstraints
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.api.password_recovery import RecoveryLink, issue_recovery_link, recovery_origin
from app.core.db import get_db
from app.core.security import EXTERNAL_PASSWORD, hash_password
from app.dependencies import ADMIN_ROLES, StudioAccess, admin_access
from app.models import Membership, Role, Schedule, Student, StudioInvitation, User
from app.schemas import MemberRead, UserRead
from app.students import find_student
from app.studio_settings import lock_studio

router = APIRouter(prefix="/organizations/{organization_id}/members")


class MemberAccessRead(MemberRead):
    allowed_roles: list[Role]
    full_access: bool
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
    email: EmailStr | None = None


def manage_role(actor: Membership | None, target_role: Role) -> bool:
    return actor is not None and (
        actor.manages_team or (actor.role == Role.admin and target_role not in ADMIN_ROLES)
    )


def can_reset_password(actor: Membership, target: Membership, target_memberships, actor_memberships):
    return actor.user_id == target.user_id or all(
        manage_role(actor_memberships.get(org_id), membership.role)
        for org_id, membership in target_memberships.items()
    )


async def account_memberships(db: AsyncSession, user_ids: set[uuid.UUID]):
    memberships = defaultdict(dict)
    rows = await db.scalars(select(Membership).where(Membership.user_id.in_(user_ids)))
    for member in rows:
        memberships[member.user_id][member.organization_id] = member
    return memberships


def allowed_roles(actor: Membership, target: Membership, owner_count: int) -> list[Role]:
    if actor.user_id == target.user_id or not manage_role(actor, target.role):
        return []
    if target.role == Role.owner and owner_count <= 1:
        return []
    if actor.manages_team:
        return list(Role)
    return [Role.teacher, Role.student]


@router.get("/access", response_model=list[MemberAccessRead])
async def list_member_access(
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    members = (await db.scalars(
        select(Membership).join(User).options(selectinload(Membership.user))
        .where(Membership.organization_id == org.id).order_by(User.full_name, Membership.id)
    )).all()
    roles = await account_memberships(db, {member.user_id for member in members})
    actor_memberships = roles[actor.user_id]
    links = dict((await db.execute(
        select(Student.user_id, Student.id).where(
            Student.organization_id == org.id, Student.user_id.is_not(None), Student.is_active,
            Student.anonymized_at.is_(None),
        )
    )).all())
    owner_count = sum(member.role == Role.owner for member in members)
    result = []
    for member in members:
        choices = allowed_roles(actor, member, owner_count)
        result.append(MemberAccessRead(
            id=member.id, user=UserRead.model_validate(member.user), role=member.role, full_access=member.full_access,
            allowed_roles=choices, can_revoke_access=bool(choices), student_id=links.get(member.user_id),
            can_reset_password=can_reset_password(actor, member, roles[member.user_id], actor_memberships),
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


async def changeable_roles(db, actor, target):
    owners = (await db.scalars(select(Membership.id).where(
        Membership.organization_id == actor.organization_id, Membership.role == Role.owner,
    ).limit(2))).all()
    return allowed_roles(actor, target, len(owners))


@router.patch("/{member_id}/role", status_code=204)
async def change_role(
    member_id: uuid.UUID, payload: MemberRoleUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    target, user = await lock_member(db, access, member_id)
    if payload.role not in await changeable_roles(db, actor, target):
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
    if target.role != payload.role:
        target.full_access = False
    target.role = payload.role
    await db.commit()
    return Response(status_code=204)


@router.put("/{member_id}/password", status_code=204)
async def reset_password(
    member_id: uuid.UUID, payload: PasswordReset,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    _, actor = access
    target, user = await lock_member(db, access, member_id)
    roles = await account_memberships(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], roles[actor.user_id]):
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
    roles = await account_memberships(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], roles[actor.user_id]):
        raise HTTPException(403, "Member password cannot be changed")
    if not user.is_active:
        raise HTTPException(409, "Account is inactive")
    link = await issue_recovery_link(db, user, recovery_origin(request), datetime.now(UTC))
    await db.commit()
    return link


@router.patch("/{member_id}/profile", response_model=UserRead)
async def update_member_profile(
    member_id: uuid.UUID, payload: MemberProfileUpdate,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    _, actor = access
    target, user = await lock_member(db, access, member_id)
    roles = await account_memberships(db, {actor.user_id, target.user_id})
    if not can_reset_password(actor, target, roles[target.user_id], roles[actor.user_id]):
        raise HTTPException(403, "Member profile cannot be changed")
    if payload.email is not None and payload.email.casefold() != user.email.casefold():
        if target.user_id == actor.user_id:
            raise HTTPException(403, "Use a separate administrator to change your email")
        new_email = payload.email.casefold()
        if await db.scalar(select(User.id).where(func.lower(User.email) == new_email)):
            raise HTTPException(409, "Email is already registered")
        await db.execute(update(Student).where(
            Student.user_id == user.id, func.lower(Student.email) == user.email.casefold(),
        ).values(email=new_email))
        user.email = new_email
        user.password_hash = EXTERNAL_PASSWORD
        user.firebase_uid = None
        user.auth_version += 1
    user.full_name = payload.full_name
    try:
        await db.execute(update(Schedule).where(
            Schedule.instructor_id == user.id, Schedule.starts_at >= datetime.now(UTC),
            Schedule.organization_id.in_(list(roles[user.id])),
        ).values(instructor_name=payload.full_name))
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Email is already registered") from exc
    return user


@router.delete("/{member_id}", status_code=204)
async def revoke_member_access(
    member_id: uuid.UUID,
    access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org, actor = access
    target, user = await lock_member(db, access, member_id)
    if not await changeable_roles(db, actor, target):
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
