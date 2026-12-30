"""Store subscriptions, leads and payment schedules for the React workspace."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0012_crm"
down_revision = "0011_max_workflows"
branch_labels = None
depends_on = None


def reference(name, table, *, required=False):
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(f"{table}.id", ondelete="CASCADE" if required else "SET NULL"),
        nullable=not required,
    )


def timestamp(name):
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def upgrade():
    op.create_table(
        "subscription_plans",
        sa.Column("id", sa.Uuid(), primary_key=True),
        reference("organization_id", "organizations", required=True),
        reference("instructor_id", "users"),
        sa.Column("room", sa.String(160)),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("sessions_count", sa.Integer(), nullable=False),
        sa.Column("duration_days", sa.Integer(), nullable=False),
        sa.Column("price_minor", sa.BigInteger(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        timestamp("created_at"),
        timestamp("updated_at"),
    )
    op.create_index("ix_subscription_plans_organization_id", "subscription_plans", ["organization_id"])
    op.create_table(
        "crm_leads",
        sa.Column("id", sa.Uuid(), primary_key=True),
        reference("organization_id", "organizations", required=True),
        reference("instructor_id", "users"),
        reference("student_id", "students"),
        reference("subscription_plan_id", "subscription_plans"),
        sa.Column("full_name", sa.String(200), nullable=False),
        sa.Column("contact", sa.String(320), nullable=False),
        sa.Column("stage", sa.String(20), nullable=False),
        sa.Column("notes", sa.Text()),
        sa.Column("next_contact_date", sa.DateTime(timezone=True)),
        timestamp("updated_at"),
    )
    op.create_index("ix_crm_leads_organization_id", "crm_leads", ["organization_id"])
    op.create_table(
        "payment_schedules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        reference("organization_id", "organizations", required=True),
        reference("student_id", "students", required=True),
        reference("schedule_id", "schedules"),
        reference("instructor_id", "users"),
        reference("subscription_plan_id", "subscription_plans"),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("base_amount_minor", sa.BigInteger(), nullable=False),
        sa.Column("discount_minor", sa.BigInteger(), nullable=False),
        sa.Column("discount_label", sa.String(200)),
        sa.Column("paid_amount_minor", sa.BigInteger(), nullable=False),
        sa.Column("reported_amount_minor", sa.BigInteger()),
        sa.Column("due_date", sa.DateTime(timezone=True)),
        sa.Column("installments", JSONB(), nullable=False),
        sa.Column("notes", sa.Text()),
        timestamp("updated_at"),
    )
    op.create_index(
        "ix_payment_schedules_studio_student", "payment_schedules", ["organization_id", "student_id"],
    )


def downgrade():
    op.drop_table("payment_schedules")
    op.drop_table("crm_leads")
    op.drop_table("subscription_plans")
