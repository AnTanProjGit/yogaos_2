import secrets
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.uploads import LimitedUploadRoute
from app.core.config import get_settings
from app.core.db import get_db
from app.dependencies import StudioAccess, organization_access
from app.max_channel import code_for_account, enqueue_update
from app.models import MaxAccount, MaxLinkCode
from app.studio_settings import lock_studio

router = APIRouter(prefix="/max")


class MaxWebhookRoute(LimitedUploadRoute):
    max_body_bytes = 256 * 1024
    excess_detail = "MAX event is too large"


webhooks = APIRouter(route_class=MaxWebhookRoute)


class MaxStatus(BaseModel):
    enabled: bool
    linked: bool
    bot_url: str | None


class MaxCode(BaseModel):
    code: str
    expires_at: datetime


@router.get("/account", response_model=MaxStatus)
async def max_status(
    response: Response, access: StudioAccess = Depends(organization_access), db: AsyncSession = Depends(get_db),
):
    account = await db.scalar(select(MaxAccount.max_user_id).where(
        MaxAccount.organization_id == access[0].id, MaxAccount.user_id == access[1].user_id,
    ))
    settings = get_settings()
    response.headers["Cache-Control"] = "private, no-store"
    return MaxStatus(
        enabled=bool(settings.max_bot_token and settings.max_bot_token.get_secret_value()),
        linked=account is not None,
        bot_url=f"https://max.ru/{settings.max_bot_handle}" if settings.max_bot_handle else None,
    )


@router.post("/account/code", response_model=MaxCode)
async def new_code(
    response: Response, access: StudioAccess = Depends(organization_access), db: AsyncSession = Depends(get_db),
):
    token = get_settings().max_bot_token
    if token is None or not token.get_secret_value():
        raise HTTPException(503, "MAX bot is not configured")
    code, expires = await code_for_account(db, access)
    response.headers["Cache-Control"] = "private, no-store"
    return MaxCode(code=code, expires_at=expires)


@router.delete("/account", status_code=204)
async def unlink(
    access: StudioAccess = Depends(organization_access), db: AsyncSession = Depends(get_db),
):
    organization, member = access
    await lock_studio(db, organization.id)
    await db.execute(delete(MaxAccount).where(MaxAccount.organization_id == organization.id, MaxAccount.user_id == member.user_id))
    await db.execute(delete(MaxLinkCode).where(MaxLinkCode.organization_id == organization.id, MaxLinkCode.user_id == member.user_id))
    await db.commit()
    return Response(status_code=204)


@webhooks.post("/webhook", status_code=204)
async def webhook(
    payload: dict,
    secret: Annotated[str | None, Header(alias="X-Max-Bot-Api-Secret")] = None,
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    if settings.max_bot_token is None or settings.max_webhook_secret is None:
        raise HTTPException(404, "MAX bot is not configured")
    expected = settings.max_webhook_secret.get_secret_value().encode()
    if not expected or secret is None or not secrets.compare_digest(expected, secret.encode()):
        raise HTTPException(403, "Invalid MAX webhook secret")
    await enqueue_update(db, payload)
    await db.commit()
    return Response(status_code=204)


router.include_router(webhooks)
