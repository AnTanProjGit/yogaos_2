import re

import httpx
from pydantic import BaseModel, Field

from app.core.config import get_settings

BASE_URL = "https://generativelanguage.googleapis.com"
MODEL = re.compile(r"gemini-[a-zA-Z0-9._-]+")


class GeminiPart(BaseModel):
    text: str = Field(default="", max_length=24_000)
    thought: bool = False


class GeminiContent(BaseModel):
    parts: list[GeminiPart] = Field(default_factory=list)


class GeminiCandidate(BaseModel):
    content: GeminiContent = Field(default_factory=GeminiContent)


class GeminiUsage(BaseModel):
    input_tokens: int = Field(default=0, validation_alias="promptTokenCount", ge=0)
    output_tokens: int = Field(default=0, validation_alias="candidatesTokenCount", ge=0)
    thought_tokens: int = Field(default=0, validation_alias="thoughtsTokenCount", ge=0)


class GeminiAnswer(BaseModel):
    candidates: list[GeminiCandidate] = Field(default_factory=list)
    usage: GeminiUsage = Field(validation_alias="usageMetadata")


def valid_model(model: str) -> bool:
    return MODEL.fullmatch(model.removeprefix("models/")) is not None


async def generate_gemini(
    model: str, system: str, prompt: str, history: list[dict[str, str]], *,
    max_output_tokens: int, response_schema: dict | None,
) -> tuple[str, int, int]:
    key = get_settings().gemini_api_key
    if key is None or not key.get_secret_value() or not valid_model(model):
        raise ValueError("Gemini is unavailable")
    config = {"maxOutputTokens": max_output_tokens}
    if response_schema is not None:
        config.update({"responseMimeType": "application/json", "responseJsonSchema": response_schema})
    contents = [
        {"role": "model" if turn["role"] == "assistant" else "user", "parts": [{"text": turn["content"]}]}
        for turn in history
    ]
    contents.append({"role": "user", "parts": [{"text": prompt}]})
    async with httpx.AsyncClient(
        base_url=BASE_URL, timeout=httpx.Timeout(120, connect=5), trust_env=False,
        headers={"x-goog-api-key": key.get_secret_value()},
    ) as client:
        response = await client.post(f"/v1beta/models/{model.removeprefix('models/')}:generateContent", json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": config,
        })
        response.raise_for_status()
    answer = GeminiAnswer.model_validate_json(response.content)
    parts = answer.candidates[0].content.parts if answer.candidates else []
    return (
        "".join(part.text for part in parts if not part.thought),
        answer.usage.input_tokens, answer.usage.output_tokens + answer.usage.thought_tokens,
    )
