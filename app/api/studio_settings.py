from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings as server_settings
from app.core.db import get_db
from app.dependencies import ADMIN_ROLES, StudioAccess, require_roles
from app.gemini import valid_model
from app.generation import available_models
from app.models import AiMonthlyUsage, Organization, StudioSettings
from app.studio_schemas import (
    ExerciseSettings,
    StudioAiModels,
    StudioConfig,
    StudioSettingsRead,
    StudioSettingsUpdate,
    TokenUsage,
)
from app.studio_settings import (
    current_month,
    has_faiss,
    load_settings,
    lock_studio,
    store_settings,
    studio_config,
    verify_settings_version,
)

router = APIRouter(prefix="/studio")
admin_access = require_roles(*ADMIN_ROLES)


async def read_settings(db: AsyncSession, organization: Organization) -> StudioSettingsRead:
    record = await db.get(StudioSettings, organization.id)
    month = current_month()
    usage = await db.get(AiMonthlyUsage, (organization.id, month))
    return StudioSettingsRead(
        config=StudioConfig.model_validate(record.config) if record else StudioConfig(),
        version=record.version if record else 0,
        month=month,
        usage=TokenUsage.model_validate(usage) if usage else TokenUsage(),
    )


@router.get("/settings", response_model=StudioSettingsRead)
async def get_settings(
    response: Response,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await read_settings(db, access[0])


@router.put("/settings", response_model=StudioSettingsRead)
async def update_settings(
    payload: StudioSettingsUpdate,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization, _ = access
    current = await studio_config(db, organization.id)
    if payload.config.search_backend == "faiss" and current.search_backend != "faiss" and not has_faiss():
        raise HTTPException(422, "FAISS is unavailable")
    if payload.config.llm_provider == "gemini":
        key = server_settings().gemini_api_key
        if not key or not key.get_secret_value():
            raise HTTPException(422, "Gemini API key is not configured")
        if not valid_model(payload.config.llm_model):
            raise HTTPException(422, "Gemini model is unavailable")
    if payload.config.llm_provider == "ollama" and (
        current.llm_provider != "ollama" or current.llm_model != payload.config.llm_model
    ):
        ready, models = await available_models()
        if not ready or payload.config.llm_model not in models:
            raise HTTPException(422, "Ollama model is unavailable")

    await lock_studio(db, organization.id)
    record, current = await load_settings(db, organization.id)
    verify_settings_version(record, payload.version)
    existing = {exercise.id: exercise for exercise in current.exercises}
    exercises = [
        ExerciseSettings.model_validate(existing[exercise.id].model_dump() | exercise.model_dump(exclude_unset=True))
        if exercise.id in existing else exercise for exercise in payload.config.exercises
    ]
    config = payload.config.model_copy(update={
        "exercises": exercises,
        "timezone": payload.config.timezone if "timezone" in payload.config.model_fields_set else current.timezone,
        "max_bot": current.max_bot,
    })
    store_settings(db, organization.id, record, config)
    await db.flush()
    result = await read_settings(db, organization)
    await db.commit()
    return result


@router.get("/ai-models", response_model=StudioAiModels)
async def list_ai_models(response: Response, _: StudioAccess = Depends(admin_access)):
    response.headers["Cache-Control"] = "private, no-store"
    ready, models = await available_models()
    return StudioAiModels(
        ollama_available=ready, models=models, faiss_available=has_faiss(), embedding_model="bge-m3",
    )
