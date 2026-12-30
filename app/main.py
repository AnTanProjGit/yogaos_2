import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.api.routes import router
from app.core.config import get_settings
from app.core.db import engine

if hasattr(asyncio, "WindowsSelectorEventLoopPolicy"):
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await engine.dispose()


settings = get_settings()
logger = logging.getLogger(__name__)
app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(router, prefix=settings.api_v1_prefix)


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, error: RequestValidationError):
    detail = [{key: value for key, value in item.items() if key != "input"} for item in error.errors()]
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(detail)})


@app.middleware("http")
async def prevent_api_caching(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith(f"{settings.api_v1_prefix}/"):
        response.headers.setdefault("Cache-Control", "private, no-store")
    return response


project_directory = Path(__file__).resolve().parent.parent
frontend_directory = project_directory / "frontend-static"
frontend_build = project_directory / "dist"
app.mount("/ui", StaticFiles(directory=str(frontend_directory), html=True), name="ui")
if (frontend_build / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=frontend_build / "assets"), name="react-assets")


@app.get("/", include_in_schema=False)
async def frontend_index():
    index = frontend_build / "index.html"
    if index.is_file():
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return RedirectResponse(url="/ui/")


class ServiceHealth(BaseModel):
    status: Literal["ok", "unavailable"]
    service: str = "yogaos-api"


@app.get("/health", response_model=ServiceHealth, responses={503: {"model": ServiceHealth}})
async def health(response: Response):
    try:
        async with asyncio.timeout(3), engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except (OSError, SQLAlchemyError, TimeoutError):
        logger.warning("PostgreSQL health check failed", exc_info=True)
        response.status_code = 503
        return ServiceHealth(status="unavailable")
    return ServiceHealth(status="ok")
