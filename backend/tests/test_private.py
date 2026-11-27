import dataclasses
import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app import auth, main
from app.db import Database
from app.providers import MockProvider
from app.service import Service

URL = "https://test-project.supabase.co"
SECRET = "test-secret-at-least-32-bytes-long!!"
PROBLEM = {
    "title": "Hire round 2", "statement": "Write `double(n)` returning n * 2.", "function_name": "double",
    "signature": "def double(n: int) -> int", "reference_solution": "def double(n):\n    return n * 2\n",
    "tests": [{"name": "basic", "args": [2], "expected": 4}, {"name": "zero", "args": [0], "expected": 0, "visibility": "hidden"}],
}


def tok(sub, role=None):
    return jwt.encode({"sub": sub, "email": f"{sub}@x.dev", "aud": "authenticated", "iss": f"{URL}/auth/v1",
                       "exp": int(time.time()) + 600, "app_metadata": {"role": role} if role else {},
                       "user_metadata": {"full_name": sub.title()}}, SECRET, algorithm="HS256")


def H(t):
    return {"Authorization": f"Bearer {t}"}


@pytest.fixture
def c(tmp_path, monkeypatch):
    monkeypatch.setattr(auth, "settings", dataclasses.replace(auth.settings, supabase_url=URL, supabase_jwt_secret=SECRET))
    svc = Service(Database(tmp_path / "t.db"), MockProvider())
    svc.ensure_seeded()
    monkeypatch.setattr(main, "service", svc)
    monkeypatch.setattr(main, "db", svc.db)
    return TestClient(main.app)


def test_private_problem_lifecycle(c):
    ev, alice = tok("ev", "evaluator"), tok("alice")
    r = c.post("/api/problems", json={**PROBLEM, "access_code": "hire-2026"}, headers=H(ev))
    assert r.status_code == 200, r.text
    cid = r.json()["challenge"]["id"]

    # hidden from candidates everywhere, visible to staff with its code
    assert cid not in [x["id"] for x in c.get("/api/challenges", headers=H(alice)).json()]
    assert cid not in [p["id"] for p in c.get("/api/problems", headers=H(alice)).json()["problems"]]
    staff = {p["id"]: p for p in c.get("/api/problems", headers=H(ev)).json()["problems"]}
    assert staff[cid]["private"] is True and staff[cid]["access_code"] == "HIRE-2026"
    assert c.post("/api/sessions", json={"challenge_id": cid}, headers=H(alice)).status_code == 404

    # codes are unique and case-insensitive
    assert c.post("/api/problems", json={**PROBLEM, "title": "Copy", "access_code": "HIRE-2026"}, headers=H(ev)).status_code == 409
    assert c.post("/api/sessions/by-code", json={"code": "nope-nope"}, headers=H(alice)).status_code == 404
    s = c.post("/api/sessions/by-code", json={"code": " hire-2026 "}, headers=H(alice))
    assert s.status_code == 200 and s.json()["challenge"]["id"] == cid
    sid = s.json()["session"]["id"]

    # finished, but never shareable
    c.post(f"/api/sessions/{sid}/prompt", json={"text": "write double"}, headers=H(alice))
    c.post(f"/api/sessions/{sid}/submit", headers=H(alice))
    assert sid not in [p["session_id"] for p in c.get("/api/community/publishable", headers=H(alice)).json()]
    assert c.post("/api/community/posts", json={"session_id": sid}, headers=H(alice)).status_code == 403
    me = c.get("/api/me/insights", headers=H(alice)).json()
    assert me["trend"][0]["private"] is True
    assert next(x for x in me["challenges"] if x["id"] == cid)["private"] is True  # shows only because she took it
    assert c.get(f"/api/review/{sid}", headers=H(alice)).json()["challenge_private"] is True


def test_candidates_cannot_set_codes(c):
    ev = tok("ev", "evaluator")
    pid = None
    # give a candidate 500 karma via staff gifts on a shared post, then try to post a coded problem
    bob = tok("bob")
    sid = c.post("/api/sessions", json={"challenge_id": "merge-intervals"}, headers=H(bob)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": "write merge intervals, sort them, handle empty"}, headers=H(bob))
    c.post(f"/api/sessions/{sid}/submit", headers=H(bob))
    pid = c.post("/api/community/posts", json={"session_id": sid}, headers=H(bob)).json()["id"]
    for _ in range(5):
        c.post(f"/api/community/posts/{pid}/gift", json={"amount": 100}, headers=H(ev))
    r = c.post("/api/problems", json={**PROBLEM, "title": "Bob's", "access_code": "BOB-SECRET"}, headers=H(bob))
    assert r.status_code == 200
    listed = {p["title"]: p for p in c.get("/api/problems", headers=H(bob)).json()["problems"]}
    assert listed["Bob's"]["private"] is False  # code ignored for non-staff: the problem stays public
