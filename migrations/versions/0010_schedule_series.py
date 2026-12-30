"""Group weekly occurrences."""

import sqlalchemy as sa
from alembic import op

revision = "0010_schedule_series"
down_revision = "0009_role_portals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedules", sa.Column("series_id", sa.Uuid()))
    op.create_index("ix_schedules_series", "schedules", ["series_id"])


def downgrade() -> None:
    op.drop_index("ix_schedules_series", table_name="schedules")
    op.drop_column("schedules", "series_id")
