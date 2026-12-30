import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.chat import StaffTurn, StudentTurn, staff_reply, student_reply
from app.dependencies import StudioAccess
from app.generation import available_models
from app.group_work import GroupRead, draft_group, prepare_group
from app.learner import (
    PortalBooking,
    confirm_participation,
    report_payment,
    student_portal_data,
)
from app.max_channel import claim_max_code, max_access
from app.models import MaxAccount, Role

LEVELS = {"low": "низкая", "moderate": "средняя", "high": "высокая"}


@dataclass
class BotReply:
    text: str
    buttons: list[tuple[str, str]] = field(default_factory=list)


def local_date(value: datetime, zone: str) -> str:
    return value.astimezone(ZoneInfo(zone)).strftime("%d.%m %H:%M")


def booking_line(booking: PortalBooking) -> str:
    status = "лист ожидания" if booking.status == "waitlisted" else (
        "участие подтверждено" if booking.confirmed_at else "забронировано"
    )
    return f"{local_date(booking.starts_at, booking.timezone)} · {booking.title} · {booking.room} · {status}"


def group_message(group: GroupRead) -> BotReply:
    lines = [f"{group.title} · {local_date(group.starts_at, group.timezone)} · {group.room}",
             f"В группе: {len(group.members)}", "План группы"]
    lines.extend(f"{index}. {block.title} · {block.minutes} мин" for index, block in enumerate(group.blocks, 1))
    lines.append("Проверка участников")
    buttons = []
    for member in group.members:
        lines.append(member.code + (" · нужна адаптация" if member.needs_review else " · конфликтов не найдено"))
        lines.extend(warning.split("Ограничения по меткам:", 1)[0].strip() + " Есть ограничение по меткам."
                     if "Ограничения по меткам:" in warning else warning
                     for warning in member.warnings[:2])
        if member.proposed:
            lines.append("Вариант: " + "; ".join(
                f"{item.title} ({LEVELS[item.intensity]}, {item.minutes} мин)" for item in member.proposed[:5]
            ))
            if not member.applied and len(buttons) < 5:
                buttons.append((f"Применить для {member.code}", f"/adapt {group.schedule_id} {member.booking_id}"))
            if member.applied:
                lines.append("Адаптация сохранена.")
        if sum(len(line) for line in lines) > 3600:
            lines.append("Полный список доступен в кабинете.")
            break
    return BotReply("\n".join(lines), buttons)


def menu(student: bool) -> BotReply:
    if student:
        return BotReply(
            "Задайте вопрос о занятиях и философии йоги. /week — записи на неделю, /confirm — участие, "
            "/pay 750 — сообщить об оплате ближайшего подтверждённого занятия.",
            [("Мои занятия", "/week"), ("Подтвердить ближайшее", "/confirm")],
        )
    return BotReply(
        "Напишите вопрос для рабочего AI-чата. /group — ближайшая группа, /draft — черновик плана, "
        "/models — модели, /chat модель агент вопрос — выбрать модель и агента для ответа. "
        "Агенты: general, methodist, editor.",
        [("Ближайшая группа", "/group"), ("Черновик плана", "/draft")],
    )


async def student_message(db: AsyncSession, access: StudioAccess, text: str) -> BotReply:
    command, _, value = text.partition(" ")
    if command in {"/week", "/confirm", "/pay"}:
        portal = await student_portal_data(db, access)
        next_booking = next((item for item in portal.bookings if item.status == "confirmed"), None)
        if command == "/week":
            buttons = [("Подтвердить участие", f"/confirm {next_booking.id}")] if next_booking else []
            lines = [booking_line(item) for item in portal.bookings[:12]]
            if next_booking and next_booking.payment:
                payment = next_booking.payment
                label = "подтверждена" if payment.status == "paid" else "ожидает сверки"
                lines.append(f"Оплата ближайшего занятия: {payment.amount_minor / 100:.2f} ₽ · {label}.")
            return BotReply("\n".join(["Следующие 7 дней", *(lines or ["Записей пока нет."])]), buttons)
        if not next_booking:
            return BotReply("На ближайшую неделю нет подтверждённой записи.")
        if command == "/confirm":
            choice = next((item for item in portal.bookings if str(item.id) == value), None) if value else next_booking
            if choice is None:
                return BotReply("Запись изменилась. Откройте /week.")
            choice.confirmed_at = await confirm_participation(db, access, choice.id)
            return BotReply(booking_line(choice))
        value = value.strip().replace(",", ".")
        if not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", value):
            return BotReply("Укажите фактически уплаченную сумму в рублях: /pay 750.")
        amount = int(Decimal(value) * 100)
        if not 1 <= amount <= 100_000_000:
            return BotReply("Сумма должна быть от 0,01 до 1 000 000 ₽.")
        await report_payment(db, access, next_booking.id, amount)
        return BotReply("Оплата отмечена и ожидает сверки администратором.")
    if text.startswith("/") or len(text.strip()) < 2:
        return menu(True)
    reply = await student_reply(db, access, StudentTurn(question=text))
    return BotReply("\n\n".join([reply.answer, *(f"«{quote.title}»\n{quote.text}" for quote in reply.quotes)]))


async def staff_message(db: AsyncSession, access: StudioAccess, text: str) -> BotReply:
    command, _, value = text.partition(" ")
    if command == "/group":
        try:
            schedule_id = uuid.UUID(value) if value else None
        except ValueError:
            return BotReply("Откройте ближайшую группу командой /group.")
        return group_message(await prepare_group(db, access, schedule_id))
    if command == "/adapt":
        try:
            schedule_id, booking_id = (uuid.UUID(item) for item in value.split())
        except ValueError:
            return BotReply("Используйте кнопку из рабочего списка группы.")
        result = await prepare_group(db, access, schedule_id, apply_to=booking_id)
        return BotReply("Адаптация сохранена.\n\n" + group_message(result).text)
    if command == "/draft":
        draft = await draft_group(db, access)
        return BotReply("Черновик группы. Проверьте и сохраните план в веб-кабинете.\n" + "\n".join(
            f"{index}. {block.title} · {block.minutes} мин"
            for index, block in enumerate(draft, 1)
        ))
    if command == "/models":
        ready, models = await available_models()
        return BotReply("Модели Ollama\n" + "\n".join(models) if ready and models else "Ollama сейчас недоступна.")
    if command == "/chat":
        parts = value.split(maxsplit=2)
        if len(parts) != 3 or parts[1] not in {"general", "methodist", "editor"} or len(parts[2]) < 2:
            return BotReply("Формат: /chat модель general Ваш вопрос")
        turn = StaffTurn(question=parts[2], model=parts[0], agent=parts[1])
    elif text.startswith("/") or len(text.strip()) < 2:
        return menu(False)
    else:
        turn = StaffTurn(question=text)
    reply = await staff_reply(db, access, turn)
    return BotReply(f"{reply.model}\n{reply.answer}")


async def handle_max_event(db: AsyncSession, event: dict) -> BotReply | None:
    user_id = event["user_id"]
    text = event["text"]
    if text == "/unlink":
        await db.execute(delete(MaxAccount).where(MaxAccount.max_user_id == user_id))
        await db.commit()
        return None if event.get("stopped") else BotReply("Связь с YogaOS отключена.")
    if text == "/link":
        if not event.get("digest"):
            return BotReply("Получите одноразовый код в веб-кабинете YogaOS и отправьте /link КОД.")
        await claim_max_code(db, user_id, event["digest"])
        access = await max_access(db, user_id)
        if access:
            return menu(access[1].role == Role.student)
    access = await max_access(db, user_id)
    if access is None:
        return BotReply("Получите код в веб-кабинете YogaOS и отправьте /link КОД в этот личный чат.")
    if text in {"/start", "/help"}:
        return menu(access[1].role == Role.student)
    if access[1].role == Role.student:
        return await student_message(db, access, text)
    return await staff_message(db, access, text)
