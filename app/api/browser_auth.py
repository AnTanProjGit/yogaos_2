from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.browser_sessions import (
    read_browser_session,
    require_same_origin,
    start_browser_session,
)
from app.core.config import get_settings
from app.core.db import get_db
from app.core.demo import DEMO_LOGIN_EMAILS, DEMO_STUDIO_ID
from app.core.security import create_token, is_local_development
from app.dependencies import ADMIN_ROLES, current_user
from app.models import BrowserSession, Membership, Role, User

router = APIRouter(prefix="/auth")
DemoRole = Literal["admin", "owner", "teacher", "student"]


class BrowserSessionRead(BaseModel):
    access_token: str
    demo_roles: list[DemoRole]
    demo_role: DemoRole | None


class DemoRoleInput(BaseModel):
    role: DemoRole


async def demo_accounts(db: AsyncSession, request: Request, principal: User) -> dict[DemoRole, User]:
    configured = get_settings().development_access_admin_email
    if not configured or principal.email.casefold() != configured.casefold() or not is_local_development(request):
        return {}
    if not await db.scalar(select(Membership.id).where(
        Membership.user_id == principal.id, Membership.organization_id == DEMO_STUDIO_ID,
        Membership.role.in_(ADMIN_ROLES),
    )):
        return {}
    outside = aliased(Membership)
    rows = (await db.execute(
        select(Membership.role, User)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.organization_id == DEMO_STUDIO_ID, User.is_active,
            Membership.role.in_([Role.owner, Role.teacher, Role.student]),
            ~exists(select(outside.id).where(outside.user_id == User.id, outside.organization_id != DEMO_STUDIO_ID)),
        )
        .order_by(Membership.created_at, Membership.id)
    )).all()
    accounts: dict[DemoRole, User] = {"admin": principal}
    for role, user in rows:
        if user.email.casefold() in DEMO_LOGIN_EMAILS[role.value]:
            accounts.setdefault(role.value, user)
    return accounts


def browser_view(
    session: BrowserSession, user: User, roles: list[DemoRole], role: DemoRole | None,
) -> BrowserSessionRead:
    access = create_token(user, "access", timedelta(minutes=get_settings().access_token_expire_minutes), session.id)
    return BrowserSessionRead(access_token=access, demo_roles=roles, demo_role=role)


@router.post("/session/remember", response_model=BrowserSessionRead)
async def remember_current_session(
    request: Request, response: Response, user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    session = await start_browser_session(request, response, db, user, True)
    accounts = await demo_accounts(db, request, user)
    return browser_view(session, user, list(accounts), "admin" if accounts else None)


@router.get("/session", response_model=BrowserSessionRead, responses={204: {"description": "No remembered session"}})
async def restore_browser_session(request: Request, db: AsyncSession = Depends(get_db)):
    current = await read_browser_session(db, request=request)
    if current is None:
        return Response(status_code=204)
    session, principal = current
    accounts = await demo_accounts(db, request, principal)
    return browser_view(session, principal, list(accounts), "admin" if accounts else None)


@router.put("/demo-role", response_model=BrowserSessionRead)
async def select_demo_role(payload: DemoRoleInput, request: Request, db: AsyncSession = Depends(get_db)):
    require_same_origin(request)
    current = await read_browser_session(db, request=request)
    if current is None:
        raise HTTPException(401, "Session has been revoked")
    session, principal = current
    accounts = await demo_accounts(db, request, principal)
    user = accounts.get(payload.role)
    if user is None:
        raise HTTPException(403, "Demo role is unavailable")
    return browser_view(session, user, list(accounts), payload.role)
