"""Store MAX links, booking confirmation, and payment records."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0011_max_workflows"
down_revision = "0010_schedule_series"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("confirmed_by_student_at", sa.DateTime(timezone=True)))
    op.add_column("bookings", sa.Column("adapted_plan", JSONB()))
    op.create_table(
        "booking_payments",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("bookings.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount_minor BETWEEN 1 AND 100000000", name="ck_booking_payment_amount"),
        sa.CheckConstraint("status IN ('reported', 'paid')", name="ck_booking_payment_status"),
    )
    op.create_table(
        "max_link_codes",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("organization_id", "user_id", name="uq_max_link_code_account"),
    )
    op.create_table(
        "max_accounts",
        sa.Column("max_user_id", sa.BigInteger(), primary_key=True, autoincrement=False),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.UniqueConstraint("user_id", name="uq_max_account_user"),
    )
    op.create_table(
        "max_reminders",
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("bookings.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("hours", sa.Integer(), primary_key=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("hours IN (24, 168)", name="ck_max_reminder_window"),
    )
    op.create_table(
        "max_state",
        sa.Column("bot_id", sa.BigInteger(), primary_key=True, autoincrement=False),
        sa.Column("marker", sa.BigInteger()),
    )
    op.create_table(
        "max_inbox",
        sa.Column("key", sa.String(180), primary_key=True),
        sa.Column("event", JSONB()),
        sa.Column("available_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
    )
    op.create_index("ix_max_inbox_available", "max_inbox", ["finished_at", "available_at"])


def downgrade() -> None:
    op.drop_table("max_inbox")
    op.drop_table("max_state")
    op.drop_table("max_reminders")
    op.drop_table("max_accounts")
    op.drop_table("max_link_codes")
    op.drop_table("booking_payments")
    op.drop_column("bookings", "adapted_plan")
    op.drop_column("bookings", "confirmed_by_student_at")
