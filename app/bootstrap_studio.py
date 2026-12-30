"""Prepare the working studio, preserving records and granting full access to its administrator."""

import argparse
import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta
from getpass import getpass
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.db import SessionLocal, engine
from app.core.security import EXTERNAL_PASSWORD, hash_password, verify_password
from app.crm_models import CrmLead, PaymentSchedule, SubscriptionPlan
from app.knowledge import index_source
from app.models import (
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
from app.studio_schemas import StudioConfig
from app.studio_settings import store_settings

DEFAULT_ADMIN_EMAIL = "alt-p@bk.ru"
DEFAULT_STUDIO_NAME = "Тихий сад"
DEFAULT_STUDIO_SLUG = "tihiy-sad"
DEFAULT_STUDIO_ID = uuid.UUID("00000000-0000-4000-8000-000000000011")
LEGACY_STUDIO_SLUG = "tihiy-sad-demo"
LEGACY_SHARED_PASSWORD = "yogaos123"
DATE_FIELDS = {
    "created_at", "updated_at", "consent_recorded_at", "starts_at", "ends_at", "requested_at",
    "confirmed_by_student_at", "due_date", "next_contact_date",
}


class SeedClock:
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


def load_initial_records():
    return json.loads((Path(__file__).with_name("data") / "demo.json").read_text(encoding="utf-8"))


async def populate_studio(db: AsyncSession, org_id: uuid.UUID, data: dict) -> None:
    clock = SeedClock()
    config = StudioConfig(search_backend="keywords", teacher_health_access=True, rag_chunk_size=900, rag_chunk_overlap=120)
    catalog = {str(item.id): item.model_dump(mode="json") for item in config.exercises}
    store_settings(db, org_id, None, config)

    people = {person["id"]: person["full_name"] for person in data["users"]}
    users = {}
    for entry in data["memberships"]:
        role = Role(entry["role"])
        if role == Role.student:
            continue
        fixture_id = uuid.UUID(entry["user_id"])
        user = User(
            email=f"staff-{fixture_id.hex}@example.com", full_name=people[entry["user_id"]],
            password_hash=EXTERNAL_PASSWORD,
        )
        users[fixture_id] = user
        db.add(Membership(organization_id=org_id, user=user, role=role))
    await db.flush()
    owner_id = users[uuid.UUID(data["memberships"][0]["user_id"])].id

    for entry in data["students"]:
        health = entry.pop("health", None)
        student = clock.convert(entry)
        student["user_id"] = None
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


async def retire_fixture_logins(db: AsyncSession, org_id: uuid.UUID, data: dict) -> int:
    fixture_emails = {person["email"].casefold() for person in data["users"]}
    fixture_emails.update(f"yogaos-demo-{person['id'][-2:]}@example.com" for person in data["users"])
    outside = aliased(Membership)
    rows = (await db.execute(
        select(Membership, User, exists().where(
            outside.user_id == User.id, outside.organization_id != org_id,
        )).join(User).where(
            Membership.organization_id == org_id, func.lower(User.email).in_(fixture_emails),
        ).with_for_update(of=User)
    )).all()
    changed = 0
    for membership, user, has_other_studios in rows:
        if not verify_password(LEGACY_SHARED_PASSWORD, user.password_hash):
            continue
        if has_other_studios:
            raise SystemExit("A fixture account is shared with another studio. Change its password before retrying.")
        user.email = f"staff-{user.id.hex}@example.com"
        user.password_hash = EXTERNAL_PASSWORD
        user.firebase_uid = None
        user.auth_version += 1
        if membership.role == Role.student:
            student = await db.scalar(select(Student).where(
                Student.organization_id == org_id, Student.user_id == user.id,
            ))
            if student is not None:
                student.user_id = None
            await db.delete(membership)
        changed += 1
    return changed


def read_password() -> str:
    password = getpass("Password for the studio administrator: ")
    if not 8 <= len(password) <= 128 or password == LEGACY_SHARED_PASSWORD:
        raise SystemExit("Use a private password of 8 to 128 characters.")
    if password != getpass("Repeat the password: "):
        raise SystemExit("Passwords do not match.")
    return password


async def prepare_studio(
    admin_email: str, studio_slug: str, *, initialize: bool = False, reset_password: bool = False,
) -> str:
    admin_email = admin_email.casefold()
    data = load_initial_records()
    async with SessionLocal.begin() as db:
        studio = await db.scalar(select(Organization).where(Organization.slug == studio_slug).with_for_update())
        if studio is None and studio_slug == DEFAULT_STUDIO_SLUG:
            studio = await db.scalar(select(Organization).where(
                Organization.id == DEFAULT_STUDIO_ID, Organization.slug == LEGACY_STUDIO_SLUG,
            ).with_for_update())
            if studio is not None:
                studio.slug = DEFAULT_STUDIO_SLUG
                if studio.name == "Тихий сад · Демо":
                    studio.name = DEFAULT_STUDIO_NAME
        if studio is None:
            if not initialize or studio_slug != DEFAULT_STUDIO_SLUG:
                raise SystemExit("Studio not found. Restore its database or use --initialize for a new studio.")
            created = await db.scalar(
                insert(Organization).values(id=DEFAULT_STUDIO_ID, name=DEFAULT_STUDIO_NAME, slug=DEFAULT_STUDIO_SLUG)
                .on_conflict_do_nothing().returning(Organization.id)
            )
            if created is None:
                raise SystemExit("Studio already exists. Retry without --initialize after checking its slug.")
            studio = await db.get(Organization, created)
            await populate_studio(db, studio.id, data)
        retired = await retire_fixture_logins(db, studio.id, data) if studio.id == DEFAULT_STUDIO_ID else 0
        admin = await db.scalar(select(User).where(func.lower(User.email) == admin_email).with_for_update())
        if admin is None:
            admin = User(email=admin_email, full_name="Администратор", password_hash=hash_password(read_password()))
            db.add(admin)
            await db.flush()
        elif not admin.is_active:
            raise SystemExit("The administrator account is inactive.")
        elif reset_password or admin.password_hash == EXTERNAL_PASSWORD or verify_password(LEGACY_SHARED_PASSWORD, admin.password_hash):
            admin.password_hash = hash_password(read_password())
            admin.auth_version += 1

        member = await db.scalar(select(Membership).where(
            Membership.organization_id == studio.id, Membership.user_id == admin.id,
        ))
        if member is None:
            db.add(Membership(organization_id=studio.id, user_id=admin.id, role=Role.admin, full_access=True))
        elif member.role != Role.owner:
            if member.role == Role.student:
                student = await db.scalar(select(Student).where(
                    Student.organization_id == studio.id, Student.user_id == admin.id,
                ))
                if student is not None:
                    student.user_id = None
            member.role = Role.admin
            member.full_access = True
        return f"{studio.name} (/?studio={studio.slug}): {admin.email}; retired fixture logins: {retired}."


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--admin-email", default=DEFAULT_ADMIN_EMAIL, help="Account to administer the studio.")
    parser.add_argument("--studio", default=DEFAULT_STUDIO_SLUG, help="Existing studio slug.")
    parser.add_argument("--initialize", action="store_true", help="Load the starter records into a new studio.")
    parser.add_argument("--reset-password", action="store_true", help="Prompt for a new password for an existing account.")
    args = parser.parse_args()
    try:
        email = TypeAdapter(EmailStr).validate_python(args.admin_email).casefold()
    except ValidationError:
        parser.error("Enter a valid administrator email address.")
    try:
        print(await prepare_studio(email, args.studio, initialize=args.initialize, reset_password=args.reset_password))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
