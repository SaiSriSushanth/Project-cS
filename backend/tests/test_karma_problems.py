import dataclasses
import json
import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app import auth, karma, main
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
def env(db, monkeypatch):
    monkeypatch.setattr(auth, "settings", dataclasses.replace(auth.settings, supabase_url=URL, supabase_jwt_secret=SECRET))
    svc = Service(db, MockProvider())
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
    c, svc = env
    alice, bob = tok("alice"), tok("bob")
    pid = post_for(c, alice)
    base = bal(c, alice)                                              # may include a solve award
    c.post(f"/api/community/posts/{pid}/like", headers=H(alice))      # own like: nothing
    assert bal(c, alice) == base
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))
    assert karma.LIKE_KARMA == 1 and bal(c, alice) == base + 1
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))        # unlike reverses it
    assert bal(c, alice) == base
    assert c.get("/api/karma/me", headers=H(alice)).json()["history"][0]["kind"] == "unlike"


def test_unlike_reverses_what_an_older_like_gave(env):
    """Likes used to be worth 10; withdrawing one of those must take back 10, not the new value of 1."""
    c, svc = env
    alice, bob = tok("alice"), tok("bob")
    pid = post_for(c, alice)
    base = bal(c, alice)
    with svc.db.tx() as tx:
        tx.execute("INSERT INTO post_likes(post_id, user_id, created_at) VALUES (?,?,?)", (pid, "bob", 0))
        tx.execute("INSERT INTO karma_events(user_id, amount, kind, from_user_id, from_name, post_id, created_at) "
                   "VALUES (?,?,?,?,?,?,?)", ("alice", 10, "like", "bob", "Bob", pid, 0))
    assert bal(c, alice) == base + 10
    c.post(f"/api/community/posts/{pid}/like", headers=H(bob))        # bob withdraws the old like
    assert bal(c, alice) == base


def test_solving_a_problem_earns_karma_once(env):
    c, svc = env
    alice, ev = tok("alice"), tok("ev", "admin")
    pid = c.post("/api/problems", json={**PROBLEM, "difficulty": 7}, headers=H(ev)).json()["challenge"]["id"]

    def solve(t, problem=None):
        sid = c.post("/api/sessions", json={"challenge_id": problem or pid}, headers=H(t)).json()["session"]["id"]
        c.post(f"/api/sessions/{sid}/prompt", json={"text": "write sum_squares"}, headers=H(t))
        c.post(f"/api/sessions/{sid}/submit", headers=H(t))   # mock writes the reference: every test passes
        return sid

    solve(alice)
    k = c.get("/api/karma/me", headers=H(alice)).json()
    assert k["balance"] == 70 and k["from_solves"] == 70       # 10 per star of difficulty
    assert k["history"][0]["kind"] == "solve" and k["history"][0]["challenge"] == "Sum of squares"
    solve(alice)                                               # solving again earns nothing
    assert bal(c, alice) == 70
    solve(alice, "sum-of-evens")                               # built-in 1-star problem
    assert bal(c, alice) == 80
    solve(ev)                                                  # nor does solving your own problem
    assert bal(c, ev) == 0

    # a failing submission earns nothing
    bob = tok("bob")
    sid = c.post("/api/sessions", json={"challenge_id": pid}, headers=H(bob)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/submit", headers=H(bob))     # starter code only
    assert bal(c, bob) == 0


def test_delete_problem(env):
    c, svc = env
    alice, bob, admin = tok("alice"), tok("bob"), tok("root", "admin")
    post = post_for(c, alice)                                  # alice earns 500 karma so she can post problems
    for _ in range(5):
        c.post(f"/api/community/posts/{post}/gift", json={"amount": 100}, headers=H(admin))
    unused = c.post("/api/problems", json=PROBLEM, headers=H(alice)).json()["challenge"]["id"]
    used = c.post("/api/problems", json={**PROBLEM, "title": "Squares two"}, headers=H(alice)).json()["challenge"]["id"]
    listed = {p["id"]: p["can_delete"] for p in c.get("/api/problems", headers=H(alice)).json()["problems"]}
    assert listed[unused] is True and listed["merge-intervals"] is False
    assert {p["id"]: p["can_delete"] for p in c.get("/api/problems", headers=H(bob)).json()["problems"]}[unused] is False

    sid = c.post("/api/sessions", json={"challenge_id": used}, headers=H(bob)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/submit", headers=H(bob))

    assert c.delete(f"/api/problems/{unused}", headers=H(bob)).status_code == 403          # not the creator
    assert c.delete("/api/problems/merge-intervals", headers=H(alice)).status_code == 403  # built-in: admins only
    r = c.delete(f"/api/problems/{unused}", headers=H(alice)).json()
    assert r == {"deleted": unused, "kept_for_history": False, "sessions": 0}
    assert not svc.db.one("SELECT id FROM challenges WHERE id=?", (unused,))               # nobody took it: gone

    r = c.delete(f"/api/problems/{used}", headers=H(alice)).json()
    assert r["kept_for_history"] is True and r["sessions"] == 1
    ids = {p["id"] for p in c.get("/api/problems", headers=H(alice)).json()["problems"]}
    assert unused not in ids and used not in ids
    assert used not in {ch["id"] for ch in c.get("/api/challenges", headers=H(admin)).json()}
    assert c.post("/api/sessions", json={"challenge_id": used}, headers=H(bob)).status_code == 404
    assert c.get(f"/api/sessions/{sid}", headers=H(bob)).status_code == 200                # old results still open
    assert c.delete(f"/api/problems/{used}", headers=H(alice)).status_code == 404          # already deleted

    assert c.delete("/api/problems/merge-intervals", headers=H(admin)).status_code == 200  # admins can remove any


def test_difficulty_rating_and_capped_community_karma(env):
    c, svc = env
    alice, bob, admin = tok("alice"), tok("bob"), tok("root", "admin")
    listing = c.get("/api/problems?sort=easiest", headers=H(alice)).json()["problems"]
    assert [p["difficulty"] for p in listing] == sorted(p["difficulty"] for p in listing)
    stars = {p["id"]: p["difficulty"] for p in listing}
    assert stars["sum-of-evens"] == 1 and stars["regex-matching"] == 10 and stars["merge-intervals"] == 5
    assert {p["id"]: p["solve_karma"] for p in listing}["regex-matching"] == 100
    assert c.get("/api/problems?sort=hardest", headers=H(alice)).json()["problems"][0]["difficulty"] == 10

    assert c.post("/api/problems", json={**PROBLEM, "difficulty": 11}, headers=H(admin)).status_code == 400
    assert c.post("/api/problems", json={**PROBLEM, "difficulty": "hard"}, headers=H(admin)).status_code == 400

    # a community problem rated 10 stars by its (non-admin) creator pays at most 5 stars
    post = post_for(c, alice)
    for _ in range(5):
        c.post(f"/api/community/posts/{post}/gift", json={"amount": 100}, headers=H(admin))
    pid = c.post("/api/problems", json={**PROBLEM, "title": "Easy ten", "difficulty": 10}, headers=H(alice)).json()["challenge"]["id"]
    item = next(p for p in c.get("/api/problems", headers=H(bob)).json()["problems"] if p["id"] == pid)
    assert item["difficulty"] == 10 and item["solve_karma"] == 50
    sid = c.post("/api/sessions", json={"challenge_id": pid}, headers=H(bob)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": "write sum_squares"}, headers=H(bob))
    c.post(f"/api/sessions/{sid}/submit", headers=H(bob))
    assert bal(c, bob) == 50


def test_studio_assistant_drafts_a_valid_problem(env):
    c, svc = env
    admin, alice = tok("root", "admin"), tok("alice")
    msgs = [{"role": "user", "content": "A warm-up string problem, 2 stars please"}]
    assert c.post("/api/admin/challenges/draft", json={"messages": msgs}, headers=H(alice)).status_code == 403
    r = c.post("/api/admin/challenges/draft", json={"messages": msgs}, headers=H(admin))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["draft"]["difficulty"] == 2 and d["draft"]["function_name"] == "count_vowels"
    assert d["validation"]["failures"] == [] and d["validation"]["passed"] == d["validation"]["total"] > 0
    assert {t["visibility"] for t in d["draft"]["tests"]} == {"public", "hidden"}
    # the draft saves straight from the studio
    saved = c.put(f"/api/admin/challenges/{d['draft']['id']}", json=d["draft"], headers=H(admin))
    assert saved.status_code == 200, saved.text
    assert c.post("/api/admin/challenges/draft", json={"messages": []}, headers=H(admin)).status_code == 400


def test_draft_validation_reports_wrong_expectations():
    from app import drafting
    ch = drafting.normalize({"title": "Double", "signature": "def double(x: int) -> int",
                             "reference_solution": "def double(x):\n    return x * 2\n",
                             "tests": [{"name": "ok", "args": [2], "expected": 4},
                                       {"name": "wrong", "args": [3], "expected": 7, "visibility": "hidden"}]})
    assert ch["function_name"] == "double" and [t["id"] for t in ch["tests"]] == ["p1", "h1"]
    v = drafting.validate(ch)
    assert v["passed"] == 1 and v["failures"][0]["name"] == "wrong" and "got 6" in v["failures"][0]["message"]
    # structural problems count as failures too, so the repair round fixes them
    only_public = {**ch, "tests": [t for t in ch["tests"] if t["visibility"] == "public"],
                   "known_bug": {"find": "x * 3", "replace": "x", "description": ""}}
    names = {f["name"] for f in drafting.validate(only_public)["failures"]}
    assert names == {"hidden tests", "known_bug"}
    # a follow-up answer that only returns the changed fields keeps everything else from the current draft
    merged = drafting._merged({"title": "Double", "reference_solution": "def double(x):\n    return x * 2\n"},
                              {"difficulty": 8, "reference_solution": "", "title": None})
    assert merged == {"title": "Double", "reference_solution": "def double(x):\n    return x * 2\n", "difficulty": 8}


def test_search_people_and_problems(env):
    c, svc = env
    alice, bob, ev = tok("alice", name="Alice Wong"), tok("bob", name="Bob Stone"), tok("ev", "admin", name="Eva Lind")
    pa, pb = post_for(c, alice), post_for(c, bob)

    def posts(q):
        r = c.get("/api/community/posts", params={"q": q}, headers=H(alice)).json()
        assert r["total"] == len(r["posts"])
        return {p["id"] for p in r["posts"]}

    assert posts("alice") == {pa}                     # by person, case-insensitive
    assert posts("STONE") == {pb}
    assert posts("merge inter") == {pa, pb}           # by problem title
    assert posts("nobody-here") == set()
    assert posts("%") == set() and posts("_") == set()   # wildcards match literally
    assert posts("") == {pa, pb}

    c.post("/api/problems", json=PROBLEM, headers=H(ev))

    def probs(q):
        return {p["title"] for p in c.get("/api/problems", params={"q": q}, headers=H(alice)).json()["problems"]}

    assert probs("squares") == {"Sum of squares"}       # by title
    assert probs("lind") == {"Sum of squares"}          # by creator name
    assert "Merge intervals" in probs("codesavant")    # built-ins are by the CodeSavant team
    assert probs("zzz") == set()


def test_gifts_are_transfers_with_limits(env):
    c, svc = env
    alice, bob, carol, ev = tok("alice"), tok("bob"), tok("carol"), tok("ev", "admin")
    pid = post_for(c, alice)
    pid_b = post_for(c, bob)
    a0, b0 = bal(c, alice), bal(c, bob)                               # solve awards, if the mock solved it
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": b0 + 5}, headers=H(bob)).status_code == 402
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 4}, headers=H(ev)).status_code == 400
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 101}, headers=H(ev)).status_code == 400
    assert c.post(f"/api/community/posts/{pid}/gift", json={"amount": 50}, headers=H(alice)).status_code == 400  # own post
    r = c.post(f"/api/community/posts/{pid}/gift", json={"amount": 100}, headers=H(ev)).json()   # staff gift is free
    assert r["post_gifts"] == 100 and bal(c, alice) == a0 + 100 and bal(c, ev) == 0
    # alice passes karma on: she pays for it
    c.post(f"/api/community/posts/{pid_b}/gift", json={"amount": 30}, headers=H(alice))
    assert bal(c, alice) == a0 + 70 and bal(c, bob) == b0 + 30
    assert c.post(f"/api/community/posts/{pid_b}/gift", json={"amount": a0 + 80}, headers=H(alice)).status_code == 402
    feed = c.get("/api/community/posts", headers=H(carol)).json()["posts"]
    assert {p["id"]: p["gifts"] for p in feed} == {pid: 100, pid_b: 30}


def test_problem_gate_and_showcase(env):
    c, svc = env
    alice, ev = tok("alice", name="Alice"), tok("ev", "admin", name="Eva")
    listing = c.get("/api/problems", headers=H(alice)).json()
    assert listing["can_post"] is False and listing["threshold"] == 500
    seeded = next(p for p in listing["problems"] if p["id"] == "merge-intervals")
    assert seeded["creator"] == {"name": "CodeSavant team", "tag": "admin", "is_you": False}
    assert c.post("/api/problems", json=PROBLEM, headers=H(alice)).status_code == 403

    # admins are exempt from the karma requirement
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
    admin_made = {p["title"]: p["creator"]["tag"] for p in c.get("/api/problems?creator=admin", headers=H(alice)).json()["problems"]}
    assert admin_made.get("Sum of squares") == "admin" and set(admin_made.values()) == {"admin"}
    # problems made by former evaluators are tagged admin
    old = {**svc.challenge(pid), "creator": {"id": "old-ev", "name": "Old Ev", "role": "evaluator"}}
    svc.db.x("UPDATE challenges SET data=? WHERE id=?", (json.dumps(old), pid))
    assert next(p for p in c.get("/api/problems", headers=H(alice)).json()["problems"] if p["id"] == pid)["creator"]["tag"] == "admin"

    # a community problem is immediately playable, offline mock included
    sid = c.post("/api/sessions", json={"challenge_id": pid}, headers=H(alice)).json()["session"]["id"]
    c.post(f"/api/sessions/{sid}/prompt", json={"text": "write sum_squares"}, headers=H(alice))
    run = c.post(f"/api/sessions/{sid}/run", headers=H(alice)).json()["run"]
    assert run["public_passed"] == run["public_total"] == 1
