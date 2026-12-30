import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.class_schemas import AtlasDetail, AtlasEdit, AtlasPage
from app.core.db import get_db
from app.dependencies import ADMIN_ROLES, StudioAccess, require_roles, studio_access
from app.studio_schemas import ExerciseKind, ExerciseLevel, ExerciseSettings, StudioConfig
from app.studio_settings import load_settings, lock_studio, store_settings, verify_settings_version

router = APIRouter(prefix="/asanas")
admin_access = require_roles(*ADMIN_ROLES)


def atlas_detail(exercise: ExerciseSettings, config: StudioConfig, version: int) -> AtlasDetail:
    alternatives = [
        item for item in config.exercises
        if item.id != exercise.id and item.group == exercise.group and item.kind == exercise.kind
    ]
    return AtlasDetail(exercise=exercise, alternatives=alternatives, version=version)


@router.get("", response_model=AtlasPage)
async def list_atlas(
    q: str = Query(default="", max_length=160),
    kind: ExerciseKind | None = None,
    level: ExerciseLevel | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=200),
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    record, config = await load_settings(db, access[0].id)
    query = q.strip().casefold()
    items = [
        item for item in config.exercises if (kind is None or item.kind == kind)
        and (level is None or item.level == level)
        and any(query in value.casefold() for value in (item.title, item.english_name, item.sanskrit_name))
    ]
    items.sort(key=lambda item: (item.title.casefold(), item.id))
    return AtlasPage(items=items[offset:offset + limit], total=len(items), version=record.version if record else 0)


@router.get("/{exercise_id}", response_model=AtlasDetail)
async def read_exercise(
    exercise_id: uuid.UUID,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    record, config = await load_settings(db, access[0].id)
    exercise = next((item for item in config.exercises if item.id == exercise_id), None)
    if exercise is None:
        raise HTTPException(404, "Exercise not found")
    return atlas_detail(exercise, config, record.version)


async def save_exercise(
    db: AsyncSession, organization_id: uuid.UUID, payload: AtlasEdit, exercise_id: uuid.UUID | None,
) -> AtlasDetail:
    await lock_studio(db, organization_id)
    record, config = await load_settings(db, organization_id)
    verify_settings_version(record, payload.version)
    exercises = {item.id: item for item in config.exercises}
    item = payload.exercise
    if exercise_id is None:
        if item.id in exercises:
            raise HTTPException(409, "Exercise already exists")
        if len(exercises) >= 200:
            raise HTTPException(422, "Atlas is full")
    elif exercise_id not in exercises:
        raise HTTPException(404, "Exercise not found")
    elif item.id != exercise_id:
        raise HTTPException(422, "Exercise identifier cannot change")
    exercises[item.id] = item
    config.exercises = list(exercises.values())
    saved = store_settings(db, organization_id, record, config)
    await db.commit()
    return atlas_detail(item, config, saved.version)


@router.post("", response_model=AtlasDetail, status_code=201)
async def create_exercise(
    payload: AtlasEdit,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    return await save_exercise(db, access[0].id, payload, None)


@router.put("/{exercise_id}", response_model=AtlasDetail)
async def update_exercise(
    exercise_id: uuid.UUID,
    payload: AtlasEdit,
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    return await save_exercise(db, access[0].id, payload, exercise_id)


@router.delete("/{exercise_id}", status_code=204)
async def delete_exercise(
    exercise_id: uuid.UUID,
    version: int = Query(ge=1),
    access: StudioAccess = Depends(admin_access),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    await lock_studio(db, organization_id)
    record, config = await load_settings(db, organization_id)
    verify_settings_version(record, version)
    exercises = [item for item in config.exercises if item.id != exercise_id]
    if len(exercises) == len(config.exercises):
        raise HTTPException(404, "Exercise not found")
    config.exercises = exercises
    store_settings(db, organization_id, record, config)
    await db.commit()
    return Response(status_code=204)
