"""Add pgvector storage for BGE-M3 embeddings."""

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import VECTOR

revision = "0005_knowledge_vectors"
down_revision = "0004_ai_requests"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table(
        "knowledge_chunk_embeddings",
        sa.Column(
            "chunk_id", sa.Uuid(),
            sa.ForeignKey("knowledge_chunks.id", ondelete="CASCADE"), primary_key=True,
        ),
        sa.Column("embedding", VECTOR(1024), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("knowledge_chunk_embeddings")
