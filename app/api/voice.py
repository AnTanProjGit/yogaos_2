from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app.api.uploads import LimitedUploadRoute
from app.core.config import get_settings
from app.dependencies import studio_access
from app.voice import MAX_RECORDING_BYTES, VoiceInputError, VoiceUnavailableError, transcribe


class VoiceUploadRoute(LimitedUploadRoute):
    max_body_bytes = MAX_RECORDING_BYTES + 16 * 1024
    excess_detail = "Voice recording is too large"


class Transcript(BaseModel):
    text: str


router = APIRouter(route_class=VoiceUploadRoute)


@router.post("/ai/transcribe", response_model=Transcript, dependencies=[Depends(studio_access)])
async def transcribe_voice(audio: UploadFile = File()):
    data = await audio.read(MAX_RECORDING_BYTES + 1)
    if len(data) > MAX_RECORDING_BYTES:
        raise HTTPException(413, "Voice recording is too large")
    try:
        text = await run_in_threadpool(
            transcribe, data, audio.content_type or "", get_settings().voice_model_path,
        )
    except VoiceInputError as error:
        raise HTTPException(422, str(error)) from error
    except VoiceUnavailableError as error:
        raise HTTPException(503, "Voice recognition unavailable") from error
    return Transcript(text=text)
