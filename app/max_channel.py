import re
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.portals import invite_digest
from app.dependencies import StudioAccess
from app.models import MaxAccount, MaxInbox, MaxLinkCode, Membership, Organization, Role, User
from app.students import linked_student
from app.studio_settings import lock_studio

CODE = re.compile(r"[A-Za-z0-9_-]{43}\Z")
UPDATE_TYPES = ("message_created", "bot_started", "bot_stopped", "message_callback")


async def code_for_account(db: AsyncSession, access: StudioAccess) -> tuple[str, datetime]:
    organization, member = access
    await lock_studio(db, organization.id)
    if member.role == Role.student:
        await linked_student(db, access)
    now = datetime.now(UTC)
    await db.execute(delete(MaxLinkCode).where(
        MaxLinkCode.organization_id == organization.id, MaxLinkCode.user_id == member.user_id,
    ))
    code = secrets.token_urlsafe(32)
    expires = now + timedelta(minutes=10)
    db.add(MaxLinkCode(
        digest=invite_digest(code), organization_id=organization.id, user_id=member.user_id, expires_at=expires,
    ))
    await db.commit()
    return code, expires


async def max_access(db: AsyncSession, max_user_id: int) -> StudioAccess | None:
    member = (await db.execute(
        select(Organization, Membership)
        .join(MaxAccount, MaxAccount.organization_id == Organization.id)
        .join(Membership, (Membership.user_id == MaxAccount.user_id) &
              (Membership.organization_id == MaxAccount.organization_id))
        .join(User, User.id == MaxAccount.user_id)
        .where(MaxAccount.max_user_id == max_user_id, User.is_active),
    )).one_or_none()
    return (member[0], member[1]) if member else None


async def claim_max_code(db: AsyncSession, max_user_id: int, digest: str) -> None:
    invite = await db.get(MaxLinkCode, digest)
    if invite is None:
        raise HTTPException(404, "MAX link code is unavailable")
    organization_id, user_id = invite.organization_id, invite.user_id
    await lock_studio(db, organization_id)
    invite = await db.get(MaxLinkCode, digest, populate_existing=True)
    if invite is None or invite.expires_at <= datetime.now(UTC):
        raise HTTPException(404, "MAX link code is unavailable")
    user = await db.scalar(select(User).where(User.id == user_id, User.is_active).with_for_update())
    organization = await db.get(Organization, organization_id)
    member = await db.scalar(select(Membership).where(
        Membership.organization_id == organization_id, Membership.user_id == user_id,
    ))
    if user is None or member is None or organization is None:
        raise HTTPException(404, "MAX link code is unavailable")
    if member.role == Role.student:
        await linked_student(db, (organization, member))
    account = await db.get(MaxAccount, max_user_id)
    if account is not None and account.user_id != user_id:
        raise HTTPException(409, "MAX account is linked to another user")
    await db.execute(delete(MaxAccount).where(MaxAccount.user_id == user_id, MaxAccount.max_user_id != max_user_id))
    if account is None:
        db.add(MaxAccount(max_user_id=max_user_id, organization_id=organization_id, user_id=user_id))
    else:
        account.organization_id = organization_id
    await db.execute(delete(MaxLinkCode).where(MaxLinkCode.user_id == user_id))
    await db.commit()


def parse_update(update: dict) -> tuple[str, dict] | None:
    def obj(value):
        return value if isinstance(value, dict) else {}

    kind = update.get("update_type")
    if kind not in UPDATE_TYPES:
        return None
    if kind in {"bot_started", "bot_stopped"}:
        sender = obj(update.get("user"))
        key = f"{kind}:{sender.get('user_id')}:{update.get('timestamp')}"
        text = "/unlink" if kind == "bot_stopped" else "/start"
        payload = update.get("payload")
        if kind == "bot_started" and isinstance(payload, str) and CODE.fullmatch(payload):
            text = "/link " + payload
        callback_id = None
    else:
        message = obj(update.get("message"))
        recipient = obj(message.get("recipient"))
        if recipient.get("chat_type") != "dialog":
            return None
        if kind == "message_created":
            sender = obj(message.get("sender"))
            body = obj(message.get("body"))
            if not isinstance(body.get("mid"), str) or not body["mid"]:
                return None
            key = "message:" + body["mid"]
            text = body.get("text")
            callback_id = None
        else:
            callback = obj(update.get("callback"))
            sender = obj(callback.get("user"))
            callback_id = callback.get("callback_id")
            if not isinstance(callback_id, str) or not callback_id:
                return None
            key = "callback:" + callback_id
            text = callback.get("payload")
    user_id = sender.get("user_id")
    if (type(user_id) is not int or not 1 <= user_id <= 2**63 - 1
            or sender.get("is_bot") or not isinstance(text, str) or len(key) > 180):
        return None
    text = text.strip()[:2000]
    if not text:
        return None
    event = {"user_id": user_id, "text": text, "callback_id": callback_id, "stopped": kind == "bot_stopped"}
    if text.startswith("/link"):
        command = text.split()
        event["text"] = "/link"
        if len(command) == 2 and CODE.fullmatch(command[1]):
            event["digest"] = invite_digest(command[1])
    return key, event


async def enqueue_update(db: AsyncSession, update: dict) -> None:
    event = parse_update(update)
    if event:
        key, body = event
        await db.execute(insert(MaxInbox).values(key=key, event=body).on_conflict_do_nothing())
