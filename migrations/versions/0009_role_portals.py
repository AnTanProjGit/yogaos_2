"""Link learner accounts and add scoped invitations and published sources."""

import sqlalchemy as sa
from alembic import op

revision = "0009_role_portals"
down_revision = "0008_schedule"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("students", sa.Column("user_id", sa.Uuid()))
    op.create_foreign_key("fk_students_account", "students", "users", ["user_id"], ["id"], ondelete="SET NULL")
    op.create_unique_constraint("uq_student_studio_account", "students", ["organization_id", "user_id"])
    op.add_column("students", sa.Column("anonymized_at", sa.DateTime(timezone=True)))
    op.add_column("knowledge_sources", sa.Column("student_visible", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.create_table(
        "studio_invitations",
        sa.Column("token_digest", sa.String(64), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("student_id", sa.Uuid(), sa.ForeignKey("students.id", ondelete="CASCADE")),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_studio_invitations_student_id", "studio_invitations", ["student_id"])


def downgrade() -> None:
    op.drop_table("studio_invitations")
    op.drop_column("knowledge_sources", "student_visible")
    op.drop_column("students", "anonymized_at")
    op.drop_constraint("uq_student_studio_account", "students", type_="unique")
    op.drop_constraint("fk_students_account", "students", type_="foreignkey")
    op.drop_column("students", "user_id")
