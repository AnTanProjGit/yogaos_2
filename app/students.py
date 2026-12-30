import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import ADMIN_ROLES, StudioAccess
from app.models import Role, Student
from app.schemas import StudentRead


def student_alias(student_id: uuid.UUID) -> str:
    return f"Ученик {student_id.hex[:10].upper()}"


def student_name(student_id: uuid.UUID, full_name: str, role: Role) -> str:
    return full_name if role in ADMIN_ROLES else student_alias(student_id)


def student_read(student: Student, role: Role) -> StudentRead:
    if role in ADMIN_ROLES:
        return StudentRead.model_validate(student).model_copy(update={"account_linked": student.user_id is not None})
    return StudentRead(
        id=student.id, organization_id=student.organization_id, full_name=student_alias(student.id),
        is_active=student.is_active, anonymized_at=student.anonymized_at, created_at=student.created_at,
    )


def require_personal_data(student: Student) -> None:
    if student.anonymized_at is not None:
        raise HTTPException(409, "Student is anonymized")


async def linked_student(db: AsyncSession, access: StudioAccess) -> Student:
    organization, membership = access
    student = await db.scalar(select(Student).where(
        Student.organization_id == organization.id, Student.user_id == membership.user_id,
        Student.is_active, Student.anonymized_at.is_(None),
    ))
    if student is None:
        raise HTTPException(403, "Active student profile is required")
    return student


async def find_student(
    db: AsyncSession, organization_id: uuid.UUID, student_id: uuid.UUID, *, lock: bool = False,
) -> Student:
    query = select(Student).where(Student.id == student_id, Student.organization_id == organization_id)
    student = await db.scalar(query.with_for_update() if lock else query)
    if student is None:
        raise HTTPException(404, "Student not found")
    return student
