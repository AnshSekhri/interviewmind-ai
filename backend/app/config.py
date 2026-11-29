"""Application settings, loaded from environment variables / .env."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"  # fast (~3 s); full "flash" models think for 30 s+ and 503 often
    gemini_embed_model: str = "gemini-embedding-001"
    database_url: str = "sqlite:///./interviewmind.db"
    auth_secret: str = "dev-insecure-secret-change-me"
    frontend_url: str = "http://localhost:3000"
    api_base_url: str = "http://localhost:8000"

    vector_store: str = "sql"  # "sql" (numpy over DB rows) | "pgvector"
    max_upload_mb: int = 10
    rate_limit_per_minute: int = 240
    chunk_size: int = 900
    chunk_overlap: int = 120
    similarity_threshold: float = 0.12
    token_ttl_days: int = 30
    max_interviews_per_day: int = 15  # per user; protects the Gemini quota
    signups_open: bool = True  # SIGNUPS_OPEN=false freezes new registrations
    sync_ingest: bool = False  # process uploads inside the request (serverless: no background work after response)
    force_mock_ai: bool = False  # force deterministic mock mode (tests / offline demo)

    @property
    def ai_is_live(self) -> bool:
        return bool(self.gemini_api_key) and not self.force_mock_ai


@lru_cache
def get_settings() -> Settings:
    return Settings()
