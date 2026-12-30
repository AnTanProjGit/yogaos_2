from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.browser_sessions import (
    read_browser_session,
    start_browser_session,
)
from app.core.config import get_settings
from app.core.db import get_db
from app.core.security import create_token
from app.dependencies import current_user
from app.models import BrowserSession, User

router = APIRouter(prefix="/auth")


class BrowserSessionRead(BaseModel):
    access_token: str


def browser_view(session: BrowserSession, user: User) -> BrowserSessionRead:
    access = create_token(user, "access", timedelta(minutes=get_settings().access_token_expire_minutes), session.id)
    return BrowserSessionRead(access_token=access)


@router.post("/session/remember", response_model=BrowserSessionRead)
async def remember_current_session(
    request: Request, response: Response, user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    session = await start_browser_session(request, response, db, user, True)
    assert session is not None
    return browser_view(session, user)


@router.get("/session", response_model=BrowserSessionRead, responses={204: {"description": "No remembered session"}})
async def restore_browser_session(request: Request, db: AsyncSession = Depends(get_db)):
    current = await read_browser_session(db, request=request)
    if current is None:
        return Response(status_code=204)
    session, principal = current
    return browser_view(session, principal)
