"""HTTP API. Run: uvicorn app.main:app --port 8000 (from backend/).

Access (when Supabase Auth is configured):
  candidate  start sessions, work in their own sessions, community, karma, problems (with 500 karma)
  admin      + scorecards, reviews, overrides, exports, synthetic candidates, challenge studio,
             private problems, deleting any problem or post
Without SUPABASE_URL every request acts as a local admin (offline demo mode).
"""
from __future__ import annotations

from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import auth, community, drafting, export, insights, karma, personas, problems
from .auth import User, auth_enabled, current_user, require_admin, require_staff
from .config import settings
from .db import Database
from .providers import get_provider
from .service import Service, ServiceError, is_private

db = Database(settings.database_url)  # Supabase Postgres
service = Service(db, get_provider())
service.ensure_seeded()
auth.account_lookup = lambda uid: db.account_exists(uid)  # cut off deleted accounts straight away

app = FastAPI(title="CodeSavant API", version="0.2.0")
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"],
                   expose_headers=["Content-Disposition"])


@app.exception_handler(ServiceError)
async def _service_error(_: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content={"detail": str(exc)})


class NewSession(BaseModel):
    candidate_name: str = Field(default="", max_length=80)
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


def session_access(sid: str, user: User = Depends(current_user)) -> User:
    """Candidates may only touch their own sessions; staff may open any."""
    if user.is_staff:
        return user
    if service.owner(sid) != user.id:
        raise HTTPException(404, "Session not found")  # don't reveal that it exists
    return user


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "provider": service.provider.name, "model": service.provider.model, "auth": auth_enabled()}


@app.get("/api/me")
def me(user: User = Depends(current_user)) -> dict:
    return {"id": user.id, "email": user.email, "name": user.name, "role": user.role,
            "is_staff": user.is_staff, "auth_enabled": auth_enabled(),
            "sessions": service.my_sessions(user.id)}


@app.get("/api/me/insights")
def my_insights(user: User = Depends(current_user)) -> dict:
    return {"user": {"name": user.name, "email": user.email, "role": user.role},
            **insights.build(service, user.id, user.email, user.is_staff)}


# ---------------------------------------------------------------- admin: challenges
@app.get("/api/challenges")
def list_challenges(user: User = Depends(current_user)) -> list[dict]:
    # private (access-code) problems are never listed to candidates
    return [Service.public_challenge(c) for c in service.live_challenges() if user.is_staff or not is_private(c)]


@app.get("/api/admin/challenges/{cid}")
def admin_challenge(cid: str, _: User = Depends(require_admin)) -> dict:
    ch = service.challenge(cid)
    return {k: v for k, v in ch.items() if k != "mock"}


class DraftIn(BaseModel):
    messages: list[dict[str, Any]] = Field(max_length=40)
    current: dict[str, Any] | None = None


@app.post("/api/admin/challenges/draft")
def draft_challenge(body: DraftIn, _: User = Depends(require_admin)) -> dict:
    """Studio assistant: describe a problem, get a validated draft to load into the form."""
    return drafting.draft(service, body.messages, body.current)


@app.put("/api/admin/challenges/{cid}")
def save_challenge(cid: str, body: dict[str, Any], user: User = Depends(require_admin)) -> dict:
    if body.get("id") != cid:
        raise HTTPException(400, "id in body must match the URL")
    is_new = not service.db.one("SELECT id FROM challenges WHERE id=?", (cid,))
    if is_new:  # credit the admin who created it; edits keep the original creator
        body["creator"] = {"id": user.id, "name": user.name, "role": user.role}
        body["created_at"] = service.clock()
    else:
        body.pop("creator", None)
        body.pop("created_at", None)
    return service.save_challenge(body)


# ---------------------------------------------------------------- karma + problems (any signed-in user)
class GiftIn(BaseModel):
    amount: int


@app.get("/api/karma/me")
def my_karma(user: User = Depends(current_user)) -> dict:
    return karma.summary(service, user)


@app.post("/api/community/posts/{pid}/gift")
def gift_karma(pid: str, body: GiftIn, user: User = Depends(current_user)) -> dict:
    return karma.gift(service, user, pid, body.amount)


@app.get("/api/problems")
def list_problems(sort: str = "new", creator: str | None = None, q: str | None = None,
                  user: User = Depends(current_user)) -> dict:
    return problems.showcase(service, user, sort, creator, q)


@app.post("/api/problems")
def post_problem(body: dict[str, Any], user: User = Depends(current_user)) -> dict:
    return problems.create(service, user, body)


@app.delete("/api/problems/{cid}")
def delete_problem(cid: str, user: User = Depends(current_user)) -> dict:
    return problems.delete(service, user, cid)


# ---------------------------------------------------------------- candidate
@app.post("/api/sessions")
def create_session(body: NewSession, user: User = Depends(current_user)) -> dict:
    ch = service.challenge(body.challenge_id)
    if is_private(ch) and not user.is_staff:
        raise HTTPException(404, "Challenge not found")  # private problems start only by code
    name = body.candidate_name.strip() or user.name
    return service.create_session(name, body.challenge_id, user_id=user.id)


class CodeStart(BaseModel):
    code: str = Field(min_length=1, max_length=40)
    candidate_name: str = Field(default="", max_length=80)


@app.post("/api/sessions/by-code")
def create_session_by_code(body: CodeStart, user: User = Depends(current_user)) -> dict:
    ch = service.challenge_by_code(body.code)
    name = body.candidate_name.strip() or user.name
    return service.create_session(name, ch["id"], user_id=user.id)


@app.get("/api/sessions/{sid}")
def get_state(sid: str, _: User = Depends(session_access)) -> dict:
    return service.state(sid)


@app.post("/api/sessions/{sid}/estimate")
def estimate(sid: str, body: PromptIn, _: User = Depends(session_access)) -> dict:
    return service.estimate(sid, body.text)


@app.post("/api/sessions/{sid}/prompt")
def send_prompt(sid: str, body: PromptIn, _: User = Depends(session_access)) -> dict:
    return service.prompt(sid, body.text)


@app.put("/api/sessions/{sid}/code")
def save_code(sid: str, body: CodeIn, _: User = Depends(session_access)) -> dict:
    return service.save_code(sid, body.code)


@app.post("/api/sessions/{sid}/restore/{n}")
def restore(sid: str, n: int, _: User = Depends(session_access)) -> dict:
    return service.restore(sid, n)


@app.post("/api/sessions/{sid}/run")
def run_tests(sid: str, _: User = Depends(session_access)) -> dict:
    return service.run_tests(sid)


@app.post("/api/sessions/{sid}/submit")
def submit(sid: str, _: User = Depends(session_access)) -> dict:
    return service.submit(sid)


@app.post("/api/sessions/{sid}/integrity")
def integrity(sid: str, body: IntegrityIn, _: User = Depends(session_access)) -> dict:
    return service.integrity(sid, body.type, body.detail)


# ---------------------------------------------------------------- community (any signed-in user)
class PostIn(BaseModel):
    session_id: str
    caption: str = Field(default="", max_length=community.MAX_CAPTION)


class CommentIn(BaseModel):
    body: str = Field(max_length=community.MAX_COMMENT)


@app.get("/api/community/posts")
def community_feed(sort: str = "new", challenge: str | None = None, limit: int = 30, offset: int = 0,
                   q: str | None = None, user: User = Depends(current_user)) -> dict:
    return community.feed(service, user, sort, challenge, limit, offset, q)


@app.post("/api/community/posts")
def community_publish(body: PostIn, user: User = Depends(current_user)) -> dict:
    return community.publish(service, user, body.session_id, body.caption)


@app.get("/api/community/posts/{pid}")
def community_post(pid: str, user: User = Depends(current_user)) -> dict:
    return community.get_post(service, user, pid)


@app.delete("/api/community/posts/{pid}")
def community_unpublish(pid: str, user: User = Depends(current_user)) -> dict:
    return community.unpublish(service, user, pid)


@app.post("/api/community/posts/{pid}/like")
def community_like(pid: str, user: User = Depends(current_user)) -> dict:
    return community.toggle_like(service, user, pid)


@app.post("/api/community/posts/{pid}/comments")
def community_comment(pid: str, body: CommentIn, user: User = Depends(current_user)) -> dict:
    return community.add_comment(service, user, pid, body.body)


@app.delete("/api/community/comments/{cid}")
def community_delete_comment(cid: int, user: User = Depends(current_user)) -> dict:
    return community.delete_comment(service, user, cid)


@app.get("/api/community/publishable")
def community_publishable(user: User = Depends(current_user)) -> list[dict]:
    return community.publishable(service, user)


@app.get("/api/community/mine")
def community_mine(user: User = Depends(current_user)) -> dict:
    return community.my_posts(service, user)


# ---------------------------------------------------------------- evaluator
@app.get("/api/scorecards")
def scorecards(_: User = Depends(require_staff)) -> list[dict]:
    return service.scorecards()


@app.get("/api/review/{sid}")
def review(sid: str, user: User = Depends(session_access)) -> dict:
    """Staff get the full evaluator view; candidates get their own scorecard once submitted."""
    if user.is_staff:
        return service.review(sid) | {"viewer": "staff"}
    return service.candidate_review(sid)


@app.post("/api/review/{sid}/override")
def override(sid: str, body: OverrideIn, user: User = Depends(require_staff)) -> dict:
    # with auth on, the audit log records who actually made the change, not a typed name
    reviewer = user.email if auth_enabled() else body.reviewer
    return service.override(sid, body.component, body.points, body.reason, reviewer)


@app.post("/api/review/{sid}/rescore")
def rescore(sid: str, _: User = Depends(require_staff)) -> dict:
    return service.rescore(sid)


@app.post("/api/demo/personas")
def generate_personas(_: User = Depends(require_staff)) -> dict:
    """Creates the five synthetic candidates (offline mock provider, simulated clock)."""
    ids = personas.run_all(db)
    return {"created": ids, "scorecards": [c for c in service.scorecards() if c["id"] in ids]}


@app.get("/api/export.xlsx")
def export_xlsx(ids: str | None = None, _: User = Depends(require_staff)) -> Response:
    data = export.build(service, ids.split(",") if ids else None)
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="codesavant-scorecards.xlsx"'})
