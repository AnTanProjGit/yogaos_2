import uuid

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.dependencies import StudioAccess, studio_access
from app.group_work import GroupBlock, GroupRead, draft_group, prepare_group
from app.teacher_scope import teacher_scope

router = APIRouter(prefix="/staff/groups")


@router.get("/next", response_model=GroupRead)
async def next_group(
    response: Response, access: StudioAccess = Depends(studio_access), db: AsyncSession = Depends(get_db),
    scope: uuid.UUID | None = Depends(teacher_scope),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await prepare_group(db, access, scope=scope)


@router.get("/{schedule_id}", response_model=GroupRead)
async def inspect_group(
    schedule_id: uuid.UUID, response: Response,
    access: StudioAccess = Depends(studio_access), db: AsyncSession = Depends(get_db),
    scope: uuid.UUID | None = Depends(teacher_scope),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await prepare_group(db, access, schedule_id, scope=scope)


@router.put("/{schedule_id}/adaptations/{booking_id}", response_model=GroupRead)
async def adapt_group_member(
    schedule_id: uuid.UUID, booking_id: uuid.UUID, response: Response,
    access: StudioAccess = Depends(studio_access), db: AsyncSession = Depends(get_db),
    scope: uuid.UUID | None = Depends(teacher_scope),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await prepare_group(db, access, schedule_id, apply_to=booking_id, scope=scope)


@router.post("/{schedule_id}/draft", response_model=list[GroupBlock])
async def generate_group_plan(
    schedule_id: uuid.UUID, response: Response,
    atlas_fallback: bool = False,
    access: StudioAccess = Depends(studio_access), db: AsyncSession = Depends(get_db),
    scope: uuid.UUID | None = Depends(teacher_scope),
):
    response.headers["Cache-Control"] = "private, no-store"
    return await draft_group(db, access, schedule_id, scope=scope, atlas_fallback=atlas_fallback)
