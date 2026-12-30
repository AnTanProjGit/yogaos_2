import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.chat import NO_YOGA_ANSWER, StudentQuote, StudentReply, StudentTurn
from app.api.crm import subscriptions
from app.core.db import get_db
from app.crm_models import SubscriptionPlan
from app.crm_schemas import SubscriptionRead
from app.dependencies import StudioAccess, admin_access, student_access
from app.learner import AvailableSchedule, StudentReminder, available_schedules
from app.models import KnowledgeSource, Schedule, Student
from app.search import search_knowledge
from app.students import linked_student
from app.studio_schemas import MaxBotConfig
from app.studio_settings import load_settings, lock_studio, store_settings, studio_config

router = APIRouter()


class LibraryItem(BaseModel):
    id: uuid.UUID
    title: str
    source_type: str
    excerpt: str
    content: str
    created_at: datetime


class StudentLibrary(BaseModel):
    sources: list[LibraryItem]
    topics: list[str]


class MaxConfigRead(BaseModel):
    config: MaxBotConfig
    version: int


class MaxPreview(BaseModel):
    schedules: list[AvailableSchedule]
    subscriptions: list[SubscriptionRead]
    topics: list[str]
    reminders: list[StudentReminder]
    approved_sources_count: int
    student_count: int


class MaxAdminRead(BaseModel):
    config: MaxBotConfig
    preview: MaxPreview


def published_sources(org_id):
    return (
        KnowledgeSource.organization_id == org_id,
        KnowledgeSource.student_visible,
        KnowledgeSource.status == "indexed",
    )


@router.get("/student/library", response_model=StudentLibrary)
async def student_library(
    q: str = Query(default="", max_length=160), access: StudioAccess = Depends(student_access),
    db: AsyncSession = Depends(get_db),
):
    org = access[0]
    await lock_studio(db, org.id, shared=True)
    await linked_student(db, access)
    query = select(
        KnowledgeSource.id, KnowledgeSource.title, KnowledgeSource.source_type,
        KnowledgeSource.content, KnowledgeSource.context, KnowledgeSource.created_at,
    ).where(*published_sources(org.id))
    words = [word for word in q.split() if len(word) >= 2]
    if words:
        query = query.where(or_(*(
            column.icontains(word, autoescape=True)
            for word in words for column in (KnowledgeSource.title, KnowledgeSource.context, KnowledgeSource.content)
        )))
    rows = (await db.execute(query.order_by(KnowledgeSource.created_at.desc(), KnowledgeSource.id))).all()
    title = Schedule.plan["title"].astext
    topics = (await db.scalars(
        select(title).where(
            Schedule.organization_id == org.id, Schedule.cancelled_at.is_(None),
        ).group_by(title).order_by(func.max(Schedule.starts_at).desc()).limit(8)
    )).all()
    sources = []
    for id, title, source_type, raw, context, created_at in rows:
        content = "\n\n".join(filter(None, (context, raw)))
        sources.append(LibraryItem(
            id=id, title=title, source_type=source_type, excerpt=content[:260], content=content, created_at=created_at,
        ))
    return StudentLibrary(sources=sources, topics=topics)


def max_defaults(name: str) -> MaxBotConfig:
    return MaxBotConfig(bot_name=f"MAX-бот · {name}"[:80])


@router.get("/student/max-bot-config", response_model=MaxBotConfig)
async def student_max_config(
    access: StudioAccess = Depends(student_access), db: AsyncSession = Depends(get_db),
):
    await linked_student(db, access)
    config = await studio_config(db, access[0].id)
    return config.max_bot or max_defaults(access[0].name)


@router.get("/studio/max-bot-settings", response_model=MaxAdminRead)
async def max_settings(access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db)):
    org = access[0]
    config = await studio_config(db, org.id)
    schedules = await available_schedules(db, org.id, limit=8)
    plans = await subscriptions(db, org.id, SubscriptionPlan.is_active, student=True)
    reminders = []
    if schedules:
        schedule = schedules[0]
        reminders.append(StudentReminder(
            id="preview-rem-visit", kind="visit", urgency="high",
            title=f"Подтвердите посещение: {schedule.title}", subtitle=f"{schedule.room} · {schedule.instructor_name}",
            due_at=schedule.starts_at, schedule_id=schedule.id,
        ))
    if plans:
        reminders.append(StudentReminder(
            id="preview-rem-pay", kind="payment", urgency="medium", title=f"Платёж по абонементу: {plans[0].title}",
            subtitle="Пример напоминания об оплате", due_at=datetime.now(UTC) + timedelta(days=2),
            amount_minor=plans[0].price_minor,
        ))
    approved = await db.scalar(select(func.count()).select_from(KnowledgeSource).where(*published_sources(org.id)))
    students = await db.scalar(select(func.count()).select_from(Student).where(
        Student.organization_id == org.id, Student.is_active,
    ))
    return MaxAdminRead(
        config=config.max_bot or max_defaults(org.name),
        preview=MaxPreview(
            schedules=schedules, subscriptions=plans, topics=list(dict.fromkeys(row.title for row in schedules))[:6],
            reminders=reminders, approved_sources_count=approved, student_count=students,
        ),
    )


@router.put("/studio/max-bot-settings", response_model=MaxConfigRead)
async def save_max_settings(
    payload: MaxBotConfig, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org = access[0]
    await lock_studio(db, org.id)
    record, config = await load_settings(db, org.id)
    current = config.max_bot or max_defaults(org.name)
    config.max_bot = current.model_copy(update=payload.model_dump(exclude_unset=True))
    record = store_settings(db, org.id, record, config)
    await db.commit()
    return MaxConfigRead(config=config.max_bot, version=record.version)


@router.post("/studio/max-bot-preview-chat", response_model=StudentReply)
async def preview_chat(
    payload: StudentTurn, access: StudioAccess = Depends(admin_access), db: AsyncSession = Depends(get_db),
):
    org = access[0]
    await lock_studio(db, org.id, shared=True)
    config = await studio_config(db, org.id)
    matches = await search_knowledge(db, org.id, payload.search_query, 3, config.search_backend, student_only=True)
    return StudentReply(
        answer="В одобренных материалах студии нашлись эти фрагменты." if matches else NO_YOGA_ANSWER,
        quotes=[StudentQuote(source_id=row.source_id, chunk_id=row.id, title=row.title, text=row.content[:600])
                for row in matches],
    )
