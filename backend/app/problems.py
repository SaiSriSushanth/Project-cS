"""Problem showcase: every challenge with who created it, plus community-created problems.

Anyone with at least karma.PROBLEM_THRESHOLD karma (or any admin) can post a problem. It goes
through the same validation as the studio: the reference solution must pass every test before it is
published, so a broken problem can never go live."""
from __future__ import annotations

import re
import uuid
from typing import TYPE_CHECKING, Any

from . import karma
from .seed import DEFAULT_RUBRIC
from .service import ServiceError, difficulty_of, is_private, is_removed, parse_difficulty

if TYPE_CHECKING:
    from .auth import User
    from .service import Service

SYSTEM_CREATOR = {"id": "system", "name": "CodeSavant team", "role": "admin"}
LIMITS = {"title": 80, "summary": 200, "statement": 4000, "signature": 200, "reference_solution": 20_000, "tests": 30}


def creator_of(ch: dict) -> dict:
    return ch.get("creator") or SYSTEM_CREATOR


def creator_tag(role: str) -> str:
    return "admin" if role in ("admin", "evaluator") else "user"  # problems made by former evaluators show as admin


def showcase(svc: "Service", user: "User", sort: str = "new", creator: str | None = None, q: str | None = None) -> dict:
    needle = (q or "").strip().lower()[:80]
    stats = {r["challenge_id"]: dict(r) for r in svc.db.q(
        "SELECT s.challenge_id, COUNT(*) AS attempts, "
        f"AVG({svc.db.json_num('sc.data', 'total')}) AS avg_score, COUNT(DISTINCT s.user_id) AS people "
        "FROM sessions s LEFT JOIN scores sc ON sc.session_id = s.id GROUP BY s.challenge_id")}
    posts = {r["challenge_id"]: r["n"] for r in svc.db.q("SELECT challenge_id, COUNT(*) AS n FROM posts GROUP BY challenge_id")}
    out = []
    for ch in svc.live_challenges():
        if is_private(ch) and not user.is_staff:
            continue  # private problems are only reachable by their access code
        c = creator_of(ch)
        st = stats.get(ch["id"], {})
        item = {
            "id": ch["id"], "title": ch["title"], "summary": ch.get("summary", ""), "language": ch.get("language", "python"),
            "time_limit_min": ch["time_limit_min"], "token_budget": ch["token_budget"],
            "public_tests": sum(t["visibility"] == "public" for t in ch["tests"]),
            "hidden_tests": sum(t["visibility"] == "hidden" for t in ch["tests"]),
            "creator": {"name": c["name"], "tag": creator_tag(c["role"]), "is_you": c["id"] == user.id},
            "can_delete": can_delete(user, ch),
            "difficulty": difficulty_of(ch), "solve_karma": karma.solve_karma(ch),
            "created_at": ch.get("created_at", 0),
            "attempts": st.get("attempts", 0), "people": st.get("people", 0),
            "avg_score": round(st["avg_score"], 1) if st.get("avg_score") is not None else None,
            "shared_posts": posts.get(ch["id"], 0),
            "private": is_private(ch),
            "access_code": ch.get("access_code") if user.is_staff else None,
        }
        # search matches the problem (title, summary) or the person who made it
        hit = not needle or any(needle in s.lower() for s in (item["title"], item["summary"], item["creator"]["name"]))
        if hit and creator in (None, "", item["creator"]["tag"]):
            out.append(item)
    key = {"popular": lambda x: (-x["attempts"], -x["created_at"]), "new": lambda x: -x["created_at"],
           "easiest": lambda x: (x["difficulty"], x["created_at"]),
           "hardest": lambda x: (-x["difficulty"], x["created_at"])}.get(sort, lambda x: -x["created_at"])
    out.sort(key=key)
    return {"problems": out, "karma": karma.balance(svc, user.id), "threshold": karma.PROBLEM_THRESHOLD,
            "can_post": karma.can_post_problems(svc, user), "exempt": user.is_staff}


def can_delete(user: "User", ch: dict) -> bool:
    """Creators can delete their own problems; admins can delete any (including the built-in ones)."""
    return user.role == "admin" or creator_of(ch)["id"] == user.id


def delete(svc: "Service", user: "User", cid: str) -> dict:
    ch = svc.challenge(cid)
    if is_removed(ch) or (is_private(ch) and not user.is_staff):
        raise ServiceError("Challenge not found", 404)
    if not can_delete(user, ch):
        raise ServiceError("You can only delete problems you created", 403)
    return svc.delete_challenge(cid)


def _slug(title: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:30] or "problem"
    return f"{base}-{uuid.uuid4().hex[:5]}"


def create(svc: "Service", user: "User", data: dict[str, Any]) -> dict:
    if not karma.can_post_problems(svc, user):
        raise ServiceError(f"You need {karma.PROBLEM_THRESHOLD} karma to post problems "
                           f"(you have {karma.balance(svc, user.id)}).", 403)
    for field, limit in LIMITS.items():
        v = data.get(field)
        if field == "tests":
            if not isinstance(v, list) or not v:
                raise ServiceError("Add at least one test")
            if len(v) > limit:
                raise ServiceError(f"At most {limit} tests")
        elif not isinstance(v, str) or not v.strip():
            if field != "summary":
                raise ServiceError(f"{field.replace('_', ' ').capitalize()} is required")
        elif len(v) > limit:
            raise ServiceError(f"{field.replace('_', ' ').capitalize()} is too long (max {limit} characters)")
    fn = (data.get("function_name") or "").strip()
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,40}", fn):
        raise ServiceError("Function name must be a valid lowercase Python identifier")
    tests = []
    for i, t in enumerate(data["tests"], 1):
        if not isinstance(t, dict) or not isinstance(t.get("args"), list) or "expected" not in t:
            raise ServiceError(f"Test {i} needs a list of arguments and an expected value")
        tests.append({"id": str(t.get("id") or f"t{i}")[:12], "name": str(t.get("name") or f"test {i}")[:80],
                      "args": t["args"], "expected": t["expected"],
                      "visibility": "hidden" if t.get("visibility") == "hidden" else "public", "weight": 1})
    challenge = {
        "id": _slug(data["title"]), "title": data["title"].strip(), "summary": (data.get("summary") or "").strip(),
        "statement": data["statement"].strip(), "function_name": fn, "signature": data["signature"].strip(),
        "language": "python", "supported_languages": ["python"],
        "time_limit_min": max(10, min(int(data.get("time_limit_min") or 40), 120)),
        "token_budget": max(2000, min(int(data.get("token_budget") or 10000), 30000)),
        "difficulty": parse_difficulty(data.get("difficulty")),
        "rubric": dict(DEFAULT_RUBRIC), "tests": tests, "reference_solution": data["reference_solution"],
        "mock": {"groups": {}},
        "creator": {"id": user.id, "name": user.name or "Anonymous", "role": user.role},
        "created_at": svc.clock(),
        # only admins may make a problem private (code-only, never listed or shared)
        "access_code": data.get("access_code") if user.is_staff else None,
    }
    return svc.save_challenge(challenge)  # runs the reference against every test; rejects if any fail
