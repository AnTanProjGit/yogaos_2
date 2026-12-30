import argparse
import asyncio
import logging
import ssl
from datetime import UTC, datetime, timedelta

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.max_bot import BotReply, handle_max_event, local_date
from app.max_channel import UPDATE_TYPES, enqueue_update
from app.models import (
    Booking,
    MaxAccount,
    MaxInbox,
    MaxReminder,
    MaxState,
    Membership,
    Role,
    Schedule,
    Student,
    User,
)

logger = logging.getLogger(__name__)
API_URL = "https://platform-api2.max.ru"
# Only one worker per database sends messages or advances its MAX update cursor.
WORKER_LOCK = 781_012_618
PUBLIC_ERRORS = {
    "MAX link code is unavailable": "Код истёк или уже использован. Получите новый в веб-кабинете.",
    "MAX account is linked to another user": "Этот MAX уже связан с другим аккаунтом YogaOS.",
    "Active student profile is required": "Нужна активная карточка ученика в студии.",
    "No upcoming group": "На ближайшую неделю нет вашей группы.",
    "Health access is restricted": "Доступ к ограничениям группы отключён администратором.",
    "Roster access is restricted": "У вас нет доступа к составу этой группы.",
    "No checked adaptation for this booking": "Подходящая замена не найдена. Проверьте план в кабинете.",
    "Booking is not confirmed": "Эта запись не подтверждена.",
    "Schedule is closed for booking changes": "Занятие уже началось или отменено.",
    "Payment is already verified": "Администратор уже подтвердил оплату.",
    "Studio generation limit reached": "Достигнут лимит генерации студии.",
    "Enable Ollama in studio settings": "Администратор ещё не включил Ollama.",
}


async def send_reply(
    client: httpx.AsyncClient, max_user_id: int, reply: BotReply, callback_id: str | None = None,
) -> None:
    text = reply.text[:3900]
    if len(reply.text) > len(text):
        text = text[:3850] + "\nПолная информация в кабинете."
    body = {"text": text}
    if reply.buttons:
        body["attachments"] = [{
            "type": "inline_keyboard",
            "payload": {"buttons": [[{"type": "callback", "text": label, "payload": payload}]
                                    for label, payload in reply.buttons]},
        }]
    if callback_id:
        response = await client.post("/answers", params={"callback_id": callback_id}, json={"message": body})
    else:
        response = await client.post("/messages", params={"user_id": max_user_id}, json=body)
    response.raise_for_status()


async def poll_updates(client: httpx.AsyncClient, bot_id: int) -> None:
    async with SessionLocal() as db:
        state = await db.get(MaxState, bot_id)
        params = {"types": ",".join(UPDATE_TYPES), "timeout": 5, "limit": 50}
        if state and state.marker is not None:
            params["marker"] = state.marker
        response = await client.get("/updates", params=params)
        response.raise_for_status()
        payload = response.json()
        for update in payload["updates"]:
            await enqueue_update(db, update)
        marker = payload.get("marker")
        if state:
            state.marker = marker
        else:
            db.add(MaxState(bot_id=bot_id, marker=marker))
        await db.commit()


async def process_inbox(client: httpx.AsyncClient) -> None:
    for _ in range(10):
        async with SessionLocal() as db:
            item = await db.scalar(select(MaxInbox).where(
                MaxInbox.finished_at.is_(None), MaxInbox.available_at <= datetime.now(UTC),
            ).order_by(MaxInbox.available_at, MaxInbox.key).limit(1))
            if item is None:
                break
            event = item.event
            attempts = item.attempts + 1
            try:
                try:
                    reply = await handle_max_event(db, event)
                except HTTPException as error:
                    await db.rollback()
                    await db.refresh(item)
                    reply = BotReply(PUBLIC_ERRORS.get(str(error.detail), "Действие сейчас недоступно. Проверьте кабинет YogaOS."))
                except ValidationError:
                    await db.rollback()
                    await db.refresh(item)
                    reply = BotReply("Проверьте команду и её параметры.")
                if reply is not None:
                    await db.commit()
                    await send_reply(client, event["user_id"], reply, event.get("callback_id"))
            except httpx.HTTPError as error:
                logger.warning("MAX sending failed: %s", type(error).__name__)
                permanent = isinstance(error, httpx.HTTPStatusError) and error.response.status_code in {400, 401, 403, 404}
                if not permanent and attempts < 3:
                    item.attempts = attempts
                    item.available_at = datetime.now(UTC) + timedelta(seconds=30 * attempts)
                    await db.commit()
                    continue
            item.attempts = attempts
            item.event = None
            item.finished_at = datetime.now(UTC)
            await db.commit()


async def send_reminders(client: httpx.AsyncClient) -> None:
    now = datetime.now(UTC)
    hours = case((Schedule.starts_at <= now + timedelta(hours=24), 24), else_=168)
    async with SessionLocal() as db:
        records = (await db.execute(
            select(Booking.id, Schedule.starts_at, Schedule.timezone, Schedule.room, Schedule.plan["title"].astext,
                   MaxAccount.max_user_id, Booking.confirmed_by_student_at, hours)
            .join(Schedule, Schedule.id == Booking.schedule_id)
            .join(Student, Student.id == Booking.student_id)
            .join(MaxAccount, (MaxAccount.user_id == Student.user_id) &
                  (MaxAccount.organization_id == Schedule.organization_id))
            .join(Membership, (Membership.user_id == MaxAccount.user_id) &
                  (Membership.organization_id == MaxAccount.organization_id))
            .join(User, User.id == MaxAccount.user_id)
            .where(
                Booking.status == "confirmed", Student.is_active, Student.anonymized_at.is_(None),
                User.is_active, Membership.role == Role.student, Schedule.cancelled_at.is_(None),
                Schedule.starts_at > now, Schedule.starts_at <= now + timedelta(days=7),
                ~select(MaxReminder.booking_id).where(
                    MaxReminder.booking_id == Booking.id, MaxReminder.hours == hours,
                ).exists(),
            ).order_by(Schedule.starts_at, Booking.id).limit(30),
        )).all()
    for booking_id, starts, zone, room, title, recipient, confirmed, window in records:
        label = "в ближайшие 24 часа" if window == 24 else "на этой неделе"
        reply = BotReply(f"Занятие {label}: {title}\n{local_date(starts, zone)} · {room}", [
            ("Подтвердить участие", f"/confirm {booking_id}"),
        ] if not confirmed else [])
        try:
            await send_reply(client, recipient, reply)
        except httpx.HTTPError as error:
            logger.warning("MAX reminder failed: %s", type(error).__name__)
            continue
        async with SessionLocal() as db:
            await db.execute(insert(MaxReminder).values(booking_id=booking_id, hours=window).on_conflict_do_nothing())
            await db.commit()


async def cleanup() -> None:
    async with SessionLocal() as db:
        await db.execute(delete(MaxInbox).where(MaxInbox.finished_at < datetime.now(UTC) - timedelta(days=2)))
        await db.commit()


async def run_worker(poll: bool) -> None:
    settings = get_settings()
    token = settings.max_bot_token.get_secret_value() if settings.max_bot_token else ""
    if not token:
        raise SystemExit("Set MAX_BOT_TOKEN in .env to run the MAX worker.")
    tls = ssl.create_default_context()
    if settings.max_ca_file:
        tls.load_verify_locations(cafile=settings.max_ca_file)
    async with engine.connect() as lock:
        if not await lock.scalar(select(func.pg_try_advisory_lock(WORKER_LOCK))):
            raise SystemExit("A MAX worker is already running for this database.")
        await lock.commit()
        try:
            async with httpx.AsyncClient(
                base_url=API_URL, headers={"Authorization": token},
                timeout=httpx.Timeout(25, connect=5), verify=tls, trust_env=False,
            ) as client:
                identity = await client.get("/me")
                identity.raise_for_status()
                bot_id = identity.json()["user_id"]
                reminder_check = datetime.min.replace(tzinfo=UTC)
                while True:
                    try:
                        if poll:
                            await poll_updates(client, bot_id)
                        await process_inbox(client)
                        now = datetime.now(UTC)
                        if now - reminder_check >= timedelta(minutes=1):
                            await send_reminders(client)
                            await cleanup()
                            reminder_check = now
                    except (httpx.HTTPError, KeyError, ValueError):
                        logger.warning("MAX worker could not complete its current cycle")
                    await asyncio.sleep(2 if poll else 5)
        finally:
            await lock.scalar(select(func.pg_advisory_unlock(WORKER_LOCK)))


def main() -> None:
    parser = argparse.ArgumentParser(description="Process YogaOS MAX bot events and send reminders.")
    parser.add_argument("--poll", action="store_true", help="Read updates by long polling for local development.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        asyncio.run(run_worker(args.poll))
    except httpx.HTTPError as error:
        raise SystemExit(f"Cannot connect to MAX API ({type(error).__name__}).") from None
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
