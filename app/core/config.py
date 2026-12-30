from functools import lru_cache
from pathlib import Path

from pydantic import AnyHttpUrl, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_SIGNING_KEY = "yogaos-local-development-key-change-me"


class Settings(BaseSettings):
    app_name: str = "YogaOS API"
    environment: str = "development"
    api_v1_prefix: str = "/api/v1"
    database_url: str = "postgresql+asyncpg://yogaos:yogaos@127.0.0.1:55432/yogaos"
    jwt_secret_key: str = DEV_SIGNING_KEY
    firebase_project_id: str | None = None
    development_access_admin_email: str | None = None
    public_app_url: AnyHttpUrl | None = None
    smtp_host: str | None = None
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_sender: str | None = None
    smtp_implicit_tls: bool = False
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 30
    voice_model_path: Path = Path("models/vosk-model-small-ru-0.22")
    ollama_url: AnyHttpUrl | None = None
    gemini_api_key: SecretStr | None = None
    embedding_url: AnyHttpUrl | None = None
    max_bot_token: SecretStr | None = None
    max_webhook_secret: SecretStr | None = None
    max_bot_handle: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_]{3,64}$")
    max_ca_file: Path | None = None

    @model_validator(mode="after")
    def require_production_secret(self):
        if self.environment.casefold() not in {"development", "test"} and (
            self.jwt_secret_key == DEV_SIGNING_KEY or len(self.jwt_secret_key.encode()) < 32
        ):
            raise ValueError("Configure a private JWT_SECRET_KEY of at least 32 bytes")
        return self

    @property
    def vector_provider_url(self) -> AnyHttpUrl | None:
        return self.embedding_url or self.ollama_url

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore", hide_input_in_errors=True,
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()
