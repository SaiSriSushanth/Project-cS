import dataclasses
import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app import auth, karma, main
from app.db import Database
from app.providers import MockProvider
from app.service import Service

URL = "https://test-project.supabase.co"
SECRET = "test-secret-at-least-32-bytes-long!!"
GOOD = ("Write merge_intervals(intervals): list of [start, end] pairs in any order, possibly empty. Sort by start, "
        "merge overlapping and touching intervals like [1,4],[4,5]. Return [] for empty. Check edge cases.")
PROBLEM = {
    "title": "Sum of squares", "summary": "Add up the squares of a list.",
    "statement": "Write `sum_squares(nums)` returning the sum of each number squared. Empty list gives 0.",
    "function_name": "sum_squares", "signature": "def sum_squares(nums: list[int]) -> int",
    "reference_solution": "def sum_squares(nums):\n    return sum(n * n for n in nums)\n",
    "tests": [{"name": "basic", "args": [[1, 2, 3]], "expected": 14, "visibility": "public"},
              {"name": "empty", "args": [[]], "expected": 0, "visibility": "hidden"}],
}


def tok(sub, role=None, name=None):
    return jwt.encode({"sub": sub, "email": f"{sub}@x.dev", "aud": "authenticated", "iss": f"{URL}/auth/v1",
                       "exp": int(time.time()) + 600, "app_metadata": {"role": role} if role else {},
                       "user_metadata": {"full_name": name or sub.title()}}, SECRET, algorithm="HS256")


def H(t):
    return {"Authorization": f"Bearer {t}"}


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(auth, "settings", dataclasses.replace(auth.settings, supabase_url=URL, supabase_jwt_secret=SECRET))
    svc = Service(Database(tmp_path / "t.db"), MockProvider())
    svc.ensure_seeded()
    monkeypatch.setattr(main, "service", svc)
    monkeypatch.setattr(main, "db", svc.db)
    return TestClient(main.app), svc


def post_for(c, t):
    sid = c.post("/api/sessions", json={"challenge_id": "merge-intervals"}, headers=H(t)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": GOOD}, headers=H(t))
    c.post(f"/api/sessions/{sid}/run", headers=H(t))
    c.post(f"/api/sessions/{sid}/submit", headers=H(t))
    return c.post("/api/community/posts", json={"session_id": sid}, headers=H(t)).json()["id"]


def bal(c, t):
    return c.get("/api/karma/me", headers=H(t)).json()["balance"]


def test_likes_earn_and_reverse_karma(env):
    c, _ = env
    alice, bob = tok("alice"), tok("bob")
    pid = post_for(c, alice)
    c.post(f"/api/community/posts/{pid}/like", headers=H(alice))      # own like: nothing
    assert bal(c, alice) == 0
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))
    assert bal(c, alice) == karma.LIKE_KARMA
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))        # unlike reverses it
    assert bal(c, alice) == 0
    assert c.get("/api/karma/me", headers=H(alice)).json()["history"][0]["kind"] == "unlike"


def test_gifts_are_transfers_with_limits(env):
    c, svc = env
    alice, bob, carol, ev = tok("alice"), tok("bob"), tok("carol"), tok("ev", "evaluator")
    pid = post_for(c, alice)
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 10}, headers=H(bob)).status_code == 402  # bob has 0
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 4}, headers=H(ev)).status_code == 400
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 101}, headers=H(ev)).status_code == 400
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 50}, headers=H(alice)).status_code == 400  # own post
    r = c.post(f"/api/community/posts/{pid}/gift", json={"amount": 100}, headers=H(ev)).json()   # staff gift is free
    assert r["post_gifts"] == 100 and bal(c, alice) == 100 and bal(c, ev) == 0
    # alice passes karma on: she pays for it
    pid_b = post_for(c, bob)
    c.post(f"/api/community/posts/{pid_b}/gift", json={"amount": 30}, headers=H(alice))
    assert bal(c, alice) == 70 and bal(c, bob) == 30
    assert c.post(f"/api/community/posts/{pid_b}/gift", json={"amount": 80}, headers=H(alice)).status_code == 402
    feed = c.get("/api/community/posts", headers=H(carol)).json()["posts"]
    assert {p["id"]: p["gifts"] for p in feed} == {pid: 100, pid_b: 30}


def test_problem_gate_and_showcase(env):
    c, svc = env
    alice, ev = tok("alice", name="Alice"), tok("ev", "evaluator", name="Eva")
    listing = c.get("/api/problems", headers=H(alice)).json()
    assert listing["can_post"] is False and listing["threshold"] == 500
    seeded = next(p for p in listing["problems"] if p["id"] == "merge-intervals")
    assert seeded["creator"] == {"name": "CodeSavant team", "tag": "admin", "is_you": False}
    assert c.post("/api/problems", json=PROBLEM, headers=H(alice)).status_code == 403

    # evaluators are exempt from the karma requirement
    r = c.post("/api/problems", json=PROBLEM, headers=H(ev))
    assert r.status_code == 200, r.text
    pid = r.json()["challenge"]["id"]
    assert pid.startswith("sum-of-squares-")

    # earn 500 karma (staff gifts) and alice can post
    post = post_for(c, alice)
    for _ in range(5):
        c.post(f"/api/community/posts/{post}/gift", json={"amount": 100}, headers=H(ev))
    assert c.get("/api/problems", headers=H(alice)).json()["can_post"] is True
    bad = {**PROBLEM, "title": "Broken", "reference_solution": "def sum_squares(nums):\n    return 0\n"}
    assert c.post("/api/problems", json=bad, headers=H(alice)).status_code == 400     # reference must pass
    assert c.post("/api/problems", json={**PROBLEM, "title": "Alice squares"}, headers=H(alice)).status_code == 200

    shown = {p["title"]: p["creator"] for p in c.get("/api/problems?creator=user", headers=H(alice)).json()["problems"]}
    assert shown == {"Alice squares": {"name": "Alice", "tag": "user", "is_you": True}}
    ev_tags = {p["creator"]["tag"] for p in c.get("/api/problems?creator=evaluator", headers=H(alice)).json()["problems"]}
    assert ev_tags == {"evaluator"}

    # a community problem is immediately playable, offline mock included
    sid = c.post("/api/sessions", json={"challenge_id": pid}, headers=H(alice)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": "write sum_squares"}, headers=H(alice))
    run = c.post(f"/api/sessions/{sid}/run", headers=H(alice)).json()["run"]
    assert run["public_passed"] == run["public_total"] == 1
