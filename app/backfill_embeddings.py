import asyncio

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.embeddings import EmbeddingError
from app.knowledge import chunks_without_embeddings, fill_source_embeddings
from app.models import KnowledgeSource


async def backfill_embeddings(embedding_url: str) -> int:
    next_source = (
        select(KnowledgeSource.id, KnowledgeSource.title)
        .where(
            KnowledgeSource.status == "indexed",
            chunks_without_embeddings(KnowledgeSource.id).correlate(KnowledgeSource).exists(),
        )
        .order_by(KnowledgeSource.id)
        .limit(1)
        .with_for_update(of=KnowledgeSource)
    )
    added = 0
    try:
        async with SessionLocal() as db:
            while True:
                async with db.begin():
                    source = (await db.execute(next_source)).one_or_none()
                    if source is None:
                        return added
                    added += await fill_source_embeddings(db, source.id, source.title, embedding_url)
    finally:
        await engine.dispose()


def main() -> None:
    embedding_url = get_settings().vector_provider_url
    if embedding_url is None:
        raise SystemExit("Set OLLAMA_URL to an Ollama server with bge-m3 installed.")
    try:
        added = asyncio.run(backfill_embeddings(str(embedding_url)))
    except EmbeddingError as error:
        raise SystemExit(str(error)) from error
    print(f"Added embeddings to {added} knowledge chunks.")


if __name__ == "__main__":
    main()
