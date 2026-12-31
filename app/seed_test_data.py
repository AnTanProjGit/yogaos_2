"""Create a repeatable CRM test cohort in an existing studio."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.bootstrap_studio import exercise_snapshot, load_initial_records
from app.class_schemas import ClassPlanInput
from app.core.db import SessionLocal, engine
from app.core.security import EXTERNAL_PASSWORD
from app.crm_models import CrmLead
from app.models import Booking, ClassPlan, Membership, Organization, Role, Schedule, Student, User
from app.studio_settings import studio_config

STUDIO_SLUG = "tihiy-sad"
MARKER = "seed-test-"


async def seed() -> None:
    async with SessionLocal.begin() as db:
        studio = await db.scalar(select(Organization).where(Organization.slug == STUDIO_SLUG).with_for_update())
        if studio is None:
            raise SystemExit(f"Studio '{STUDIO_SLUG}' not found")

        trainers: list[User] = []
        for index in (1, 2):
            email = f"{MARKER}trainer-{index}@yogaos.local"
            trainer = await db.scalar(select(User).where(User.email == email))
            if trainer is None:
                trainer = User(email=email, full_name=f"Тренер тестовый {index}", password_hash=EXTERNAL_PASSWORD)
                db.add(trainer)
                await db.flush()
            membership = await db.scalar(select(Membership).where(
                Membership.user_id == trainer.id, Membership.organization_id == studio.id,
            ))
            if membership is None:
                db.add(Membership(user_id=trainer.id, organization_id=studio.id, role=Role.teacher))
            trainers.append(trainer)

        students: list[Student] = []
        for index in range(1, 19):
            email = f"{MARKER}student-{index:02d}@example.com"
            student = await db.scalar(select(Student).where(
                Student.organization_id == studio.id, Student.email == email,
            ))
            if student is None:
                student = Student(
                    organization_id=studio.id,
                    full_name=f"Тестовый ученик {index:02d}",
                    email=email,
                    phone=f"+7999000{index:04d}",
                    notes="Тестовая CRM-карточка",
                )
                db.add(student)
                await db.flush()
            students.append(student)

        config = await studio_config(db, studio.id)
        catalog = {str(item.id): item.model_dump(mode="json") for item in config.exercises}
        plans = []
        for fixture in load_initial_records()["plans"]:
            plan_id = uuid.uuid5(studio.id, f"seed-test-plan:{fixture['id']}")
            plan = await db.get(ClassPlan, plan_id)
            if plan is None:
                values = ClassPlanInput.model_validate(fixture).model_dump(mode="json")
                plan = ClassPlan(id=plan_id, organization_id=studio.id, version=1, **values)
                db.add(plan)
            plans.append(plan)
        await db.flush()
        group_plans = [plan for plan in plans if not plan.is_template]

        now = datetime.now(UTC).replace(second=0, microsecond=0)
        for trainer_index, trainer in enumerate(trainers):
            group_students = students[trainer_index * 9:(trainer_index + 1) * 9]
            for group_index in range(1, 4):
                plan = group_plans[(trainer_index + group_index - 1) % len(group_plans)]
                schedule_id = uuid.uuid5(studio.id, f"seed-test-group:{trainer_index}:{group_index}")
                schedule = await db.get(Schedule, schedule_id)
                if schedule is None:
                    start = now + timedelta(days=group_index + trainer_index * 3, hours=group_index)
                    room = f"???????? ??? {trainer_index + 1}"
                    snapshot = ClassPlanInput.model_validate(plan).model_dump(mode="json")
                    schedule = Schedule(
                        id=schedule_id, organization_id=studio.id, class_id=plan.id,
                        class_version=plan.version, plan=snapshot,
                        exercises=exercise_snapshot(snapshot, catalog),
                        instructor_id=trainer.id, instructor_name=trainer.full_name,
                        room=room, room_key=room.casefold(), timezone=config.timezone,
                        starts_at=start, ends_at=start + timedelta(minutes=plan.target_minutes),
                        capacity=12, waitlist_enabled=True,
                    )
                    db.add(schedule)
                    await db.flush()

                members = group_students[(group_index - 1) * 3:group_index * 3]
                for student in members:
                    exists = await db.scalar(select(Booking.id).where(
                        Booking.schedule_id == schedule.id, Booking.student_id == student.id,
                    ))
                    if exists is None:
                        db.add(Booking(
                            schedule_id=schedule.id, student_id=student.id, status="confirmed",
                            attendance=None, requested_at=now,
                            confirmed_by_student_at=None,
                        ))
                    lead = await db.scalar(select(CrmLead).where(
                        CrmLead.organization_id == studio.id, CrmLead.student_id == student.id,
                        CrmLead.instructor_id == trainer.id,
                    ))
                    if lead is None:
                        db.add(CrmLead(
                            organization_id=studio.id, instructor_id=trainer.id, student_id=student.id,
                            full_name=student.full_name, contact=student.email, stage="active",
                            notes="Тестовый лид для CRM", next_contact_date=now + timedelta(days=7),
                        ))

    print("Seeded 2 trainers, 3 plans, 6 lessons, 18 students, bookings and CRM leads.")


async def main() -> None:
    try:
        await seed()
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
