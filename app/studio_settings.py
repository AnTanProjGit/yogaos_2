import uuid
from datetime import UTC, datetime
from importlib.util import find_spec

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Organization, StudioSettings
from app.studio_schemas import StudioConfig


async def studio_config(db: AsyncSession, organization_id: uuid.UUID) -> StudioConfig:
    _, config = await load_settings(db, organization_id)
    return config


async def lock_studio(db: AsyncSession, organization_id: uuid.UUID, *, shared: bool = False) -> None:
    await db.scalar(
        select(Organization.id).where(Organization.id == organization_id).with_for_update(read=shared),
    )


async def load_settings(
    db: AsyncSession, organization_id: uuid.UUID,
) -> tuple[StudioSettings | None, StudioConfig]:
    record = await db.get(StudioSettings, organization_id, populate_existing=True)
    return record, StudioConfig.model_validate(record.config) if record else StudioConfig()


def verify_settings_version(record: StudioSettings | None, version: int) -> None:
    if (record.version if record else 0) != version:
        raise HTTPException(409, "Studio settings changed")


def store_settings(
    db: AsyncSession, organization_id: uuid.UUID, record: StudioSettings | None, config: StudioConfig,
) -> StudioSettings:
    if record is None:
        record = StudioSettings(
            organization_id=organization_id, version=1, config=config.model_dump(mode="json"),
        )
        db.add(record)
    else:
        record.version += 1
        record.config = config.model_dump(mode="json")
    return record

def current_month():
    return datetime.now(UTC).date().replace(day=1)


def has_faiss() -> bool:
    return find_spec("faiss") is not None
