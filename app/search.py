import logging
import re
import uuid
from collections import defaultdict

import httpx
from sqlalchemy import select
from sqlalchemy.engine import Row
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.embeddings import EmbeddingError, embed_texts
from app.models import KnowledgeChunk, KnowledgeChunkEmbedding, KnowledgeFile, KnowledgeSource
from app.studio_settings import has_faiss

logger = logging.getLogger(__name__)
WORD = re.compile(r"[\w-]{3,}")
MIN_COSINE_SIMILARITY = 0.6
RRF_RANK_OFFSET = 60


def find_with_faiss(rows: list[Row], embedding: list[float], limit: int) -> list[Row]:
    import faiss
    import numpy as np

    if not rows:
        return []
    documents = np.ascontiguousarray([row.vector for row in rows], dtype=np.float32)
    question = np.ascontiguousarray([embedding], dtype=np.float32)
    faiss.normalize_L2(documents)
    faiss.normalize_L2(question)
    index = faiss.IndexFlatIP(documents.shape[1])
    index.add(documents)
    similarities, positions = index.search(question, min(len(rows), limit))
    return [
        rows[position] for score, position in zip(similarities[0], positions[0], strict=True)
        if position >= 0 and score >= MIN_COSINE_SIMILARITY
    ]


async def search_knowledge(
    db: AsyncSession, organization_id: uuid.UUID, question: str, limit: int,
    backend: str = "pgvector", *, student_only: bool = False,
) -> list[Row]:
    if not question.strip():
        return []
    query = (
        select(
            KnowledgeChunk.id, KnowledgeChunk.source_id, KnowledgeChunk.chunk_index,
            KnowledgeChunk.content, KnowledgeSource.title, KnowledgeSource.source_type,
            KnowledgeSource.indexed_at, KnowledgeFile.source_id.is_not(None).label("has_file"),
        )
        .join(KnowledgeSource, KnowledgeSource.id == KnowledgeChunk.source_id)
        .outerjoin(KnowledgeFile, KnowledgeFile.source_id == KnowledgeSource.id)
        .where(KnowledgeSource.organization_id == organization_id, KnowledgeSource.status == "indexed")
    )
    if student_only:
        query = query.where(KnowledgeSource.student_visible)
    stable_order = (KnowledgeSource.created_at.desc(), KnowledgeSource.id.desc(), KnowledgeChunk.chunk_index)
    candidate_limit = limit * 3
    words = set(WORD.findall(question.lower()))
    keyword_matches = []
    if words:
        for row in await db.execute(query.order_by(*stable_order)):
            terms = set(WORD.findall(f"{row.title}\n{row.content}".lower()))
            if score := len(words & terms):
                keyword_matches.append((score, row))
    keyword_matches.sort(key=lambda match: match[0], reverse=True)
    lexical = [row for _, row in keyword_matches[:candidate_limit]]

    embedding_url = get_settings().vector_provider_url
    if backend == "keywords" or embedding_url is None:
        return lexical[:limit]

    vectors = query.join(KnowledgeChunkEmbedding, KnowledgeChunkEmbedding.chunk_id == KnowledgeChunk.id)
    if not await db.scalar(select(vectors.exists())):
        return lexical[:limit]
    try:
        async with httpx.AsyncClient(
            base_url=str(embedding_url), timeout=httpx.Timeout(15, connect=2), trust_env=False,
        ) as client:
            (embedding,) = await embed_texts(client, [question])
    except EmbeddingError:
        logger.warning("Vector search unavailable for organization %s", organization_id)
        return lexical[:limit]

    if backend == "faiss" and has_faiss():
        rows = (await db.execute(
            vectors.add_columns(KnowledgeChunkEmbedding.embedding.label("vector")),
        )).all()
        semantic = await run_in_threadpool(find_with_faiss, rows, embedding, candidate_limit)
    else:
        distance = KnowledgeChunkEmbedding.embedding.cosine_distance(embedding)
        semantic = (await db.execute(
            vectors.where(distance <= 1 - MIN_COSINE_SIMILARITY)
            .order_by(distance, *stable_order)
            .limit(candidate_limit)
        )).all()

    # Reciprocal rank fusion combines ranked results without mixing keyword counts and distances.
    rows_by_id = {}
    ranks = defaultdict(float)
    for matches in (lexical, semantic):
        for rank, row in enumerate(matches, start=1):
            rows_by_id[row.id] = row
            ranks[row.id] += 1 / (RRF_RANK_OFFSET + rank)
    return sorted(rows_by_id.values(), key=lambda row: ranks[row.id], reverse=True)[:limit]
