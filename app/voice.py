import json
import os
import subprocess
from functools import lru_cache
from pathlib import Path

MAX_RECORDING_BYTES = 512 * 1024
MAX_RECORDING_SECONDS = 20
SAMPLE_RATE = 16_000
FORMATS = {
    "audio/webm": "matroska",
    "video/webm": "matroska",
    "audio/ogg": "ogg",
    "audio/mp4": "mov",
    "audio/wav": "wav",
}


class VoiceInputError(ValueError):
    pass


class VoiceUnavailableError(RuntimeError):
    pass


@lru_cache(maxsize=1)
def recognizer_model(model_path: Path):
    if not model_path.is_dir():
        raise VoiceUnavailableError
    try:
        from vosk import Model, SetLogLevel

        SetLogLevel(-1)
        return Model(str(model_path))
    except (ImportError, OSError, RuntimeError) as error:
        raise VoiceUnavailableError from error


@lru_cache(maxsize=1)
def ffmpeg_binary() -> str:
    try:
        from imageio_ffmpeg import get_ffmpeg_exe

        return get_ffmpeg_exe()
    except (ImportError, OSError, RuntimeError) as error:
        raise VoiceUnavailableError from error


def decode_audio(data: bytes, format_: str) -> bytes:
    try:
        result = subprocess.run(
            [
                ffmpeg_binary(), "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe",
                "-f", format_, "-i", "pipe:0", "-map", "0:a:0", "-t",
                str(MAX_RECORDING_SECONDS + 1), "-ac", "1", "-ar", str(SAMPLE_RATE),
                "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1",
            ],
            input=data,
            capture_output=True,
            timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise VoiceInputError("Could not read the voice recording") from error
    except OSError as error:
        raise VoiceUnavailableError from error
    if result.returncode or not result.stdout:
        raise VoiceInputError("Could not read the voice recording")
    if len(result.stdout) > 2 * SAMPLE_RATE * (MAX_RECORDING_SECONDS + 0.25):
        raise VoiceInputError("Voice recording exceeds 20 seconds")
    return result.stdout


def transcribe(data: bytes, media_type: str, model_path: Path) -> str:
    format_ = FORMATS.get(media_type.split(";", 1)[0].strip().lower())
    if not format_:
        raise VoiceInputError("Unsupported voice format")
    if not data:
        raise VoiceInputError("Speech not recognized")

    model = recognizer_model(model_path.resolve())
    pcm = decode_audio(data, format_)
    from vosk import KaldiRecognizer

    recognizer = KaldiRecognizer(model, SAMPLE_RATE)
    segments = []
    for offset in range(0, len(pcm), 8_000):
        if recognizer.AcceptWaveform(pcm[offset:offset + 8_000]):
            segments.append(json.loads(recognizer.Result())["text"])
    segments.append(json.loads(recognizer.FinalResult())["text"])
    text = " ".join(segment for segment in segments if segment)
    if not text:
        raise VoiceInputError("Speech not recognized")
    return text
