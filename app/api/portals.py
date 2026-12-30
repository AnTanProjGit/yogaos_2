import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, EmailStr, Field, model_validator
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.schedule import counts, promote_waitlist
from app.core.db import get_db
from app.crm_models import CrmLead, PaymentSchedule
from app.dependencies import StudioAccess, admin_access, current_user, student_access
from app.learner import (
    ParticipationRead,
    PaymentInput,
    PaymentRead,
    StudentPortalRead,
    confirm_participation,
    report_payment,
    student_portal_data,
)
from app.models import (
    AiRequest,
    Booking,
    ClassAssignment,
    MaxAccount,
    MaxInbox,
    MaxLinkCode,
    Membership,
    Organization,
    Role,
    Schedule,
    Student,
    StudentHealth,
    StudioInvitation,
    User,
)
from app.practice import audit_health
from app.schemas import OrganizationMembershipRead, StudentRead
from app.students import (
    find_student,
    require_personal_data,
    student_read,
)
from app.studio_settings import lock_studio, studio_config

router = APIRouter()


class InvitationInput(BaseModel):
    email: EmailStr
    role: Literal["student", "teacher", "admin"]
    student_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def require_student_id(self):
        if (self.role == "student") != (self.student_id is not None):
            raise ValueError("Student invitations must specify a student card")
        return self


class InvitationRead(BaseModel):
    code: str
    expires_at: datetime


class InvitationAccept(BaseModel):
    code: str = Field(pattern=r"^[a-zA-Z0-9_-]{43}$")


def invite_digest(code: str) -> str:
    return hashlib.sha256(code.encode("ascii")).hexdigest()


@router.post("/studio/invitations", response_model=InvitationRead, status_code=201)
async def invite(
    payload: InvitationInput,
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    if payload.role != "student" and membership.role != Role.owner:
        raise HTTPException(403, "Only the owner can invite staff")
    await lock_studio(db, organization.id)
    if payload.student_id is not None:
        student = await find_student(db, organization.id, payload.student_id, lock=True)
        require_personal_data(student)
        if not student.is_active or student.user_id is not None:
            raise HTTPException(409, "Student account cannot be linked")
        if student.email and student.email.casefold() != payload.email.casefold():
            raise HTTPException(409, "Invitation email differs from student card")
        await db.execute(delete(StudioInvitation).where(StudioInvitation.student_id == student.id))
    else:
        await db.execute(delete(StudioInvitation).where(
            StudioInvitation.organization_id == organization.id,
            StudioInvitation.email == payload.email.casefold(),
            StudioInvitation.student_id.is_(None),
        ))
    code = secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(days=2)
    db.add(StudioInvitation(
        token_digest=invite_digest(code), organization_id=organization.id, email=payload.email.casefold(),
        role=payload.role, student_id=payload.student_id, expires_at=expires_at,
    ))
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return InvitationRead(code=code, expires_at=expires_at)


@router.post("/studio/invitations/accept", response_model=OrganizationMembershipRead)
async def accept_invite(
    payload: InvitationAccept,
    response: Response,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    key = invite_digest(payload.code)
    organization_id = await db.scalar(select(StudioInvitation.organization_id).where(
        StudioInvitation.token_digest == key,
    ))
    if organization_id is None:
        raise HTTPException(404, "Invitation is unavailable")
    await lock_studio(db, organization_id)
    await db.get(User, user.id, with_for_update=True)
    invite = await db.get(StudioInvitation, key)
    if invite is None or invite.expires_at <= datetime.now(UTC) or invite.email != user.email.casefold():
        raise HTTPException(404, "Invitation is unavailable")
    existing = await db.scalar(select(Membership.id).where(
        Membership.organization_id == organization_id, Membership.user_id == user.id,
    ))
    if existing is not None:
        raise HTTPException(409, "Account already belongs to this studio")
    if invite.student_id is not None:
        student = await find_student(db, organization_id, invite.student_id, lock=True)
        require_personal_data(student)
        if not student.is_active or student.user_id is not None or (
            student.email and student.email.casefold() != invite.email
        ):
            raise HTTPException(409, "Student account cannot be linked")
        if await db.scalar(select(Student.id).where(
            Student.organization_id == organization_id, Student.user_id == user.id,
        )):
            raise HTTPException(409, "Student account cannot be linked")
        student.user_id = user.id
    role = Role(invite.role)
    db.add(Membership(organization_id=organization_id, user_id=user.id, role=role))
    await db.delete(invite)
    organization = await db.get(Organization, organization_id)
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return OrganizationMembershipRead(
        organization_id=organization_id, name=organization.name, slug=organization.slug, role=role,
    )


@router.post("/students/{student_id}/anonymize", response_model=StudentRead)
async def anonymize(
    student_id: uuid.UUID,
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization, membership = access
    await lock_studio(db, organization.id)
    student = await find_student(db, organization.id, student_id, lock=True)
    response.headers["Cache-Control"] = "private, no-store"
    if student.anonymized_at is not None:
        return student_read(student, membership.role)
    now = datetime.now(UTC)
    account_id = student.user_id
    student.email = student.notes = None
    student.is_active = False
    student.user_id = None
    student.anonymized_at = now
    await db.execute(delete(StudentHealth).where(StudentHealth.student_id == student.id))
    await db.execute(delete(StudioInvitation).where(StudioInvitation.student_id == student.id))
    await db.execute(delete(CrmLead).where(
        CrmLead.organization_id == organization.id, CrmLead.student_id == student.id,
    ))
    await db.execute(update(PaymentSchedule).where(
        PaymentSchedule.organization_id == organization.id, PaymentSchedule.student_id == student.id,
    ).values(notes=None))
    await db.execute(update(Booking).where(Booking.student_id == student.id).values(
        confirmed_by_student_at=None, adapted_plan=None,
    ))
    assignments = await db.scalars(select(ClassAssignment).where(ClassAssignment.student_id == student.id))
    for assignment in assignments:
        assignment.title = "Назначенный план"
        assignment.plan = {
            **assignment.plan, "title": assignment.title, "objective": "",
            "blocks": [{**block, "note": ""} for block in assignment.plan["blocks"]],
        }
    if account_id:
        max_user_id = await db.scalar(select(MaxAccount.max_user_id).where(
            MaxAccount.organization_id == organization.id, MaxAccount.user_id == account_id,
        ))
        if max_user_id is not None:
            await db.execute(delete(MaxInbox).where(MaxInbox.event["user_id"].astext == str(max_user_id)))
        await db.execute(delete(MaxAccount).where(
            MaxAccount.organization_id == organization.id, MaxAccount.user_id == account_id,
        ))
        await db.execute(delete(MaxLinkCode).where(
            MaxLinkCode.organization_id == organization.id, MaxLinkCode.user_id == account_id,
        ))
        await db.execute(delete(Membership).where(
            Membership.organization_id == organization.id, Membership.user_id == account_id,
            Membership.role == Role.student,
        ))
        await db.execute(delete(AiRequest).where(
            AiRequest.organization_id == organization.id, AiRequest.user_id == account_id,
        ))
    affected = (await db.execute(
        select(Booking, Schedule).join(Schedule, Schedule.id == Booking.schedule_id)
        .where(Booking.student_id == student.id, Booking.status.in_(("confirmed", "waitlisted")),
               Schedule.organization_id == organization.id, Schedule.starts_at > now),
    )).all()
    released = [schedule for booking, schedule in affected if booking.status == "confirmed"]
    for booking, _ in affected:
        booking.status = "cancelled"
    if released:
        await db.flush()
        config = await studio_config(db, organization.id)
        catalog = {exercise.id: exercise for exercise in config.exercises}
        stats = await counts(db, [schedule.id for schedule in released])
        for schedule in released:
            available = schedule.capacity - stats.get((schedule.id, "confirmed"), 0)
            await promote_waitlist(db, schedule, membership.user_id, catalog, available)
    audit_health(db, student.id, membership.user_id, "anonymize")
    await db.commit()
    return student_read(student, membership.role)


@router.get("/student/portal", response_model=StudentPortalRead, response_model_exclude_unset=True)
async def read_student_portal(
    response: Response,
    access: StudioAccess = Depends(student_access),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await student_portal_data(db, access, include_calendar=True)


@router.post("/student/bookings/{booking_id}/confirm", response_model=ParticipationRead)
async def confirm_booking(
    booking_id: uuid.UUID, response: Response,
    access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    return {"confirmed_at": await confirm_participation(db, access, booking_id)}


@router.put("/student/bookings/{booking_id}/payment", response_model=PaymentRead)
async def student_payment(
    booking_id: uuid.UUID, payload: PaymentInput, response: Response,
    access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await report_payment(db, access, booking_id, payload.amount_minor)
