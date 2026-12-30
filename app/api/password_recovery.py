import logging
import secrets
import smtplib
import ssl
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from urllib.parse import urlencode

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, SecretStr
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.browser_sessions import digest_secret, require_same_origin
from app.core.config import get_settings
from app.core.db import get_db
from app.core.security import hash_password, is_local_development
from app.models import PasswordResetRequest, User

router = APIRouter(prefix="/auth/password")
logger = logging.getLogger(__name__)
RESET_TTL = timedelta(hours=1)
MAIL_COOLDOWN = timedelta(minutes=2)


class ForgotPassword(BaseModel):
    email: EmailStr


class ResetPassword(BaseModel):
    token: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")
    password: SecretStr = Field(min_length=8, max_length=128)


class RecoveryLink(BaseModel):
    url: str
    expires_at: datetime


def recovery_origin(request: Request) -> str:
    settings = get_settings()
    if settings.public_app_url:
        url = settings.public_app_url
        local_url = is_local_development(request) and url.host in {"localhost", "127.0.0.1", "::1"}
        if not (url.username or url.password or url.query or url.fragment) and (url.scheme == "https" or local_url):
            return str(url).rstrip("/")
    elif is_local_development(request):
        return str(request.base_url).rstrip("/")
    raise HTTPException(503, "Password recovery is not configured")


async def issue_recovery_link(
    db: AsyncSession, user: User, origin: str, now: datetime,
) -> RecoveryLink:
    token = secrets.token_urlsafe(32)
    record = await db.get(PasswordResetRequest, user.id)
    if record is None:
        record = PasswordResetRequest(user_id=user.id)
        db.add(record)
    record.token_digest = digest_secret(token)
    record.auth_version = user.auth_version
    record.created_at = now
    record.expires_at = now + RESET_TTL
    url = f"{origin}/#reset-password?{urlencode({'token': token})}"
    return RecoveryLink(url=url, expires_at=record.expires_at)


def send_recovery_email(email: str, url: str) -> None:
    settings = get_settings()
    message = EmailMessage()
    message["Subject"] = "Восстановление пароля YogaOS"
    message["From"] = settings.smtp_sender
    message["To"] = email
    message.set_content(
        f"Чтобы задать новый пароль YogaOS, откройте ссылку в течение часа:\n{url}\n\n"
        "Если вы не запрашивали смену пароля, просто закройте письмо."
    )
    context = ssl.create_default_context()
    try:
        if settings.smtp_implicit_tls:
            connection = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=context, timeout=10)
        else:
            connection = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)
        with connection:
            if not settings.smtp_implicit_tls:
                connection.starttls(context=context)
            if settings.smtp_username and settings.smtp_password:
                connection.login(settings.smtp_username, settings.smtp_password.get_secret_value())
            connection.send_message(message)
    except (OSError, smtplib.SMTPException):
        logger.warning("YogaOS could not deliver a password recovery email.")


@router.post("/forgot", status_code=204)
async def forgot_password(
    payload: ForgotPassword, request: Request, background: BackgroundTasks, db: AsyncSession = Depends(get_db),
):
    require_same_origin(request)
    settings = get_settings()
    has_credentials = bool(settings.smtp_password and settings.smtp_password.get_secret_value())
    if not settings.smtp_host or not settings.smtp_sender or bool(settings.smtp_username) != has_credentials:
        raise HTTPException(503, "Password recovery is not configured")
    origin = recovery_origin(request)
    user = await db.scalar(
        select(User).where(func.lower(User.email) == payload.email.casefold(), User.is_active).with_for_update()
    )
    if user is not None:
        now = datetime.now(UTC)
        previous = await db.get(PasswordResetRequest, user.id)
        if previous is None or previous.auth_version != user.auth_version or previous.created_at + MAIL_COOLDOWN <= now:
            link = await issue_recovery_link(db, user, origin, now)
            await db.commit()
            background.add_task(send_recovery_email, user.email, link.url)
    return Response(status_code=204)


@router.post("/reset", status_code=204)
async def complete_password_reset(
    payload: ResetPassword, request: Request, db: AsyncSession = Depends(get_db),
):
    require_same_origin(request)
    digest = digest_secret(payload.token)
    user_id = await db.scalar(select(PasswordResetRequest.user_id).where(PasswordResetRequest.token_digest == digest))
    if user_id is None:
        raise HTTPException(400, "Password recovery link is unavailable")
    user = await db.get(User, user_id, with_for_update=True)
    record = await db.get(PasswordResetRequest, user_id, populate_existing=True)
    if (
        user is None or not user.is_active or record is None or record.token_digest != digest
        or record.expires_at <= datetime.now(UTC) or record.auth_version != user.auth_version
    ):
        raise HTTPException(400, "Password recovery link is unavailable")
    user.password_hash = await run_in_threadpool(hash_password, payload.password.get_secret_value())
    user.auth_version += 1
    await db.delete(record)
    await db.commit()
    return Response(status_code=204)
