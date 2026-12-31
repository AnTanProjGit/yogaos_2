import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)]
Amount = Annotated[int, Field(ge=0, le=100_000_000)]
LeadStage = Literal["new", "trial", "active", "paused"]


class SubscriptionInput(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    title: Title
    description: str = Field(default="", max_length=5000)
    instructor_id: uuid.UUID | None = None
    room: str | None = Field(default=None, max_length=160)
    sessions_count: int = Field(default=8, ge=1, le=10_000)
    duration_days: int = Field(default=30, ge=1, le=10_000)
    price_minor: Amount = 0
    is_active: bool = True


class SubscriptionUpdate(SubscriptionInput):
    title: Title = "Абонемент"


class SubscriptionRead(SubscriptionInput):
    id: uuid.UUID
    organization_id: uuid.UUID
    instructor_name: str
    created_at: datetime
    updated_at: datetime


class LeadInput(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    full_name: Title
    contact: str = Field(default="", max_length=320)
    instructor_id: uuid.UUID | None = None
    student_id: uuid.UUID | None = None
    subscription_plan_id: uuid.UUID | None = None
    stage: LeadStage = "new"
    notes: str | None = Field(default=None, max_length=10000)
    next_contact_date: AwareDatetime | None = None


class LeadUpdate(LeadInput):
    full_name: Title = "Ученик"


class LeadRead(LeadInput):
    id: uuid.UUID
    organization_id: uuid.UUID
    instructor_name: str
    subscription_title: str | None
    updated_at: datetime


class Installment(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    due_date: str = Field(max_length=40, pattern=r"^\d{4}-\d{2}-\d{2}(T.+)?$")
    amount_minor: Amount
    status: Literal["paid", "pending", "overdue"]
    note: str | None = Field(default=None, max_length=1000)


class PaymentFields(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    title: Title
    schedule_id: uuid.UUID | None = None
    instructor_id: uuid.UUID | None = None
    subscription_plan_id: uuid.UUID | None = None
    base_amount_minor: Amount = 0
    discount_minor: Amount = 0
    discount_label: str | None = Field(default=None, max_length=200)
    paid_amount_minor: Amount = 0
    due_date: AwareDatetime | None = None
    installments: list[Installment] = Field(default_factory=list, max_length=100)
    notes: str | None = Field(default=None, max_length=10000)


class PaymentCreate(PaymentFields):
    student_id: uuid.UUID


class PaymentUpdate(PaymentFields):
    title: Title = "График платежей"


class PaymentRead(PaymentCreate):
    id: uuid.UUID
    organization_id: uuid.UUID
    student_name: str
    instructor_name: str | None
    subscription_title: str | None
    net_amount_minor: int
    debt_minor: int
    debt_ratio: float
    payment_status: Literal["paid", "partial", "unpaid", "reported"]
    updated_at: datetime


class PaymentTotals(BaseModel):
    total_expected_minor: int
    total_discount_minor: int
    total_paid_minor: int
    total_debt_minor: int


class FinanceTransactionInput(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    kind: Literal["income", "expense"]
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
    amount_minor: int = Field(gt=0, le=1_000_000_000)
    occurred_on: AwareDatetime
    description: str = Field(default="", max_length=2000)
    instructor_id: uuid.UUID | None = None
    status: Literal["planned", "paid", "cancelled"] = "planned"


class FinanceTransactionRead(FinanceTransactionInput):
    id: uuid.UUID
    organization_id: uuid.UUID
    instructor_name: str | None
    created_at: datetime


class FinanceSummary(BaseModel):
    income_minor: int
    expense_minor: int
    profit_minor: int
    planned_expense_minor: int
    by_category: dict[str, int]


class FinanceStatusUpdate(BaseModel):
    status: Literal["planned", "paid", "cancelled"]


class GroupPaymentSummary(PaymentTotals):
    schedule_id: uuid.UUID
    paid_count: int
    debt_count: int
    items: list[PaymentRead]


class AttendanceRow(BaseModel):
    booking_id: uuid.UUID
    schedule_id: uuid.UUID
    schedule_title: str
    starts_at: datetime
    ends_at: datetime
    timezone: str
    room: str
    instructor_id: uuid.UUID | None
    instructor_name: str
    student_id: uuid.UUID
    student_name: str
    booking_status: Literal["confirmed", "waitlisted", "cancelled"]
    attendance: Literal["present", "absent"] | None
    requested_at: datetime
    confirmed_at: datetime | None = None
    payment_schedule: PaymentRead | None


class SubscriptionSelect(BaseModel):
    subscription_plan_id: uuid.UUID


class PaymentReport(BaseModel):
    amount_minor: int = Field(ge=1, le=100_000_000)
    note: str = Field(default="", max_length=1000)
