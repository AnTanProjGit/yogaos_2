import uuid
from datetime import UTC, datetime, timedelta
from ipaddress import ip_address

import jwt
from fastapi import HTTPException, Request, status
from pwdlib import PasswordHash

from app.core.config import get_settings
from app.models import User
from app.schemas import TokenPair

password_hash = PasswordHash.recommended()
EXTERNAL_PASSWORD = "!"


def hash_password(password: str) -> str:
    return password_hash.hash(password)


def verify_password(password: str, hashed_password: str) -> bool:
    if hashed_password == EXTERNAL_PASSWORD:
        return False
    return password_hash.verify(password, hashed_password)


def is_local_development(request: Request) -> bool:
    if (
        get_settings().environment != "development"
        or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
        or request.client is None
    ):
        return False
    try:
        return ip_address(request.client.host).is_loopback
    except ValueError:
        return request.client.host == "localhost"


def create_token(
    user: User, token_type: str, expires_delta: timedelta, browser_session_id: uuid.UUID | None = None,
) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user.id), "type": token_type, "iat": now, "exp": now + expires_delta,
        "ver": user.auth_version,
    }
    if browser_session_id is not None:
        payload["session"] = str(browser_session_id)
    return jwt.encode(payload, get_settings().jwt_secret_key, algorithm="HS256")


def token_pair(user: User) -> TokenPair:
    settings = get_settings()
    return TokenPair(
        access_token=create_token(user, "access", timedelta(minutes=settings.access_token_expire_minutes)),
        refresh_token=create_token(user, "refresh", timedelta(days=settings.refresh_token_expire_days)),
    )


def decode_token(token: str, expected_type: str = "access") -> tuple[uuid.UUID, int, uuid.UUID | None]:
    try:
        payload = jwt.decode(token, get_settings().jwt_secret_key, algorithms=["HS256"])
        version = payload.get("ver", 0)
        if payload.get("type") != expected_type or type(version) is not int:
            raise ValueError("Invalid token claims")
        session_id = payload.get("session")
        return uuid.UUID(payload["sub"]), version, uuid.UUID(session_id) if session_id else None
    except (jwt.PyJWTError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token") from exc
