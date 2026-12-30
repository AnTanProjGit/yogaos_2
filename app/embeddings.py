from typing import Annotated

import httpx
from pydantic import BaseModel, Field, FiniteFloat, ValidationError

EMBEDDING_DIMENSIONS = 1024
EMBEDDING_BATCH_SIZE = 16
Embedding = Annotated[
    list[FiniteFloat], Field(min_length=EMBEDDING_DIMENSIONS, max_length=EMBEDDING_DIMENSIONS)
]


class EmbeddingError(RuntimeError):
    pass


class OllamaEmbeddings(BaseModel):
    embeddings: list[Embedding]


async def embed_texts(client: httpx.AsyncClient, texts: list[str]) -> list[Embedding]:
    try:
        response = await client.post("/api/embed", json={"model": "bge-m3", "input": texts})
        response.raise_for_status()
        vectors = OllamaEmbeddings.model_validate_json(response.content).embeddings
    except (httpx.HTTPError, ValidationError) as error:
        raise EmbeddingError("Ollama could not generate BGE-M3 embeddings") from error

    if len(vectors) != len(texts) or any(not any(vector) for vector in vectors):
        raise EmbeddingError("Ollama returned incomplete or empty BGE-M3 embeddings")
    return vectors
