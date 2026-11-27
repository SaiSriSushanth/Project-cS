import pytest

from app import insights, personas
from app.db import Database
from app.providers import MockProvider
from app.service import Service

VAGUE = "write merge intervals code"
GOOD = ("Write merge_intervals(intervals). Input is a list of [start, end] pairs in any order, possibly empty. "
        "Sort by start, merge overlapping ones, touching intervals like [1,4] and [4,5] merge. Return [] for empty. Verify edge cases.")


@pytest.fixture
def svc(tmp_path):
    clock = personas.FakeClock(1_800_000_000)
    s = Service(Database(tmp_path / "t.db"), MockProvider(), clock=clock)
    s.ensure_seeded()
    s.clock_obj = clock
    personas.run_all(s.db, base_time=1_700_000_000)  # cohort
    return s


def play(svc, uid, prompt):
    sid = svc.create_session("Me", "merge-intervals", user_id=uid)["session"]["id"]
    svc.prompt(sid, prompt)
    svc.run_tests(sid)
    svc.clock_obj.wait(2)
    return sid, svc.submit(sid)


def test_empty_profile_points_to_first_assessment(svc):
    out = insights.build(svc, "nobody", "n@x.dev", False)
    assert out["has_data"] is False
    assert len(out["challenges"]) == 3 and all(c["attempts"] == 0 for c in out["challenges"])
    assert "first assessment" in out["recommendations"][0]


def test_insights_from_own_sessions_only(svc):
    play(svc, "u1", VAGUE)
    play(svc, "u1", GOOD)
    out = insights.build(svc, "u1", "u1@x.dev", False)
    s = out["summary"]
    assert s["completed"] == 2 and out["cohort_size"] == 5
    assert [t["n"] for t in out["trend"]] == [1, 2]
    assert s["change_since_first"] == round(out["trend"][1]["total"] - out["trend"][0]["total"], 1)
    assert s["change_since_first"] > 0  # the precise prompt scored better
    assert {c["key"] for c in out["components"]} == {"prompt_quality", "prompt_improvement", "test_cases", "debug"}
    assert all(0 <= c["you"] <= 1 and c["cohort"] is not None for c in out["components"])
    assert 0 <= out["standing"]["score_percentile"] <= 100
    assert out["issues"] and all(i["count"] >= 1 for i in out["issues"])
    assert any("biggest opportunity" in r for r in out["recommendations"])
    merge = next(c for c in out["challenges"] if c["id"] == "merge-intervals")
    assert merge["attempts"] == 2 and merge["best"] == max(t["total"] for t in out["trend"])
    assert "review_activity" not in out


def test_staff_sees_review_activity(svc):
    sid, _ = play(svc, "u2", GOOD)
    svc.override(sid, "debug", 10, "Checked the fix by hand", "eva@x.dev")
    out = insights.build(svc, "eva", "eva@x.dev", True)
    assert out["review_activity"]["overrides"] == 1 and out["review_activity"]["sessions"] == 1
