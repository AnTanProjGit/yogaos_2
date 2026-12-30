"""Store scheduled classes and student bookings."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0008_schedule"
down_revision = "0007_class_plans"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schedules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("class_id", sa.Uuid(), sa.ForeignKey("class_plans.id"), nullable=False),
        sa.Column("class_version", sa.Integer(), nullable=False),
        sa.Column("plan", JSONB(), nullable=False),
        sa.Column("exercises", JSONB(), nullable=False),
        sa.Column("instructor_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("instructor_name", sa.String(200), nullable=False),
        sa.Column("room", sa.String(160), nullable=False),
        sa.Column("room_key", sa.Text(), nullable=False),
        sa.Column("timezone", sa.String(80), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("waitlist_enabled", sa.Boolean(), nullable=False),
        sa.Column("cancelled_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("starts_at < ends_at", name="ck_schedule_time"),
        sa.CheckConstraint("capacity BETWEEN 1 AND 100", name="ck_schedule_capacity"),
    )
    op.create_index("ix_schedules_studio_start", "schedules", ["organization_id", "starts_at", "id"])
    op.create_table(
        "bookings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("schedule_id", sa.Uuid(), sa.ForeignKey("schedules.id", ondelete="CASCADE"), nullable=False),
        sa.Column("student_id", sa.Uuid(), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("attendance", sa.String(20)),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("schedule_id", "student_id", name="uq_booking_student"),
        sa.CheckConstraint("status IN ('confirmed', 'waitlisted', 'cancelled')", name="ck_booking_status"),
        sa.CheckConstraint("attendance IN ('present', 'absent')", name="ck_booking_attendance"),
        sa.CheckConstraint("attendance IS NULL OR status = 'confirmed'", name="ck_booking_confirmed_attendance"),
    )
    op.create_index("ix_bookings_schedule_queue", "bookings", ["schedule_id", "status", "requested_at", "id"])
    op.create_index("ix_bookings_student", "bookings", ["student_id"])


def downgrade() -> None:
    op.drop_table("bookings")
    op.drop_table("schedules")
