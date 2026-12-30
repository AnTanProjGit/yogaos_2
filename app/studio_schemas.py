import json
import uuid
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Intensity = Literal["low", "moderate", "high"]
ExerciseKind = Literal["asana", "breathing", "meditation", "relaxation"]
ExerciseLevel = Literal["beginner", "intermediate", "advanced"]
Tag = Annotated[
    str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=1, max_length=60)
]
SmallText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class ExerciseSettings(BaseModel):
    id: uuid.UUID
    title: SmallText
    group: Tag
    intensity: Intensity
    tags: list[Tag] = Field(min_length=1, max_length=20)
    kind: ExerciseKind = "asana"
    level: ExerciseLevel = "beginner"
    english_name: str = Field(default="", max_length=160)
    sanskrit_name: str = Field(default="", max_length=160)
    technique: str = Field(default="", max_length=4000)
    props: list[SmallText] = Field(default_factory=list, max_length=10)


@lru_cache
def starter_atlas() -> list[dict]:
    path = Path(__file__).with_name("data") / "atlas.json"
    return json.loads(path.read_text(encoding="utf-8"))


class MaxBotConfig(BaseModel):
    bot_name: str = Field(default="MAX-бот", min_length=1, max_length=80)
    welcome_message: str = Field(
        default="Здравствуйте! Помогу посмотреть занятия, напоминания, абонементы и материалы студии.",
        min_length=1, max_length=600,
    )
    accent_color: str = Field(default="#1f4a3a", pattern=r"^#[0-9a-fA-F]{6}$")
    show_reminders: bool = True
    show_group_schedule: bool = True
    show_individual_schedule: bool = True
    show_subscription_picker: bool = True
    show_payments: bool = True
    show_library_search: bool = True
    allow_self_booking: bool = True
    reminder_hours_before: int = Field(default=24, ge=1, le=168)
    payment_hint: str = Field(
        default="Оплата переводом по СБП или в зале студии. После перевода сообщите об оплате.",
        max_length=300,
    )
    quick_replies: list[SmallText] = Field(
        default_factory=lambda: ["Напоминания", "Группы", "Индивидуальные", "Абонемент и оплаты"],
        max_length=8,
    )


class StudioConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    search_backend: Literal["keywords", "pgvector", "faiss"] = "pgvector"
    llm_provider: Literal["none", "ollama", "gemini"] = "none"
    llm_model: str = Field(default="", max_length=120, pattern=r"^[a-zA-Z0-9._:/-]*$")
    llm_endpoint: str = Field(default="", max_length=500)
    rag_chunk_size: int = Field(default=1200, ge=200, le=10000)
    rag_chunk_overlap: int = Field(default=150, ge=0, le=9999)
    rag_top_k: int = Field(default=5, ge=1, le=20)
    max_bot: MaxBotConfig | None = None
    agent: Literal["tutor", "summary"] = "tutor"
    context_tokens: int = Field(default=4096, ge=2048, le=16384)
    max_output_tokens: int = Field(default=512, ge=64, le=2048)
    monthly_token_limit: int = Field(default=100_000, ge=0, le=100_000_000)
    teacher_health_access: bool = False
    timezone: str = Field(default="Europe/Moscow", max_length=80)
    exercises: list[ExerciseSettings] = Field(
        default_factory=lambda: [ExerciseSettings.model_validate(item) for item in starter_atlas()], max_length=200,
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as error:
            raise ValueError("Choose a valid IANA timezone") from error
        return value

    @model_validator(mode="after")
    def validate_settings(self):
        if self.rag_chunk_overlap >= self.rag_chunk_size:
            raise ValueError("Chunk overlap must be smaller than the chunk size")
        if self.llm_provider != "none" and not self.llm_model:
            raise ValueError("Select a model")
        if self.context_tokens < self.max_output_tokens + 1024:
            raise ValueError("The context must leave at least 1024 tokens for the prompt")
        if len({exercise.id for exercise in self.exercises}) != len(self.exercises):
            raise ValueError("Exercise identifiers must be unique")
        return self


class StudioSettingsUpdate(BaseModel):
    version: int = Field(ge=0)
    config: StudioConfig


class TokenUsage(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    input_tokens: int = 0
    output_tokens: int = 0
    requests: int = 0


class StudioSettingsRead(StudioSettingsUpdate):
    month: date
    usage: TokenUsage


class StudioAiModels(BaseModel):
    ollama_available: bool
    models: list[str]
    faiss_available: bool
    embedding_model: str


class StudentHealthDetails(BaseModel):
    conditions: list[SmallText] = Field(default_factory=list, max_length=40)
    review_level: Literal["pending", "standard", "adapted", "hold"] = "pending"
    max_intensity: Intensity = "low"
    blocked_tags: list[Tag] = Field(default_factory=list, max_length=30)


class StudentHealthUpdate(StudentHealthDetails):
    version: uuid.UUID | None = None
    consent: Literal[True]


class StudentHealthRead(StudentHealthDetails):
    version: uuid.UUID
    consent_recorded_at: datetime
    consent_version: str
    updated_at: datetime


class HealthAuditRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_name: str | None
    action: str
    created_at: datetime


class HealthExerciseCheck(BaseModel):
    exercise_ids: list[uuid.UUID] = Field(min_length=1, max_length=50)


class HealthExerciseResult(BaseModel):
    id: uuid.UUID
    status: Literal["blocked", "no_conflict"]
    reasons: list[str]
    alternatives: list[ExerciseSettings] = Field(default_factory=list)


class HealthStudioRead(BaseModel):
    can_edit: bool
    profile: StudentHealthRead | None
    exercises: list[ExerciseSettings]
