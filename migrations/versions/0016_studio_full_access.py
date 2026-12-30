"""Allow a studio administrator to manage the whole team."""

import sqlalchemy as sa
from alembic import op

revision = "0016_studio_full_access"
down_revision = "0015_browser_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("memberships", sa.Column("full_access", sa.Boolean(), server_default=sa.false(), nullable=False))


def downgrade() -> None:
    op.drop_column("memberships", "full_access")
