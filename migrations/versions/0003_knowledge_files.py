"""Store original knowledge files and their indexing status."""

import sqlalchemy as sa
from alembic import op

revision = "0003_knowledge_files"
down_revision = "0002_knowledge_base"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("knowledge_sources", sa.Column("context", sa.Text()))
    op.add_column("knowledge_sources", sa.Column("processing_error", sa.Text()))
    op.create_table(
        "knowledge_files",
        sa.Column(
            "source_id",
            sa.Uuid(),
            sa.ForeignKey("knowledge_sources.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("media_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("knowledge_files")
    op.drop_column("knowledge_sources", "processing_error")
    op.drop_column("knowledge_sources", "context")
