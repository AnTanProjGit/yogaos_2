"""Load the original React demo into its own local development studio."""

import argparse
import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.core.demo import DEMO_NAME, DEMO_SLUG, DEMO_STUDIO_ID
from app.core.security import hash_password
from app.crm_models import CrmLead, PaymentSchedule, SubscriptionPlan
from app.knowledge import index_source
from app.models import (
    AiRequest,
    Booking,
    BookingPayment,
    ClassAssignment,
    ClassPlan,
    KnowledgeSource,
    Membership,
    Organization,
    Role,
    Schedule,
    Student,
    StudentHealth,
    StudentHealthAudit,
    User,
)
from app.schemas import AiAskResponse, AiCitation
from app.search import search_knowledge
from app.studio_schemas import StudioConfig
from app.studio_settings import store_settings

DEMO_PASSWORD = "yogaos123"
DATE_FIELDS = {
    "created_at", "updated_at", "consent_recorded_at", "starts_at", "ends_at", "requested_at",
    "confirmed_by_student_at", "due_date", "next_contact_date",
}


class DemoClock:
    def __init__(self):
        now = datetime.now(UTC).replace(microsecond=0)
        self.now = now
        self.anchor = now.astimezone(ZoneInfo("Europe/Moscow")).replace(hour=13, minute=0, second=0)

    def convert(self, row):
        values = {}
        for key, value in row.items():
            if value is not None and (key == "id" or key.endswith("_id") or key == "version" and isinstance(value, str)):
                value = uuid.UUID(value)
            if isinstance(value, int) and key in DATE_FIELDS:
                now_relative = key in {"requested_at", "confirmed_by_student_at"} or key in {"starts_at", "ends_at"} and abs(value) < 3600
                anchor = self.now if now_relative else self.anchor
                value = anchor + timedelta(seconds=value)
            values[key] = value
        return values


def exercise_snapshot(plan, catalog):
    return [catalog[id] for id in dict.fromkeys(block["exercise_id"] for block in plan["blocks"])]


async def populate_demo(db: AsyncSession) -> None:
    data = json.loads((Path(__file__).with_name("data") / "demo.json").read_text(encoding="utf-8"))
    clock = DemoClock()
    org_id = DEMO_STUDIO_ID
    config = StudioConfig(search_backend="keywords", teacher_health_access=True, rag_chunk_size=900, rag_chunk_overlap=120)
    catalog = {str(item.id): item.model_dump(mode="json") for item in config.exercises}
    store_settings(db, org_id, None, config)

    emails = {person["email"] for person in data["users"]}
    taken = set(await db.scalars(select(User.email).where(User.email.in_(emails))))
    users = {}
    for person in data["users"]:
        person = clock.convert(person)
        email = person["email"]
        if email in taken:
            email = f"yogaos-demo-{person['id'].hex[-2:]}@example.com"
            if await db.scalar(select(User.id).where(User.email == email)):
                raise SystemExit(f"Demo login already in use: {email}")
        user = User(email=email, full_name=person["full_name"], password_hash=hash_password(DEMO_PASSWORD))
        db.add(user)
        users[person["id"]] = user
    await db.flush()
    for entry in data["memberships"]:
        user = users[uuid.UUID(entry["user_id"])]
        db.add(Membership(organization_id=org_id, user_id=user.id, role=Role(entry["role"])))
    owner_id = users[uuid.UUID(data["memberships"][0]["user_id"])].id

    for entry in data["students"]:
        health = entry.pop("health", None)
        student = clock.convert(entry)
        if student["user_id"] is not None:
            account = users[student["user_id"]]
            student["user_id"], student["email"] = account.id, account.email
        db.add(Student(organization_id=org_id, **student))
        if health:
            db.add(StudentHealth(student_id=student["id"], **clock.convert(health)))
            db.add(StudentHealthAudit(
                student_id=student["id"], actor_id=owner_id, action="update", created_at=student["created_at"],
            ))
    for entry in data["plans"]:
        db.add(ClassPlan(organization_id=org_id, **clock.convert(entry)))
    for entry in data["subscriptions"]:
        item = clock.convert(entry)
        item["instructor_id"] = users[item["instructor_id"]].id
        db.add(SubscriptionPlan(organization_id=org_id, **item))
    await db.flush()

    for entry in data["schedules"]:
        item = clock.convert(entry)
        item["instructor_id"] = users[item["instructor_id"]].id
        db.add(Schedule(organization_id=org_id, **item, exercises=exercise_snapshot(item["plan"], catalog)))
    for entry in data["assignments"]:
        item = clock.convert(entry)
        plan = next(record for record in data["plans"] if uuid.UUID(record["id"]) == item["class_id"])
        snapshot = {key: plan[key] for key in ("title", "target_minutes", "objective", "is_template", "blocks")}
        db.add(ClassAssignment(**item, plan=snapshot, exercises=exercise_snapshot(snapshot, catalog)))
    await db.flush()

    for entry in data["bookings"]:
        payment = entry.pop("payment", None)
        entry["confirmed_by_student_at"] = entry.pop("confirmed_at")
        booking = clock.convert(entry)
        db.add(Booking(**booking))
        if payment:
            db.add(BookingPayment(booking_id=booking["id"], **clock.convert(payment)))
    for entry in data["payments"]:
        item = clock.convert(entry)
        if item.get("instructor_id"):
            item["instructor_id"] = users[item["instructor_id"]].id
        item["installments"] = [
            {**part, "due_date": (clock.anchor + timedelta(seconds=part["due_date"])).isoformat()}
            for part in item["installments"]
        ]
        db.add(PaymentSchedule(organization_id=org_id, **item))
    for entry in data["leads"]:
        item = clock.convert(entry)
        item["instructor_id"] = users[item["instructor_id"]].id
        db.add(CrmLead(organization_id=org_id, **item))
    for entry in data["sources"]:
        item = clock.convert(entry)
        item["content"] = item.pop("raw_content")
        source = KnowledgeSource(organization_id=org_id, created_by_id=owner_id, file=None, **item)
        db.add(source)
        await db.flush()
        await index_source(db, source, config=config)
    await db.flush()


async def seed_tutor_example(db: AsyncSession, user_id: uuid.UUID) -> None:
    request_id = uuid.uuid5(DEMO_STUDIO_ID, f"tutor-example:{user_id}")
    if await db.get(AiRequest, request_id):
        return
    matches = await search_knowledge(db, DEMO_STUDIO_ID, "структура 60 минут", 3, "keywords")
    if not matches:
        return
    response = AiAskResponse(
        answer="\n\n".join(f"[{match.title}] {match.content}" for match in matches),
        grounded=True,
        citations=[AiCitation(
            source_id=match.source_id, title=match.title, chunk_id=match.id,
            chunk_index=match.chunk_index, source_type=match.source_type, indexed_at=match.indexed_at,
        ) for match in matches],
    )
    db.add(AiRequest(
        id=request_id, organization_id=DEMO_STUDIO_ID, user_id=user_id,
        question="Как построить 60-минутное занятие?", result=response.model_dump(mode="json"),
    ))


async def seed(admin_email: str | None = None) -> str:
    settings = get_settings()
    if settings.environment != "development" or make_url(settings.database_url).host not in {"localhost", "127.0.0.1", "::1"}:
        raise SystemExit("Demo accounts require a local development database.")
    async with SessionLocal.begin() as db:
        studio_created = await db.scalar(
            insert(Organization).values(id=DEMO_STUDIO_ID, name=DEMO_NAME, slug=DEMO_SLUG)
            .on_conflict_do_nothing().returning(Organization.id)
        )
        studio = await db.get(Organization, DEMO_STUDIO_ID, with_for_update=True)
        if studio is None or studio.slug != DEMO_SLUG:
            raise SystemExit("The demo studio identifier is already in use.")
        if studio_created:
            await populate_demo(db)
        demo_owner_id = await db.scalar(
            select(Membership.user_id).join(User).where(
                Membership.organization_id == studio.id, Membership.role == Role.owner,
                User.email.in_(("anna@yogaos.ru", "yogaos-demo-01@example.com")),
            ).limit(1)
        )
        if demo_owner_id:
            await seed_tutor_example(db, demo_owner_id)
        if admin_email:
            admin = await db.scalar(select(User).where(User.email == admin_email.casefold(), User.is_active))
            if admin is None:
                raise SystemExit("The requested local admin account was not found.")
            membership = await db.scalar(select(Membership).where(
                Membership.organization_id == studio.id, Membership.user_id == admin.id,
            ))
            if membership is None:
                db.add(Membership(organization_id=studio.id, user_id=admin.id, role=Role.admin))
            elif membership.role not in {Role.admin, Role.owner}:
                raise SystemExit("This account already has another role in the demo studio.")
            if admin.id != demo_owner_id:
                await seed_tutor_example(db, admin.id)
    return (
        f"Демо-студия «{DEMO_NAME}» создана." if studio_created else f"Демо-студия «{DEMO_NAME}» уже существует."
    )


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--admin-email", help="Grant an existing local account access to this demo studio.")
    args = parser.parse_args()
    try:
        print(await seed(args.admin_email))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
