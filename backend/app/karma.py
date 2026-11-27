"""Karma: earned by solving problems, by others liking your community posts, and by gifts on them.

Ledger, not counter: every change is a row in karma_events, so balances are auditable and a like that
is withdrawn reverses exactly what it gave. Gifts are transfers (the giver spends their own karma), so
two accounts cannot mint karma for each other; admins may gift without spending.
"""
from __future__ import annotations

from typing import TYPE_CHECKING

from .service import ServiceError

if TYPE_CHECKING:
    from .auth import User
    from .service import Service

LIKE_KARMA = 1
SOLVE_KARMA_PER_STAR = 10  # solving a 1-star problem earns 10, a 10-star problem 100
COMMUNITY_MAX_STARS = 5     # creators rate their own problems, so community problems pay at most 5 stars


def solve_karma(challenge: dict) -> int:
    from .service import difficulty_of
    stars = difficulty_of(challenge)
    if (challenge.get("creator") or {}).get("role") not in (None, "admin", "evaluator"):
        stars = min(stars, COMMUNITY_MAX_STARS)  # stops two accounts minting karma with an easy "10-star" problem
    return stars * SOLVE_KARMA_PER_STAR
GIFT_MIN, GIFT_MAX = 5, 100
PROBLEM_THRESHOLD = 500


def balance(svc: "Service", user_id: str) -> int:
    return int(svc.db.one("SELECT COALESCE(SUM(amount), 0) AS n FROM karma_events WHERE user_id=?", (user_id,))["n"])


def can_post_problems(svc: "Service", user: "User") -> bool:
    return user.is_staff or balance(svc, user.id) >= PROBLEM_THRESHOLD


def _add(svc: "Service", conn, user_id: str, amount: int, kind: str, from_user: "User | None", post_id: str | None,
         challenge_id: str | None = None) -> None:
    conn.execute("INSERT INTO karma_events(user_id, amount, kind, from_user_id, from_name, post_id, created_at, challenge_id) "
                 "VALUES (?,?,?,?,?,?,?,?)",
                 (user_id, amount, kind, from_user.id if from_user else None, from_user.name if from_user else None,
                  post_id, svc.clock(), challenge_id))


def on_like(svc: "Service", liker: "User", author_id: str, post_id: str, liked: bool) -> None:
    if liker.id == author_id:
        return  # liking your own post earns nothing
    with svc.db.tx() as c:
        if liked:
            _add(svc, c, author_id, LIKE_KARMA, "like", liker, post_id)
            return
        # undo exactly what this person's like gave, even if the like value has changed since
        net = int(c.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM karma_events WHERE user_id=? AND post_id=? "
                            "AND from_user_id=? AND kind IN ('like','unlike')", (author_id, post_id, liker.id)).fetchone()["n"])
        if net > 0:
            _add(svc, c, author_id, -net, "unlike", liker, post_id)


def on_solve(svc: "Service", user_id: str | None, challenge: dict) -> int:
    """Karma (10 per star of difficulty) the first time someone passes every test, public and hidden, of a
    problem. Not for solving your own problem; repeat solves earn nothing. Returns karma awarded."""
    creator = (challenge.get("creator") or {}).get("id")
    if not user_id or user_id == creator:
        return 0
    with svc.db.tx() as c:
        if c.execute("SELECT 1 AS x FROM karma_events WHERE user_id=? AND challenge_id=? AND kind='solve'",
                     (user_id, challenge["id"])).fetchone():
            return 0
        amount = solve_karma(challenge)
        _add(svc, c, user_id, amount, "solve", None, None, challenge["id"])
    return amount


def gift(svc: "Service", giver: "User", post_id: str, amount: int) -> dict:
    if not isinstance(amount, int) or not (GIFT_MIN <= amount <= GIFT_MAX):
        raise ServiceError(f"Gift between {GIFT_MIN} and {GIFT_MAX} karma")
    post = svc.db.one("SELECT author_id, author_name FROM posts WHERE id=?", (post_id,))
    if not post:
        raise ServiceError("Post not found", 404)
    if post["author_id"] == giver.id:
        raise ServiceError("You can't gift karma to your own post", 400)
    with svc.db.tx() as c:
        # balance check inside the write transaction so two quick gifts can't overspend
        have = int(c.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM karma_events WHERE user_id=?", (giver.id,)).fetchone()["n"])
        if not giver.is_staff:
            if have < amount:
                raise ServiceError(f"You have {have} karma; you need {amount} to gift that much", 402)
            _add(svc, c, giver.id, -amount, "gift_sent", None, post_id)
        _add(svc, c, post["author_id"], amount, "gift_received", giver, post_id)
    return {"gifted": amount, "your_balance": balance(svc, giver.id), "post_gifts": post_gifts(svc, post_id)}


def post_gifts(svc: "Service", post_id: str) -> int:
    return int(svc.db.one("SELECT COALESCE(SUM(amount), 0) AS n FROM karma_events WHERE post_id=? AND kind='gift_received'", (post_id,))["n"])


def summary(svc: "Service", user: "User", limit: int = 25) -> dict:
    rows = svc.db.q(
        "SELECT k.*, COALESCE(k.challenge_id, p.challenge_id) AS ch_id FROM karma_events k "
        "LEFT JOIN posts p ON p.id = k.post_id WHERE k.user_id=? ORDER BY k.id DESC LIMIT ?", (user.id, limit))
    titles = {c["id"]: c["title"] for c in svc.challenges()}
    earned = svc.db.one("SELECT COALESCE(SUM(CASE WHEN kind IN ('like','unlike') THEN amount END),0) AS likes, "
                        "COALESCE(SUM(CASE WHEN kind='solve' THEN amount END),0) AS solves, "
                        "COALESCE(SUM(CASE WHEN kind='gift_received' THEN amount END),0) AS gifts, "
                        "COALESCE(-SUM(CASE WHEN kind='gift_sent' THEN amount END),0) AS sent FROM karma_events WHERE user_id=?", (user.id,))
    bal = balance(svc, user.id)
    return {
        "balance": bal, "threshold": PROBLEM_THRESHOLD, "can_post_problems": user.is_staff or bal >= PROBLEM_THRESHOLD,
        "exempt": user.is_staff, "like_value": LIKE_KARMA, "solve_per_star": SOLVE_KARMA_PER_STAR, "community_max_stars": COMMUNITY_MAX_STARS, "gift_min": GIFT_MIN, "gift_max": GIFT_MAX,
        "from_likes": int(earned["likes"]), "from_solves": int(earned["solves"]), "from_gifts": int(earned["gifts"]),
        "gifted_away": int(earned["sent"]),
        "history": [{"amount": r["amount"], "kind": r["kind"], "from_name": r["from_name"], "post_id": r["post_id"],
                     "challenge": titles.get(r["ch_id"]) if r["ch_id"] else None, "created_at": r["created_at"]} for r in rows],
    }
