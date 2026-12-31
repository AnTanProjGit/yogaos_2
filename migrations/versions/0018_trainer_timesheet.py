"""Track approved trainer minutes independently of scheduled duration."""

import sqlalchemy as sa
from alembic import op

revision = "0018_trainer_timesheet"
down_revision = "0017_finance"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schedules", sa.Column("worked_minutes", sa.Integer(), nullable=True))
    op.create_check_constraint(
        "ck_schedule_worked_minutes", "schedules", "worked_minutes BETWEEN 0 AND 720",
    )


def downgrade() -> None:
    op.drop_constraint("ck_schedule_worked_minutes", "schedules", type_="check")
    op.drop_column("schedules", "worked_minutes")
