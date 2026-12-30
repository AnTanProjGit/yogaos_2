"""Revoke previously issued sessions when a password is reset."""

import sqlalchemy as sa
from alembic import op

revision = "0014_auth_version"
down_revision = "0013_firebase_identity"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("auth_version", sa.Integer(), server_default="0", nullable=False))


def downgrade():
    op.drop_column("users", "auth_version")
