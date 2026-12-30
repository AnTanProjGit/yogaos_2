from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, EmailStr, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.browser_sessions import start_browser_session
from app.core.config import get_settings
from app.core.db import get_db
from app.core.security import EXTERNAL_PASSWORD, token_pair
from app.dependencies import bearer
from app.models import User
from app.schemas import TokenPair

router = APIRouter()


class VerifiedIdentity(BaseModel):
    uid: str = Field(min_length=1, max_length=128)
    email: EmailStr
    name: str = Field(default="", max_length=200)


@lru_cache
def firebase_app(project_id: str):
    import firebase_admin

    try:
        return firebase_admin.get_app("yogaos")
    except ValueError:
        return firebase_admin.initialize_app(options={"projectId": project_id}, name="yogaos")


def verify_google_identity(token: str) -> VerifiedIdentity:
    project_id = get_settings().firebase_project_id
    if not project_id:
        raise HTTPException(503, "Google sign-in is unavailable")
    try:
        from firebase_admin import auth
        from google.auth.exceptions import DefaultCredentialsError
    except ImportError as exc:
        raise HTTPException(503, "Google sign-in is unavailable") from exc
    try:
        claims = auth.verify_id_token(token, app=firebase_app(project_id))
        if claims.get("email_verified") is not True or claims.get("firebase", {}).get("sign_in_provider") != "google.com":
            raise HTTPException(401, "Google email is not verified")
        return VerifiedIdentity(
            uid=claims["uid"], email=claims.get("email"), name=str(claims.get("name") or "")[:200],
        )
    except (auth.CertificateFetchError, DefaultCredentialsError) as exc:
        raise HTTPException(503, "Google sign-in is unavailable") from exc
    except (auth.InvalidIdTokenError, ValidationError, ValueError, KeyError) as exc:
        raise HTTPException(401, "Invalid token") from exc


@router.post("/auth/firebase", response_model=TokenPair)
async def firebase_login(
    request: Request,
    response: Response,
    remember_me: bool = False,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
):
    if credentials is None:
        raise HTTPException(401, "Authentication required")
    identity = await run_in_threadpool(verify_google_identity, credentials.credentials)
    user = await db.scalar(select(User).where(User.firebase_uid == identity.uid))
    if user is None:
        email = identity.email.lower()
        user = User(
            email=email, firebase_uid=identity.uid, password_hash=EXTERNAL_PASSWORD,
            full_name=identity.name.strip() or email.split("@")[0][:200],
        )
        db.add(user)
        try:
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            user = await db.scalar(select(User).where(User.firebase_uid == identity.uid))
            if user is None:
                raise HTTPException(409, "Email is already registered") from exc
    if not user.is_active:
        raise HTTPException(401, "User is inactive or missing")
    await start_browser_session(request, response, db, user, remember_me)
    return token_pair(user)
