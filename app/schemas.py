import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models import Role


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=200)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)
    remember_me: bool = False


class TeacherCreate(RegisterRequest):
    password: str = Field(min_length=6, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: EmailStr
    full_name: str
    is_active: bool


class OrganizationCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    slug: str = Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", min_length=2, max_length=100)


class OrganizationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    slug: str
    created_at: datetime


class OrganizationMembershipRead(BaseModel):
    organization_id: uuid.UUID
    name: str
    slug: str
    role: Role


class MemberRead(BaseModel):
    id: uuid.UUID
    user: UserRead
    role: Role


class StudentCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=50)
    notes: str | None = None
    is_active: bool = True


class StudentUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=50)
    notes: str | None = None
    is_active: bool | None = None

    @field_validator("full_name", "is_active")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("This field must not be null")
        return value


class StudentRead(StudentCreate):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    organization_id: uuid.UUID
    is_active: bool
    created_at: datetime
    anonymized_at: datetime | None = None
    account_linked: bool = False


class KnowledgeSourceCreate(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    source_type: str = Field(default="markdown", pattern=r"^(markdown|text)$")
    content: str = Field(min_length=1, max_length=2_000_000)


class KnowledgeFileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    filename: str
    media_type: str
    size_bytes: int


class KnowledgeContextUpdate(BaseModel):
    context: str | None = Field(max_length=100_000)


class KnowledgeSourceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    organization_id: uuid.UUID
    title: str
    source_type: str
    status: str
    created_at: datetime
    indexed_at: datetime | None
    processing_error: str | None = None
    student_visible: bool = False
    file: KnowledgeFileRead | None = None


class KnowledgeSourceDetail(KnowledgeSourceRead):
    context: str | None


class KnowledgeChunkRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    source_id: uuid.UUID
    chunk_index: int
    content: str


class AiAskRequest(BaseModel):
    organization_id: uuid.UUID
    question: str = Field(min_length=2, max_length=2000)
    limit: int = Field(default=5, ge=1, le=20)


class AiCitation(BaseModel):
    source_id: uuid.UUID
    title: str
    chunk_id: uuid.UUID
    chunk_index: int
    source_type: str
    file_url: str | None = None
    indexed_at: datetime | None = None


class AiAskResponse(BaseModel):
    answer: str
    citations: list[AiCitation]
    grounded: bool
    generation_status: Literal["disabled", "generated", "limit", "unavailable"] = "disabled"


class AiRequestRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    question: str
    created_at: datetime


class AiRequestDetail(AiRequestRead):
    result: AiAskResponse


class AiRequestPage(BaseModel):
    items: list[AiRequestRead]
    next_before: uuid.UUID | None
