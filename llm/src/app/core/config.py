"""
Application Configuration.
Loads validated environment variables with sensible defaults using Pydantic Settings.
"""

from functools import lru_cache
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Global configuration settings."""

    # Application
    APP_NAME: str = "OnTask AI Summary Service"
    ENVIRONMENT: str = "development"
    LOG_LEVEL: str = "INFO"
    HOST: str = "0.0.0.0"
    PORT: int = 8000

    # CORS Whitelist (comma-separated strings)
    ALLOWED_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"

    # What a caller has to send as "Authorization: Bearer ..." (see api/auth.py).
    # Empty: nobody is asked for anything.
    SERVICE_TOKEN: str = ""

    # Gateway Default Settings
    GATEWAY_MAX_ATTEMPTS: int = 10
    GATEWAY_COOLDOWN_SECONDS: int = 60

    # Daily Summary Generation Settings (Phase 10)
    SUMMARY_TEMPERATURE: float = 0.2
    # How many times to ask the model to correct itself after a validation
    # failure (a fabricated member id or an untraceable number) before giving
    # up on the AI and returning the deterministic template narrative instead.
    SUMMARY_MAX_VALIDATION_RETRIES: int = 1

    # Provider Models & Keys
    # 1. Google Gemini
    GOOGLE_API_KEY1: str = ""
    GOOGLE_API_KEY2: str = ""
    GOOGLE_API_KEY3: str = ""
    GOOGLE_API_KEY4: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash-lite"
    GEMINI_FALLBACK_MODEL: str = "gemini-3.5-flash-lite"

    # 2. Groq
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-20b"
    GROQ_FALLBACK_MODEL: str = "openai/gpt-oss-120b"

    # 3. OpenAI
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"

    # 4. Mistral
    MISTRAL_API_KEY: str = ""
    MISTRAL_MODEL: str = "mistral-small-latest"

    # 5. Cerebras
    CEREBRAS_API_KEY: str = ""
    CEREBRAS_MODEL: str = "qwen-3.8-27b"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def allowed_origins_list(self) -> List[str]:
        """Convert comma-separated origins string into a trimmed list."""
        if not self.ALLOWED_ORIGINS:
            return ["*"]
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()]


@lru_cache()
def get_settings() -> Settings:
    """Singleton getter for cached configuration settings."""
    return Settings()
