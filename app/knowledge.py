import logging
import re
import uuid
from datetime import UTC, datetime
from io import BytesIO
from pathlib import PurePosixPath
from zipfile import ZipFile

import httpx
from defusedxml.ElementTree import fromstring
from fastapi import HTTPException
from pypdf import PdfReader
from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.embeddings import EMBEDDING_BATCH_SIZE, EmbeddingError, embed_texts
from app.models import KnowledgeChunk, KnowledgeChunkEmbedding, KnowledgeFile, KnowledgeSource
from app.studio_schemas import StudioConfig
from app.studio_settings import studio_config

MAX_FILE_BYTES = 32 * 1024 * 1024
MAX_TEXT_CHARS = 2_000_000
logger = logging.getLogger(__name__)

FORMATS = {
    ".txt": ("text", "text/plain"),
    ".md": ("markdown", "text/markdown"),
    ".csv": ("text", "text/csv"),
    ".json": ("text", "application/json"),
    ".pdf": ("pdf", "application/pdf"),
    ".docx": (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    ".png": ("image", "image/png"),
    ".jpg": ("image", "image/jpeg"),
    ".jpeg": ("image", "image/jpeg"),
    ".webp": ("image", "image/webp"),
    ".gif": ("image", "image/gif"),
    ".mp4": ("video", "video/mp4"),
    ".m4v": ("video", "video/mp4"),
    ".mov": ("video", "video/quicktime"),
    ".webm": ("video", "video/webm"),
}

BYTE_MARKERS = {
    "application/pdf": (0, (b"%PDF-",)),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
        0, (b"PK\x03\x04",),
    ),
    "image/png": (0, (b"\x89PNG\r\n\x1a\n",)),
    "image/jpeg": (0, (b"\xff\xd8\xff",)),
    "image/webp": (8, (b"WEBP",)),
    "image/gif": (0, (b"GIF87a", b"GIF89a")),
    "video/mp4": (4, (b"ftyp",)),
    "video/quicktime": (4, (b"ftyp", b"moov", b"mdat", b"wide", b"free")),
    "video/webm": (0, (b"\x1a\x45\xdf\xa3",)),
}


class FileTextError(ValueError):
    pass


def build_file_source(
    organization_id: uuid.UUID,
    user_id: uuid.UUID,
    filename: str,
    data: bytes,
    *,
    title: str | None,
    context: str | None,
) -> KnowledgeSource:
    safe_name = PurePosixPath(filename.replace("\\", "/")).name
    safe_name = re.sub(r"[\x00-\x1f\x7f]", "", safe_name).strip()
    path = PurePosixPath(safe_name)
    format_ = FORMATS.get(path.suffix.lower())
    if not format_:
        raise HTTPException(415, "Unsupported file format")
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, "File is too large")
    if not data:
        raise HTTPException(422, "File is empty")

    source_type, media_type = format_
    signature = BYTE_MARKERS.get(media_type)
    if signature:
        offset, markers = signature
        if not data.startswith(markers, offset):
            raise HTTPException(415, "File content does not match its format")
    elif b"\0" in data and not data.startswith((b"\xff\xfe", b"\xfe\xff")):
        raise HTTPException(415, "File content does not match its format")

    return KnowledgeSource(
        organization_id=organization_id,
        created_by_id=user_id,
        title=(title or "").strip() or path.stem[:300] or safe_name[:300],
        source_type=source_type,
        content="",
        context=(context or "").strip() or None,
        file=KnowledgeFile(
            filename=path.stem[:255 - len(path.suffix)] + path.suffix,
            media_type=media_type,
            size_bytes=len(data),
            data=data,
        ),
    )


def pdf_text(data: bytes) -> str:
    reader = PdfReader(BytesIO(data), strict=False)
    if reader.is_encrypted:
        raise FileTextError("PDF защищён паролем.")
    if len(reader.pages) > 250:
        raise FileTextError("Для автоматического извлечения PDF должен содержать не более 250 страниц.")
    text = []
    remaining = MAX_TEXT_CHARS
    for page in reader.pages:
        part = (page.extract_text() or "")[:remaining]
        text.append(part)
        remaining -= len(part) + 1
        if remaining <= 0:
            break
    return "\n".join(text)


def docx_text(data: bytes) -> str:
    with ZipFile(BytesIO(data)) as archive:
        document = archive.getinfo("word/document.xml")
        if document.file_size > 16 * 1024 * 1024:
            raise FileTextError("Внутренний документ DOCX слишком велик для извлечения текста.")
        root = fromstring(archive.read(document))
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    return "\n".join("".join(node.text or "" for node in paragraph.iter(f"{ns}t"))
                     for paragraph in root.iter(f"{ns}p"))


def extract_text(source_type: str, data: bytes) -> str:
    try:
        if source_type == "pdf":
            text = pdf_text(data)
        elif source_type == "docx":
            text = docx_text(data)
        else:
            encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
            text = data.decode(encoding)
    except FileTextError:
        raise
    except UnicodeError as error:
        raise FileTextError("Текстовый файл должен иметь кодировку UTF-8 или UTF-16 с BOM.") from error
    except Exception as error:
        raise FileTextError("Не удалось прочитать структуру файла.") from error
    return text.replace("\0", "")[:MAX_TEXT_CHARS].strip()


def split_into_chunks(content: str, chunk_size: int = 1200, overlap: int = 150) -> list[str]:
    normalized = re.sub(r"\s+", " ", content).strip()
    if not normalized:
        return []
    chunks = []
    start = 0
    while start < len(normalized):
        end = min(start + chunk_size, len(normalized))
        if end < len(normalized):
            boundary = normalized.rfind(" ", start, end)
            if boundary > start + chunk_size // 2:
                end = boundary
        chunks.append(normalized[start:end].strip())
        if end == len(normalized):
            break
        start = max(end - overlap, start + 1)
    return chunks


def chunks_without_embeddings(source_id: uuid.UUID | InstrumentedAttribute[uuid.UUID]):
    return (
        select(KnowledgeChunk.id, KnowledgeChunk.content)
        .outerjoin(KnowledgeChunkEmbedding, KnowledgeChunkEmbedding.chunk_id == KnowledgeChunk.id)
        .where(KnowledgeChunk.source_id == source_id, KnowledgeChunkEmbedding.chunk_id.is_(None))
    )


async def fill_source_embeddings(
    db: AsyncSession, source_id: uuid.UUID, title: str, embedding_url: str,
) -> int:
    query = (
        chunks_without_embeddings(source_id).order_by(KnowledgeChunk.id).limit(EMBEDDING_BATCH_SIZE)
    )
    count = 0
    async with httpx.AsyncClient(
        base_url=embedding_url, timeout=httpx.Timeout(90, connect=2), trust_env=False,
    ) as client:
        while rows := (await db.execute(query)).all():
            embeddings = await embed_texts(client, [f"{title}\n{row.content}" for row in rows])
            await db.execute(insert(KnowledgeChunkEmbedding), [
                {"chunk_id": row.id, "embedding": embedding}
                for row, embedding in zip(rows, embeddings, strict=True)
            ])
            count += len(rows)
    return count


async def index_source(db: AsyncSession, source: KnowledgeSource, *, config: StudioConfig | None = None) -> None:
    problem = None
    if source.file and source.source_type not in {"image", "video"} and not source.content:
        original = await db.scalar(
            select(KnowledgeFile.data).where(KnowledgeFile.source_id == source.id)
        )
        try:
            source.content = await run_in_threadpool(extract_text, source.source_type, original)
        except FileTextError as error:
            problem = str(error)

    text = "\n\n".join(part for part in (source.context, source.content) if part)
    config = config or await studio_config(db, source.organization_id)
    fragments = split_into_chunks(text, config.rag_chunk_size, config.rag_chunk_overlap)
    if not fragments:
        await db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.source_id == source.id))
        source.status = "failed" if problem else "needs_context"
        source.processing_error = problem
        source.indexed_at = None
        return

    existing = (await db.scalars(
        select(KnowledgeChunk).where(KnowledgeChunk.source_id == source.id)
        .order_by(KnowledgeChunk.chunk_index, KnowledgeChunk.id)
    )).all()
    retained = set()
    stale = []
    for chunk in existing:
        index = chunk.chunk_index
        if 0 <= index < len(fragments) and index not in retained and chunk.content == fragments[index]:
            retained.add(index)
        else:
            stale.append(chunk.id)
    if stale:
        await db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.id.in_(stale)))
    db.add_all(
        KnowledgeChunk(source_id=source.id, chunk_index=index, content=content)
        for index, content in enumerate(fragments) if index not in retained
    )
    source.status = "indexed"
    source.processing_error = problem
    source.indexed_at = datetime.now(UTC)
    if embedding_url := get_settings().vector_provider_url:
        try:
            await fill_source_embeddings(db, source.id, source.title, str(embedding_url))
        except EmbeddingError:
            logger.warning("Vector indexing unavailable for knowledge source %s", source.id)
