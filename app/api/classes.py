import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.class_drafts import atlas_class_draft, draft_candidates, generate_class_draft
from app.class_schemas import (
    ClassAssignmentBlocked,
    ClassAssignmentPage,
    ClassAssignmentRead,
    ClassAssignmentSummary,
    ClassBlock,
    ClassBlockCheck,
    ClassCheckInput,
    ClassDraftInput,
    ClassDraftRead,
    ClassPlanInput,
    ClassPlanPage,
    ClassPlanRead,
    ClassPlanSummary,
    ClassPlanUpdate,
)
from app.core.db import get_db
from app.dependencies import StudioAccess, studio_access
from app.models import ClassAssignment, ClassPlan, StudentHealth
from app.practice import audit_health, check_practice, require_health_access
from app.students import find_student
from app.studio_schemas import ExerciseSettings
from app.studio_settings import lock_studio, studio_config

router = APIRouter()


async def find_class(
    db: AsyncSession, organization_id: uuid.UUID, class_id: uuid.UUID, *,
    lock: bool = False, shared: bool = False,
) -> ClassPlan:
    query = select(ClassPlan).where(ClassPlan.id == class_id, ClassPlan.organization_id == organization_id)
    plan = await db.scalar(query.with_for_update(read=shared) if lock else query)
    if plan is None:
        raise HTTPException(404, "Class plan not found")
    return plan


async def propose_class(
    db: AsyncSession, organization_id: uuid.UUID, payload: ClassDraftInput, *, atlas_fallback: bool = False,
) -> ClassDraftRead:
    config = await studio_config(db, organization_id)
    if config.llm_provider == "none" and not atlas_fallback:
        raise HTTPException(422, "Enable Ollama in studio settings")
    candidates = draft_candidates(payload, config.exercises)
    if not candidates:
        raise HTTPException(422, "No atlas exercises for this level")
    if config.llm_provider == "none":
        return ClassDraftRead(blocks=atlas_class_draft(payload, candidates))
    state, blocks = await generate_class_draft(db, organization_id, payload, candidates)
    # Charge actual usage even when a model's result fails draft validation.
    await db.commit()
    if state == "limit":
        raise HTTPException(429, "Studio generation limit reached")
    if state == "disabled":
        raise HTTPException(422, "Enable Ollama in studio settings")
    if state == "invalid":
        raise HTTPException(502, "Model returned an invalid class draft")
    if state != "generated":
        raise HTTPException(503, "Ollama generation is unavailable")
    return ClassDraftRead(blocks=blocks)


@router.post("/classes/generate-draft", response_model=ClassDraftRead)
async def propose_new_class(
    payload: ClassDraftInput,
    atlas_fallback: bool = False,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    return await propose_class(db, access[0].id, payload, atlas_fallback=atlas_fallback)


@router.post("/classes/{class_id}/generate-draft", response_model=ClassDraftRead)
async def propose_existing_class(
    class_id: uuid.UUID,
    payload: ClassDraftInput,
    atlas_fallback: bool = False,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    await find_class(db, access[0].id, class_id)
    return await propose_class(db, access[0].id, payload, atlas_fallback=atlas_fallback)


def export_text(
    plan: ClassPlanInput, catalog: dict[uuid.UUID, ExerciseSettings], version: int, filename: str,
) -> PlainTextResponse:
    lines = [
        plan.title,
        f"{'Шаблон' if plan.is_template else 'План занятия'} · версия {version}",
        f"Длительность: {sum(block.minutes for block in plan.blocks)} из {plan.target_minutes} мин",
    ]
    if plan.objective.strip():
        lines.extend(("", "Цель", plan.objective.strip()))
    lines.extend(("", "Последовательность"))
    elapsed = 0
    for number, block in enumerate(plan.blocks, start=1):
        exercise = catalog.get(block.exercise_id)
        title = " ".join(exercise.title.split()) if exercise else "Упражнение удалено из атласа"
        lines.append(f"{number}. {elapsed:02d}–{elapsed + block.minutes:02d} мин · {title} ({block.minutes} мин)")
        if block.note.strip():
            lines.append(block.note.strip())
        elapsed += block.minutes
    if not plan.blocks:
        lines.append("Блоков пока нет.")
    return PlainTextResponse("\n".join(lines) + "\n", headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-store",
    })


@router.get("/classes/{class_id}/export", response_class=PlainTextResponse)
async def export_class(
    class_id: uuid.UUID,
    version: int = Query(ge=1),
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    await lock_studio(db, organization_id, shared=True)
    plan = await find_class(db, organization_id, class_id, lock=True, shared=True)
    if plan.version != version:
        raise HTTPException(409, "Class plan changed")
    config = await studio_config(db, organization_id)
    return export_text(
        ClassPlanInput.model_validate(plan), {item.id: item for item in config.exercises},
        version, f"class-{class_id}-v{version}.txt",
    )


@router.get("/classes", response_model=ClassPlanPage)
async def list_classes(
    is_template: bool | None = None,
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    query = select(
        ClassPlan.id, ClassPlan.title, ClassPlan.objective, ClassPlan.target_minutes,
        func.jsonb_array_length(ClassPlan.blocks).label("block_count"),
        ClassPlan.is_template, ClassPlan.version, ClassPlan.updated_at,
    ).where(ClassPlan.organization_id == access[0].id)
    if is_template is not None:
        query = query.where(ClassPlan.is_template == is_template)
    items = (await db.execute(
        query.order_by(ClassPlan.updated_at.desc(), ClassPlan.id.desc()).offset(offset).limit(limit + 1),
    )).mappings().all()
    return ClassPlanPage(
        items=[ClassPlanSummary.model_validate(item) for item in items[:limit]],
        has_more=len(items) > limit,
    )


async def validate_catalog(db: AsyncSession, organization_id: uuid.UUID, blocks: list[ClassBlock]) -> None:
    config = await studio_config(db, organization_id)
    if not {block.exercise_id for block in blocks} <= {item.id for item in config.exercises}:
        raise HTTPException(422, "Exercise is unavailable in this studio")


@router.post("/classes", response_model=ClassPlanRead, status_code=201)
async def create_class(
    payload: ClassPlanInput,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    await lock_studio(db, organization_id, shared=True)
    await validate_catalog(db, organization_id, payload.blocks)
    plan = ClassPlan(organization_id=organization_id, version=1, **payload.model_dump(mode="json"))
    db.add(plan)
    await db.commit()
    return plan


@router.get("/classes/{class_id}", response_model=ClassPlanRead)
async def read_class(
    class_id: uuid.UUID,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    return await find_class(db, access[0].id, class_id)


@router.put("/classes/{class_id}", response_model=ClassPlanRead)
async def update_class(
    class_id: uuid.UUID,
    payload: ClassPlanUpdate,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    organization_id = access[0].id
    await lock_studio(db, organization_id, shared=True)
    plan = await find_class(db, organization_id, class_id, lock=True)
    if plan.version != payload.version:
        raise HTTPException(409, "Class plan changed")
    await validate_catalog(db, organization_id, payload.blocks)
    for field, value in payload.model_dump(mode="json", exclude={"version"}).items():
        setattr(plan, field, value)
    plan.version += 1
    plan.updated_at = datetime.now(UTC)
    await db.commit()
    return plan


async def assess_class(
    db: AsyncSession, access: StudioAccess, class_id: uuid.UUID, payload: ClassCheckInput,
) -> tuple[ClassPlan, dict[uuid.UUID, ExerciseSettings], list[ClassBlockCheck]]:
    organization, membership = access
    # Keep the catalog, plan, and consent stable through the assignment transaction.
    await lock_studio(db, organization.id, shared=True)
    config = await studio_config(db, organization.id)
    require_health_access(membership, config)
    plan = await find_class(db, organization.id, class_id, lock=True, shared=True)
    if plan.version != payload.version:
        raise HTTPException(409, "Class plan changed")
    if not plan.blocks:
        raise HTTPException(422, "Class plan is empty")
    student = await find_student(db, organization.id, payload.student_id, lock=True)
    profile = await db.get(StudentHealth, student.id)
    catalog = {item.id: item for item in config.exercises}
    blocks = [ClassBlock.model_validate(block) for block in plan.blocks]
    checks = {
        check.id: check
        for check in check_practice(student, profile, catalog, [block.exercise_id for block in blocks])
    }
    audit_health(db, student.id, membership.user_id, "class_check")
    return plan, catalog, [
        ClassBlockCheck(
            block_id=block.id, exercise_id=block.exercise_id,
            **checks[block.exercise_id].model_dump(exclude={"id"}),
        )
        for block in blocks
    ]


@router.post("/classes/{class_id}/safety-check", response_model=list[ClassBlockCheck])
async def check_class(
    class_id: uuid.UUID,
    payload: ClassCheckInput,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    _, _, checks = await assess_class(db, access, class_id, payload)
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return checks


@router.post(
    "/classes/{class_id}/assignments", response_model=ClassAssignmentRead, status_code=201,
    responses={200: {"model": ClassAssignmentRead}, 409: {"model": ClassAssignmentBlocked}},
)
async def assign_class(
    class_id: uuid.UUID,
    payload: ClassCheckInput,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    plan, catalog, checks = await assess_class(db, access, class_id, payload)
    if plan.is_template:
        raise HTTPException(422, "Copy the template into a class plan first")
    if any(check.status == "blocked" for check in checks):
        await db.commit()
        return JSONResponse(
            ClassAssignmentBlocked(checks=checks).model_dump(mode="json"),
            status_code=409, headers={"Cache-Control": "private, no-store"},
        )

    assignment = await db.scalar(select(ClassAssignment).where(
        ClassAssignment.class_id == class_id,
        ClassAssignment.student_id == payload.student_id,
        ClassAssignment.class_version == plan.version,
    ))
    snapshot = ClassPlanInput.model_validate(plan)
    exercise_ids = dict.fromkeys(block.exercise_id for block in snapshot.blocks)
    exercises = [catalog[item].model_dump(mode="json") for item in exercise_ids]
    if assignment is None:
        assignment = ClassAssignment(
            class_id=class_id, student_id=payload.student_id, class_version=plan.version, title=plan.title,
            plan=snapshot.model_dump(mode="json"), exercises=exercises,
        )
        db.add(assignment)
        audit_health(db, payload.student_id, access[1].user_id, "assign_class")
    else:
        if [ExerciseSettings.model_validate(item).model_dump(mode="json") for item in assignment.exercises] != exercises:
            await db.commit()
            raise HTTPException(409, "Class catalog changed since assignment")
        response.status_code = 200
    await db.commit()
    response.headers["Cache-Control"] = "private, no-store"
    return assignment


@router.get("/students/{student_id}/class-assignments", response_model=ClassAssignmentPage)
async def list_assignments(
    student_id: uuid.UUID,
    response: Response,
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    await find_student(db, access[0].id, student_id)
    records = (await db.execute(
        select(
            ClassAssignment.id, ClassAssignment.class_id, ClassAssignment.class_version,
            ClassAssignment.title, ClassAssignment.created_at,
        ).where(ClassAssignment.student_id == student_id)
        .order_by(ClassAssignment.created_at.desc(), ClassAssignment.id.desc())
        .offset(offset).limit(limit + 1),
    )).mappings().all()
    response.headers["Cache-Control"] = "private, no-store"
    return ClassAssignmentPage(
        items=[ClassAssignmentSummary.model_validate(record) for record in records[:limit]],
        has_more=len(records) > limit,
    )


async def find_assignment(
    db: AsyncSession, organization_id: uuid.UUID, student_id: uuid.UUID, assignment_id: uuid.UUID,
) -> ClassAssignment:
    await find_student(db, organization_id, student_id)
    assignment = await db.scalar(select(ClassAssignment).where(
        ClassAssignment.id == assignment_id, ClassAssignment.student_id == student_id,
    ))
    if assignment is None:
        raise HTTPException(404, "Class assignment not found")
    return assignment


@router.get("/students/{student_id}/class-assignments/{assignment_id}", response_model=ClassAssignmentRead)
async def read_assignment(
    student_id: uuid.UUID,
    assignment_id: uuid.UUID,
    response: Response,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    assignment = await find_assignment(db, access[0].id, student_id, assignment_id)
    response.headers["Cache-Control"] = "private, no-store"
    return assignment


@router.get("/students/{student_id}/class-assignments/{assignment_id}/export", response_class=PlainTextResponse)
async def export_assignment(
    student_id: uuid.UUID,
    assignment_id: uuid.UUID,
    access: StudioAccess = Depends(studio_access),
    db: AsyncSession = Depends(get_db),
):
    assignment = await find_assignment(db, access[0].id, student_id, assignment_id)
    catalog = [ExerciseSettings.model_validate(item) for item in assignment.exercises]
    return export_text(
        ClassPlanInput.model_validate(assignment.plan), {item.id: item for item in catalog},
        assignment.class_version, f"assignment-{assignment.id}.txt",
    )
