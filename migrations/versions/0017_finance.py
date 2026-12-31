"""Add studio finance ledger for income, expenses, payroll and taxes."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0017_finance"
down_revision = "0016_studio_full_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "finance_transactions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("organization_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("category", sa.String(80), nullable=False),
        sa.Column("amount_minor", sa.BigInteger(), nullable=False),
        sa.Column("occurred_on", sa.DateTime(timezone=True), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("instructor_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("status", sa.String(20), nullable=False, server_default="planned"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kind IN ('income', 'expense')", name="ck_finance_kind"),
        sa.CheckConstraint("status IN ('planned', 'paid', 'cancelled')", name="ck_finance_status"),
        sa.CheckConstraint("amount_minor > 0", name="ck_finance_amount"),
    )
    op.create_index("ix_finance_transactions_studio_date", "finance_transactions", ["organization_id", "occurred_on"])


def downgrade() -> None:
    op.drop_index("ix_finance_transactions_studio_date", table_name="finance_transactions")
    op.drop_table("finance_transactions")
