"""Runtime settings, read from environment / backend/.env."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    openai_api_key: str | None
    model: str  # code generation model
    judge_model: str  # prompt-quality judge (LLM half of the Prompt Quality score)
    provider: str  # "openai" | "mock"; "auto" picks openai when a key exists
    db_path: Path
    database_url: str  # Postgres (Supabase) when set; otherwise SQLite at db_path
    # USD per 1M tokens, used only for cost analytics
    price_input: float
    price_cached_input: float
    price_output: float
    sandbox_timeout_s: float
    cors_origins: list[str]
    # Supabase Auth (all optional; leaving SUPABASE_URL empty turns auth off for local demos)
    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str


def _load() -> Settings:
    key = os.getenv("OPENAI_API_KEY") or None
    provider = os.getenv("AI_PROVIDER", "auto").lower()
    if provider == "auto":
        provider = "openai" if key else "mock"
    return Settings(
        openai_api_key=key,
        model=os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
        judge_model=os.getenv("OPENAI_JUDGE_MODEL", os.getenv("OPENAI_MODEL", "gpt-4o-mini")),
        provider=provider,
        db_path=Path(os.getenv("DB_PATH", str(BACKEND_DIR / "codesavant.db"))),
        database_url=os.getenv("DATABASE_URL", "").strip(),
        price_input=float(os.getenv("PRICE_INPUT_PER_M", "0.15")),
        price_cached_input=float(os.getenv("PRICE_CACHED_INPUT_PER_M", "0.075")),
        price_output=float(os.getenv("PRICE_OUTPUT_PER_M", "0.60")),
        sandbox_timeout_s=float(os.getenv("SANDBOX_TIMEOUT_S", "5")),
        cors_origins=os.getenv("CORS_ORIGINS", "http://localhost:3000").split(","),
        supabase_url=os.getenv("SUPABASE_URL", "").strip(),
        supabase_publishable_key=os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip(),
        supabase_jwt_secret=os.getenv("SUPABASE_JWT_SECRET", "").strip(),
    )


settings = _load()
