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
GOOD = ("Write merge_intervals(intervals): list of [start, end] pairs in any order, possibly empty. Sort by start, "
        "merge overlapping and touching intervals like [1,4],[4,5]. Return [] for empty. Check edge cases.")


def tok(sub, role=None, name="User"):
    return jwt.encode({"sub": sub, "email": f"{sub}@x.dev", "aud": "authenticated", "iss": f"{URL}/auth/v1",
                       "exp": int(time.time()) + 600, "app_metadata": {"role": role} if role else {},
                       "user_metadata": {"full_name": name}}, SECRET, algorithm="HS256")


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


def finished(c, t, submit=True):
    sid = c.post("/api/sessions", json={"challenge_id": "merge-intervals"}, headers=H(t)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": GOOD}, headers=H(t))
    c.post(f"/api/sessions/{sid}/run", headers=H(t))
    if submit:
        c.post(f"/api/sessions/{sid}/submit", headers=H(t))
    return sid


def test_publish_rules(c):
    alice, bob = tok("alice", name="Alice"), tok("bob", name="Bob")
    active = finished(c, alice, submit=False)
    assert c.post("/api/community/posts", json={"session_id": active}, headers=H(alice)).status_code == 409
    sid = finished(c, alice)
    assert c.post("/api/community/posts", json={"session_id": sid}, headers=H(bob)).status_code == 403
    pub = c.get("/api/community/publishable", headers=H(alice)).json()
    assert [p["session_id"] for p in pub] == [sid] and pub[0]["posted"] is False
    r = c.post("/api/community/posts", json={"session_id": sid, "caption": "First try at this one"}, headers=H(alice))
    assert r.status_code == 200
    post = r.json()
    assert post["author_name"] == "Alice" and post["caption"] == "First try at this one" and post["mine"]
    assert c.post("/api/community/posts", json={"session_id": sid}, headers=H(alice)).status_code == 409
    assert c.get("/api/community/publishable", headers=H(alice)).json()[0]["posted"] is True
    assert c.get("/api/community/mine", headers=H(alice)).json() == {sid: post["id"]}
    # what is public: conversation and final code, never hidden tests
    p = post["payload"]
    assert p["conversation"][0]["prompt"] == GOOD and p["final_code"].startswith("def merge_intervals")
    text = r.text
    assert "fully contained interval" not in text and "integrity" not in p


def test_feed_likes_comments_and_moderation(c):
    alice, bob, mod = tok("alice", name="Alice"), tok("bob", name="Bob"), tok("mod", "evaluator", name="Mod")
    pid = c.post("/api/community/posts", json={"session_id": finished(c, alice)}, headers=H(alice)).json()["id"]
    feed = c.get("/api/community/posts", headers=H(bob)).json()
    assert feed["total"] == 1 and feed["posts"][0]["likes"] == 0 and not feed["posts"][0]["mine"]

    assert c.post(f"/api/community/posts/{pid}/like", headers=H(bob)).json() == {"liked": True, "likes": 1}
    assert c.post(f"/api/community/posts/{pid}/like", headers=H(bob)).json() == {"liked": False, "likes": 0}
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))
    assert c.get("/api/community/posts?sort=top", headers=H(bob)).json()["posts"][0]["liked"] is True

    assert c.post(f"/api/community/posts/{pid}/comments", json={"body": "   "}, headers=H(bob)).status_code == 400
    post = c.post(f"/api/community/posts/{pid}/comments", json={"body": "Nice grounding in prompt 2"}, headers=H(bob)).json()
    cid = post["comments_list"][0]["id"]
    assert post["comments"] == 1 and post["comments_list"][0]["author_name"] == "Bob"
    assert c.delete(f"/api/community/comments/{cid}", headers=H(alice)).status_code == 403  # not hers
    assert c.delete(f"/api/community/comments/{cid}", headers=H(mod)).status_code == 200    # moderator can

    assert c.delete(f"/api/community/posts/{pid}", headers=H(bob)).status_code == 403
    assert c.delete(f"/api/community/posts/{pid}", headers=H(alice)).status_code == 200
    assert c.get(f"/api/community/posts/{pid}", headers=H(bob)).status_code == 404
    assert c.get("/api/community/posts", headers=H(bob)).json()["total"] == 0


def test_requires_login(c):
    assert c.get("/api/community/posts").status_code == 401
