"""Associate a verified Firebase identity with a YogaOS user."""

import sqlalchemy as sa
from alembic import op

revision = "0013_firebase_identity"
down_revision = "0012_crm"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("firebase_uid", sa.String(128), nullable=True))
    op.create_unique_constraint("uq_users_firebase_uid", "users", ["firebase_uid"])


def downgrade():
    op.drop_constraint("uq_users_firebase_uid", "users", type_="unique")
    op.drop_column("users", "firebase_uid")
