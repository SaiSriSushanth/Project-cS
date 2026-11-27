"""Community space: candidates publish finished assessments for others to read, like and comment on.

A post is a snapshot taken at publish time of what the author chose to share: score breakdown, token
use, the prompt/reply history and the final code. Hidden-test content, integrity notes and reviewer
details are never included. Authors can unpublish; admins can remove any post or
comment (moderation)."""
from __future__ import annotations

import json
import uuid
from typing import TYPE_CHECKING

from . import karma
from .service import ServiceError, is_private

if TYPE_CHECKING:
    from .auth import User
    from .service import Service

MAX_CAPTION = 280
MAX_COMMENT = 1000


def _titles(svc: "Service") -> dict[str, str]:
    return {c["id"]: c["title"] for c in svc.challenges()}


def publishable(svc: "Service", user: "User") -> list[dict]:
    titles = _titles(svc)
    private = {c["id"] for c in svc.challenges() if is_private(c)}
    posted = {r["session_id"] for r in svc.db.q("SELECT session_id FROM posts WHERE author_id=?", (user.id,))}
    out = []
    for r in svc.db.q("SELECT id, challenge_id, status, submitted_at FROM sessions WHERE user_id=? AND status!='active' "
                      "ORDER BY submitted_at DESC LIMIT 20", (user.id,)):
        sc = svc.score(r["id"])
        if not sc or r["challenge_id"] in private:
            continue
        out.append({"session_id": r["id"], "challenge_id": r["challenge_id"], "challenge": titles.get(r["challenge_id"], r["challenge_id"]),
                    "total": sc["total"], "submitted_at": r["submitted_at"], "posted": r["id"] in posted})
    return out


def my_posts(svc: "Service", user: "User") -> dict[str, str]:
    return {r["session_id"]: r["id"] for r in svc.db.q("SELECT id, session_id FROM posts WHERE author_id=?", (user.id,))}


def _bug_fixed(score: dict) -> bool:
    """Fixed means every test the injected bug broke passes again (the 'Broken tests repaired' line is full)."""
    debug = next((c for c in score["components"] if c["key"] == "debug"), None)
    repaired = next((d for d in (debug or {}).get("details", []) if d["label"] == "Broken tests repaired"), None)
    return bool(repaired) and repaired["points"] >= repaired["max"] - 1e-6


def _snapshot(svc: "Service", sid: str) -> dict:
    s = svc._session(sid)
    sc = svc.score(sid)
    ch = svc.challenge(s["challenge_id"])
    marks = {m["n"]: m for m in sc["prompt_marks"]}
    final = svc._last_run(sid, "all") or {}
    return {
        "challenge": {"id": ch["id"], "title": ch["title"], "summary": ch.get("summary", "")},
        "total": sc["total"],
        "components": [{"key": c["key"], "label": c["label"], "points": c["points"], "max": c["max"]} for c in sc["components"]],
        "efficiency": sc["efficiency"],
        "tests": {"public_passed": final.get("public_passed"), "public_total": final.get("public_total"),
                  "hidden_passed": final.get("hidden_passed"), "hidden_total": final.get("hidden_total")},
        "bug_fixed": _bug_fixed(sc) if s["bug"] else None,
        "duration_min": round(((s["submitted_at"] or s["started_at"]) - s["started_at"]) / 60, 1),
        "conversation": [{"n": p["n"], "phase": p["phase"], "prompt": p["text"], "reply": p["reply"] or "",
                          "quality": marks.get(p["n"], {}).get("quality")} for p in svc._prompts(sid)],
        "final_code": svc._current(sid)["code"],
        "language": ch.get("language", "python"),
    }


def publish(svc: "Service", user: "User", session_id: str, caption: str) -> dict:
    caption = (caption or "").strip()
    if len(caption) > MAX_CAPTION:
        raise ServiceError(f"Keep the caption under {MAX_CAPTION} characters")
    s = svc._session(session_id)
    if s["user_id"] != user.id:
        raise ServiceError("You can only share your own assessments", 403)
    if s["status"] == "active":
        raise ServiceError("Finish and submit the assessment before sharing it", 409)
    if not svc.score(session_id):
        raise ServiceError("This assessment has no score yet", 409)
    if is_private(svc.challenge(s["challenge_id"])):
        raise ServiceError("Problems started with an access code are private and can't be shared", 403)
    existing = svc.db.one("SELECT id FROM posts WHERE session_id=?", (session_id,))
    if existing:
        raise ServiceError("This assessment is already public", 409)
    pid = uuid.uuid4().hex[:10]
    now = svc.clock()
    svc.db.x("INSERT INTO posts(id, session_id, author_id, author_name, challenge_id, caption, payload, created_at) VALUES (?,?,?,?,?,?,?,?)",
             (pid, session_id, user.id, user.name or "Anonymous", s["challenge_id"], caption, json.dumps(_snapshot(svc, session_id)), now))
    svc.db.log_event(session_id, "published", {"post_id": pid}, now)
    return get_post(svc, user, pid)


def _summary(row, user: "User") -> dict:
    p = json.loads(row["payload"])
    return {
        "id": row["id"], "author_name": row["author_name"], "mine": row["author_id"] == user.id,
        "challenge": p["challenge"], "caption": row["caption"], "created_at": row["created_at"],
        "total": p["total"], "components": p["components"], "efficiency": p["efficiency"], "tests": p["tests"],
        "prompts": len(p["conversation"]), "first_prompt": (p["conversation"][0]["prompt"][:220] if p["conversation"] else ""),
        "likes": row["likes"], "comments": row["comments"], "liked": bool(row["liked"]),
        "author_karma": row["author_karma"], "gifts": row["gifts"],
    }


_FEED_SQL = """
SELECT p.*,
  (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likes,
  (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id) AS comments,
  EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = :uid) AS liked,
  (SELECT COALESCE(SUM(amount), 0) FROM karma_events k WHERE k.user_id = p.author_id) AS author_karma,
  (SELECT COALESCE(SUM(amount), 0) FROM karma_events k WHERE k.post_id = p.id AND k.kind = 'gift_received') AS gifts
FROM posts p
"""


def like_pattern(q: str) -> str:
    """Case-insensitive 'contains' pattern for LIKE ... ESCAPE '\\' (the user's % and _ match literally)."""
    return "%" + q.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def feed(svc: "Service", user: "User", sort: str = "new", challenge: str | None = None, limit: int = 30, offset: int = 0,
         q: str | None = None) -> dict:
    conds, params = [], {"uid": user.id, "limit": max(1, min(limit, 100)), "offset": max(0, offset)}
    if challenge:
        conds.append("p.challenge_id = :ch")
        params["ch"] = challenge
    q = (q or "").strip()[:80]
    if q:
        # people by name, problems by title (titles live in the challenge JSON, so match them here)
        needle = q.lower()
        ids = [cid for cid, title in _titles(svc).items() if needle in title.lower()]
        id_params = {f"c{i}": cid for i, cid in enumerate(ids)}
        title_cond = f" OR p.challenge_id IN ({', '.join(':' + k for k in id_params)})" if ids else ""
        conds.append(f"(LOWER(p.author_name) LIKE :q ESCAPE '\\'{title_cond})")
        params.update(id_params, q=like_pattern(q))
    where = ("WHERE " + " AND ".join(conds)) if conds else ""
    order = "likes DESC, p.created_at DESC" if sort == "top" else "p.created_at DESC"
    rows = svc.db.q(f"{_FEED_SQL} {where} ORDER BY {order} LIMIT :limit OFFSET :offset", params)
    total = svc.db.one(f"SELECT COUNT(*) AS n FROM posts p {where}",
                       {k: v for k, v in params.items() if k not in ("uid", "limit", "offset")})["n"]
    return {"posts": [_summary(r, user) for r in rows], "total": total}


def get_post(svc: "Service", user: "User", pid: str) -> dict:
    row = svc.db.one(f"{_FEED_SQL} WHERE p.id = :pid", {"uid": user.id, "pid": pid})
    if not row:
        raise ServiceError("Post not found", 404)
    payload = json.loads(row["payload"])
    comments = [
        {"id": c["id"], "author_name": c["author_name"], "body": c["body"], "created_at": c["created_at"],
         "mine": c["author_id"] == user.id, "can_delete": c["author_id"] == user.id or user.is_staff}
        for c in svc.db.q("SELECT * FROM post_comments WHERE post_id=? ORDER BY id", (pid,))
    ]
    return {**_summary(row, user), "payload": payload, "comments_list": comments,
            "can_delete": row["author_id"] == user.id or user.is_staff}


def toggle_like(svc: "Service", user: "User", pid: str) -> dict:
    post = svc.db.one("SELECT author_id FROM posts WHERE id=?", (pid,))
    if not post:
        raise ServiceError("Post not found", 404)
    if svc.db.one("SELECT 1 AS x FROM post_likes WHERE post_id=? AND user_id=?", (pid, user.id)):
        svc.db.x("DELETE FROM post_likes WHERE post_id=? AND user_id=?", (pid, user.id))
        liked = False
    else:
        svc.db.x("INSERT INTO post_likes(post_id, user_id, created_at) VALUES (?,?,?)", (pid, user.id, svc.clock()))
        liked = True
    karma.on_like(svc, user, post["author_id"], pid, liked)
    n = svc.db.one("SELECT COUNT(*) AS n FROM post_likes WHERE post_id=?", (pid,))["n"]
    return {"liked": liked, "likes": n}


def add_comment(svc: "Service", user: "User", pid: str, body: str) -> dict:
    body = (body or "").strip()
    if not body:
        raise ServiceError("Write a comment first")
    if len(body) > MAX_COMMENT:
        raise ServiceError(f"Keep comments under {MAX_COMMENT} characters")
    if not svc.db.one("SELECT id FROM posts WHERE id=?", (pid,)):
        raise ServiceError("Post not found", 404)
    svc.db.x("INSERT INTO post_comments(post_id, author_id, author_name, body, created_at) VALUES (?,?,?,?,?)",
             (pid, user.id, user.name or "Anonymous", body, svc.clock()))
    return get_post(svc, user, pid)


def delete_comment(svc: "Service", user: "User", cid: int) -> dict:
    c = svc.db.one("SELECT * FROM post_comments WHERE id=?", (cid,))
    if not c:
        raise ServiceError("Comment not found", 404)
    if c["author_id"] != user.id and not user.is_staff:
        raise ServiceError("You can only delete your own comments", 403)
    svc.db.x("DELETE FROM post_comments WHERE id=?", (cid,))
    return get_post(svc, user, c["post_id"])


def unpublish(svc: "Service", user: "User", pid: str) -> dict:
    row = svc.db.one("SELECT * FROM posts WHERE id=?", (pid,))
    if not row:
        raise ServiceError("Post not found", 404)
    if row["author_id"] != user.id and not user.is_staff:
        raise ServiceError("You can only remove your own posts", 403)
    with svc.db.tx() as c:
        c.execute("DELETE FROM post_comments WHERE post_id=?", (pid,))
        c.execute("DELETE FROM post_likes WHERE post_id=?", (pid,))
        c.execute("DELETE FROM posts WHERE id=?", (pid,))
    svc.db.log_event(row["session_id"], "unpublished", {"post_id": pid, "by": "author" if row["author_id"] == user.id else "moderator"}, svc.clock())
    return {"ok": True}
