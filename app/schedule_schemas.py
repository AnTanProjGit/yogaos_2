import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, NaiveDatetime, model_validator

from app.class_schemas import ClassPlanInput
from app.learner import PaymentRead
from app.studio_schemas import ExerciseSettings, SmallText


class ScheduleEdit(BaseModel):
    instructor_id: uuid.UUID
    room: SmallText
    timezone: str = Field(max_length=80)
    starts_at: NaiveDatetime
    ends_at: NaiveDatetime
    capacity: int = Field(ge=1, le=100)
    waitlist_enabled: bool = True

    @model_validator(mode="after")
    def validate_time(self):
        if self.starts_at >= self.ends_at:
            raise ValueError("End time must follow the start time")
        if self.starts_at.year > 9998 or self.ends_at.year > 9998:
            raise ValueError("Schedule date outside supported range")
        return self


class ScheduleCreate(ScheduleEdit):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    class_id: uuid.UUID
    class_version: int = Field(ge=1)
    occurrences: int = Field(default=1, ge=1, le=12)


class InstructorRead(BaseModel):
    id: uuid.UUID
    full_name: str


class WorkedMinutesInput(BaseModel):
    worked_minutes: int | None = Field(ge=0, le=720)


class ScheduleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    series_id: uuid.UUID | None
    class_id: uuid.UUID
    class_version: int
    title: str
    instructor_id: uuid.UUID | None
    instructor_name: str
    room: str
    timezone: str
    starts_at: datetime
    ends_at: datetime
    capacity: int
    waitlist_enabled: bool
    cancelled_at: datetime | None
    confirmed: int
    waitlisted: int
    worked_minutes: int | None = None


class ScheduleDetail(ScheduleRead):
    plan: ClassPlanInput
    exercises: list[ExerciseSettings]


class SchedulePage(BaseModel):
    timezone: str
    start: date
    end: date
    items: list[ScheduleRead]
    has_more: bool


class BookInput(BaseModel):
    student_id: uuid.UUID


Attendance = Literal["present", "absent"]


class AttendanceInput(BaseModel):
    attendance: Attendance | None


class BookingRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    student_id: uuid.UUID
    student_name: str
    status: Literal["confirmed", "waitlisted", "cancelled"]
    attendance: Attendance | None
    requested_at: datetime
    position: int | None = None
    confirmed_at: datetime | None = None
    payment: PaymentRead | None = None


class BookingPage(BaseModel):
    items: list[BookingRead]
    has_more: bool
