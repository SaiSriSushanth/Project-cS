"""HTTP API. Run: uvicorn app.main:app --reload --port 8000 (from backend/)."""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import export, personas
from .config import settings
from .db import Database
from .providers import get_provider
from .service import Service, ServiceError

db = Database(settings.db_path)
service = Service(db, get_provider())
service.ensure_seeded()

app = FastAPI(title="CodeSavant API", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ServiceError)
async def _service_error(_: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content={"detail": str(exc)})


class NewSession(BaseModel):
    candidate_name: str = Field(min_length=1, max_length=80)
    challenge_id: str


class PromptIn(BaseModel):
    text: str = Field(max_length=8000)


class CodeIn(BaseModel):
    code: str = Field(max_length=50_000)


class IntegrityIn(BaseModel):
    type: str
    detail: str = ""


class OverrideIn(BaseModel):
    component: str
    points: float
    reason: str
    reviewer: str = "reviewer"


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "provider": service.provider.name, "model": service.provider.model}


# ---------------------------------------------------------------- admin: challenges
@app.get("/api/challenges")
def list_challenges() -> list[dict]:
    return [Service.public_challenge(c) for c in service.challenges()]


@app.get("/api/admin/challenges/{cid}")
def admin_challenge(cid: str) -> dict:
    ch = service.challenge(cid)
    return {k: v for k, v in ch.items() if k != "mock"}


@app.put("/api/admin/challenges/{cid}")
def save_challenge(cid: str, body: dict[str, Any]) -> dict:
    if body.get("id") != cid:
        raise HTTPException(400, "id in body must match the URL")
    return service.save_challenge(body)


# ---------------------------------------------------------------- candidate
@app.post("/api/sessions")
def create_session(body: NewSession) -> dict:
    return service.create_session(body.candidate_name, body.challenge_id)


@app.get("/api/sessions/{sid}")
def get_state(sid: str) -> dict:
    return service.state(sid)


@app.post("/api/sessions/{sid}/estimate")
def estimate(sid: str, body: PromptIn) -> dict:
    return service.estimate(sid, body.text)


@app.post("/api/sessions/{sid}/prompt")
def send_prompt(sid: str, body: PromptIn) -> dict:
    return service.prompt(sid, body.text)


@app.put("/api/sessions/{sid}/code")
def save_code(sid: str, body: CodeIn) -> dict:
    return service.save_code(sid, body.code)


@app.post("/api/sessions/{sid}/restore/{n}")
def restore(sid: str, n: int) -> dict:
    return service.restore(sid, n)


@app.post("/api/sessions/{sid}/run")
def run_tests(sid: str) -> dict:
    return service.run_tests(sid)


@app.post("/api/sessions/{sid}/submit")
def submit(sid: str) -> dict:
    return service.submit(sid)


@app.post("/api/sessions/{sid}/integrity")
def integrity(sid: str, body: IntegrityIn) -> dict:
    return service.integrity(sid, body.type, body.detail)


# ---------------------------------------------------------------- evaluator
@app.get("/api/scorecards")
def scorecards() -> list[dict]:
    return service.scorecards()


@app.get("/api/review/{sid}")
def review(sid: str) -> dict:
    return service.review(sid)


@app.post("/api/review/{sid}/override")
def override(sid: str, body: OverrideIn) -> dict:
    return service.override(sid, body.component, body.points, body.reason, body.reviewer)


@app.post("/api/review/{sid}/rescore")
def rescore(sid: str) -> dict:
    return service.rescore(sid)


@app.post("/api/demo/personas")
def generate_personas() -> dict:
    """Creates the five synthetic candidates (offline mock provider, simulated clock)."""
    ids = personas.run_all(db)
    return {"created": ids, "scorecards": [c for c in service.scorecards() if c["id"] in ids]}


@app.get("/api/export.xlsx")
def export_xlsx(ids: str | None = None) -> Response:
    data = export.build(service, ids.split(",") if ids else None)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="codesavant-scorecards.xlsx"'})
