import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field, model_validator

from app.studio_schemas import ExerciseLevel, ExerciseSettings, SmallText


class ClassDraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: SmallText
    objective: str = Field(default="", max_length=1000)
    target_minutes: int = Field(ge=1, le=360)
    level: ExerciseLevel = "beginner"


class AtlasEdit(BaseModel):
    version: int = Field(ge=0)
    exercise: ExerciseSettings


class AtlasPage(BaseModel):
    items: list[ExerciseSettings]
    total: int
    version: int


class AtlasDetail(BaseModel):
    exercise: ExerciseSettings
    alternatives: list[ExerciseSettings]
    version: int


class ClassBlock(BaseModel):
    id: uuid.UUID
    exercise_id: uuid.UUID
    minutes: int = Field(ge=1, le=120)
    note: str = Field(default="", max_length=1000)


class ClassDraftRead(BaseModel):
    blocks: list[ClassBlock]


class ClassPlanInput(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    title: SmallText
    objective: str = Field(default="", max_length=1000)
    target_minutes: int = Field(default=60, ge=1, le=360)
    is_template: bool = False
    blocks: list[ClassBlock] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_blocks(self):
        if len({block.id for block in self.blocks}) != len(self.blocks):
            raise ValueError("Block identifiers must be unique")
        if sum(block.minutes for block in self.blocks) > 360:
            raise ValueError("Total duration cannot exceed 360 minutes")
        return self


class ClassPlanUpdate(ClassPlanInput):
    version: int = Field(ge=1)


class ClassPlanMetadata(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    version: int
    updated_at: datetime


class ClassPlanSummary(ClassPlanMetadata):
    title: str
    objective: str
    block_count: int
    target_minutes: int
    is_template: bool


class ClassPlanRead(ClassPlanInput, ClassPlanMetadata):
    @computed_field
    @property
    def block_count(self) -> int:
        return len(self.blocks)


class ClassPlanPage(BaseModel):
    items: list[ClassPlanSummary]
    has_more: bool


class ClassCheckInput(BaseModel):
    student_id: uuid.UUID
    version: int = Field(ge=1)


class ClassBlockCheck(BaseModel):
    block_id: uuid.UUID
    exercise_id: uuid.UUID
    status: Literal["blocked", "no_conflict"]
    reasons: list[str]
    alternatives: list[ExerciseSettings]


class ClassAssignmentSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    class_id: uuid.UUID
    class_version: int
    title: str
    created_at: datetime


class ClassAssignmentRead(ClassAssignmentSummary):
    plan: ClassPlanInput
    exercises: list[ExerciseSettings]


class ClassAssignmentPage(BaseModel):
    items: list[ClassAssignmentSummary]
    has_more: bool


class ClassAssignmentBlocked(BaseModel):
    detail: str = "Class assignment blocked"
    checks: list[ClassBlockCheck] = Field(default_factory=list)
