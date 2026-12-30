import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import BrowserSession, User

COOKIE_NAME = "yogaos_session"


def digest_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def cookie_path() -> str:
    return f"{get_settings().api_v1_prefix}/auth"


def require_same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin and origin != str(request.base_url).rstrip("/"):
        raise HTTPException(403, "Invalid request origin")


async def clear_browser_session(request: Request, response: Response, db: AsyncSession) -> None:
    cookie = request.cookies.get(COOKIE_NAME)
    if cookie:
        await db.execute(delete(BrowserSession).where(BrowserSession.cookie_digest == digest_secret(cookie)))
    response.delete_cookie(COOKIE_NAME, path=cookie_path(), httponly=True, samesite="lax")


async def start_browser_session(
    request: Request, response: Response, db: AsyncSession, user: User, remember: bool,
) -> BrowserSession | None:
    require_same_origin(request)
    await clear_browser_session(request, response, db)
    session = None
    if remember:
        settings = get_settings()
        lifetime = timedelta(days=settings.refresh_token_expire_days)
        now = datetime.now(UTC)
        cookie = secrets.token_urlsafe(32)
        await db.execute(delete(BrowserSession).where(
            BrowserSession.user_id == user.id,
            (BrowserSession.expires_at <= now) | (BrowserSession.auth_version != user.auth_version),
        ))
        session = BrowserSession(
            user_id=user.id, cookie_digest=digest_secret(cookie), auth_version=user.auth_version, expires_at=now + lifetime,
        )
        db.add(session)
        response.set_cookie(
            COOKIE_NAME, cookie, max_age=int(lifetime.total_seconds()), path=cookie_path(),
            httponly=True, secure=request.url.scheme == "https" or settings.environment not in {"development", "test"},
            samesite="lax",
        )
    await db.commit()
    return session


async def read_browser_session(
    db: AsyncSession, *, request: Request | None = None, session_id: uuid.UUID | None = None,
) -> tuple[BrowserSession, User] | None:
    cookie = request.cookies.get(COOKIE_NAME) if request is not None else None
    if session_id is not None:
        match = BrowserSession.id == session_id
    elif cookie:
        match = BrowserSession.cookie_digest == digest_secret(cookie)
    else:
        return None
    return (await db.execute(
        select(BrowserSession, User).join(User, User.id == BrowserSession.user_id).where(
            match, BrowserSession.expires_at > datetime.now(UTC),
            User.is_active, User.auth_version == BrowserSession.auth_version,
        ),
    )).one_or_none()
