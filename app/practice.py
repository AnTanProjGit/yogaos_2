import uuid

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import ADMIN_ROLES
from app.models import Membership, Student, StudentHealth, StudentHealthAudit
from app.studio_schemas import (
    ExerciseSettings,
    HealthExerciseResult,
    StudentHealthDetails,
    StudioConfig,
)

INTENSITY = {"low": 0, "moderate": 1, "high": 2}


def require_health_access(membership: Membership, config: StudioConfig) -> None:
    if membership.role not in ADMIN_ROLES and not config.teacher_health_access:
        raise HTTPException(403, "Health access is restricted")


def audit_health(db: AsyncSession, student_id: uuid.UUID, actor_id: uuid.UUID, action: str) -> None:
    db.add(StudentHealthAudit(student_id=student_id, actor_id=actor_id, action=action))


def exercise_conflicts(exercise: ExerciseSettings, profile: StudentHealthDetails) -> list[str]:
    reasons = []
    if INTENSITY[exercise.intensity] > INTENSITY[profile.max_intensity]:
        reasons.append("Интенсивность выше указанного ограничения.")
    if conflicts := set(exercise.tags).intersection(profile.blocked_tags):
        reasons.append("Ограничения по меткам: " + ", ".join(sorted(conflicts)))
    return reasons


def check_practice(
    student: Student, profile: StudentHealth | None,
    catalog: dict[uuid.UUID, ExerciseSettings], exercise_ids: list[uuid.UUID],
) -> list[HealthExerciseResult]:
    details = StudentHealthDetails.model_validate(profile.details) if profile else None
    stop_reasons = []
    if not student.is_active:
        stop_reasons.append("Карточка ученика в архиве.")
    if details is None:
        stop_reasons.append("Согласие и ограничения ученика ещё не зафиксированы.")
    elif details.review_level in {"pending", "hold"}:
        stop_reasons.append(
            "План требует проверки специалистом." if details.review_level == "pending"
            else "В карточке указана приостановка практики.",
        )

    results = []
    for exercise_id in dict.fromkeys(exercise_ids):
        exercise = catalog.get(exercise_id)
        reasons = list(stop_reasons)
        alternatives = []
        if exercise is None:
            reasons.append("Упражнение удалено из атласа. Замените блок.")
        elif not reasons and details is not None:
            reasons = exercise_conflicts(exercise, details)
            if reasons:
                alternatives = [
                    candidate for candidate in catalog.values()
                    if candidate.id != exercise_id and candidate.group == exercise.group
                    and candidate.kind == exercise.kind and not exercise_conflicts(candidate, details)
                ][:5]
        results.append(HealthExerciseResult(
            id=exercise_id, status="blocked" if reasons else "no_conflict",
            reasons=reasons, alternatives=alternatives,
        ))
    return results
