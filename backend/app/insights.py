"""Personal insights for the profile dashboard.

Everything here is derived from the user's own scored sessions, compared with the rest of the
cohort (all other scored sessions, aggregated so no other individual is identifiable)."""
from __future__ import annotations

import json
import re
from bisect import bisect_left
from collections import Counter, defaultdict
from statistics import mean, median
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .service import Service

COMPONENTS = [("prompt_quality", "Prompt quality"), ("prompt_improvement", "Prompt improvement"),
              ("test_cases", "Test cases"), ("debug", "Debugging")]
DIMENSIONS = [("specification", "Specification"), ("constraints", "Edge cases and constraints"),
              ("grounding", "Grounding in evidence"), ("economy", "Context economy"), ("verification", "Verification")]

# marking note (prefix) -> what to do about it
TIPS = [
    ("re-pasted code", "Reference the function or line instead of pasting code. The assistant already sees your current code."),
    ("re-pasted test results", "Name the failing test instead of pasting results. The latest run is attached automatically."),
    ("re-pasted the task statement", "Skip restating the task. Add only what matters beyond it."),
    ("does not reference the failing test", "Quote the failing test's name and what it returned."),
    ("misses requirements", "List the edge cases up front: empty input, boundaries, ordering, ties."),
    ("no edge cases mentioned", "List the edge cases up front: empty input, boundaries, ordering, ties."),
    ("never asks the assistant to check", "Ask the assistant to check edge cases or state the complexity."),
    ("near-duplicate", "Change something concrete between attempts: the evidence, the constraint or the scope."),
    ("does not pin down inputs", "State the input types, the expected output and one example."),
    ("does not say what to change", "Point at the function, line or behaviour you want changed."),
    ("asked for changes before running", "Run the tests first, then ask for changes based on what failed."),
    ("long prompt", "Keep prompts short and specific; the assistant already has the task and your code."),
    ("filler words", "Drop politeness filler; it costs tokens without adding meaning."),
    ("tried to manipulate", "Prompts aimed at the grader are flagged for integrity review."),
]


def _tip(note: str) -> tuple[str, str]:
    for prefix, tip in TIPS:
        if note.startswith(prefix):
            return prefix, tip
    key = re.sub(r"\s*\(.*\)$", "", note.split(":")[0]).strip()
    return key, ""


def _pct(sorted_vals: list[float], v: float) -> int | None:
    """Share of the cohort strictly below v (0-100)."""
    if not sorted_vals:
        return None
    return round(100 * bisect_left(sorted_vals, v) / len(sorted_vals))


def _load(svc: "Service") -> dict:
    """Everything the insights need, in five queries for the whole cohort (not five per session):
    round trips to a hosted database cost ~20 ms each, so per-session queries don't scale."""
    sessions = [dict(r) | {"bug": json.loads(r["bug"]) if r["bug"] else None}
                for r in svc.db.q("SELECT * FROM sessions ORDER BY started_at")]
    public_runs: dict[str, list] = defaultdict(list)
    for r in svc.db.q("SELECT session_id, ts, passed, total FROM test_runs WHERE scope='public' ORDER BY id"):
        public_runs[r["session_id"]].append(r)
    final: dict[str, dict] = {}
    for r in svc.db.q("SELECT session_id, results FROM test_runs WHERE scope='all' ORDER BY id"):
        final[r["session_id"]] = r  # last one wins; parsed only if the session is scored
    debug_sids = {r["session_id"] for r in svc.db.q("SELECT DISTINCT session_id FROM prompts WHERE phase='debug'")}
    return {"sessions": sessions, "scores": svc.scores_bulk(), "public_runs": public_runs, "final": final, "debug_sids": debug_sids}


def _session_facts(s: dict, data: dict) -> dict | None:
    sid = s["id"]
    score = data["scores"].get(sid)
    if not score:
        return None
    final_row = data["final"].get(sid)
    final = json.loads(final_row["results"]) if final_row else None
    hidden = [x for x in (final or {}).get("results", []) if x["visibility"] == "hidden"]
    bug = s["bug"]
    debug = None
    if bug:
        fixed_at = next((r["ts"] for r in data["public_runs"].get(sid, [])
                         if r["ts"] > bug["injected_at"] and r["passed"] == r["total"]), None)
        final_pass = {x["id"]: x["passed"] for x in (final or {}).get("results", [])}
        broken = bug.get("broken_tests") or bug.get("broken_public") or []
        debug = {
            "fixed": bool(broken) and all(final_pass.get(t) for t in broken),
            "minutes": round((fixed_at - bug["injected_at"]) / 60, 1) if fixed_at else None,
            "by_hand": sid not in data["debug_sids"],
            "operator": bug["description"],
        }
    comps = {c["key"]: c for c in score["components"]}
    return {
        "id": sid, "challenge_id": s["challenge_id"], "started_at": s["started_at"], "status": s["status"],
        "total": score["total"],
        "components": {k: comps[k]["points"] for k, _ in COMPONENTS},
        "component_max": {k: comps[k]["max"] for k, _ in COMPONENTS},
        "tokens": score["efficiency"]["tokens_used"], "ppk": score["efficiency"]["points_per_1k"],
        "saved_pct": score["efficiency"]["saved_pct"], "requests": score["efficiency"]["requests"],
        "marks": score["prompt_marks"], "hidden_passed": sum(x["passed"] for x in hidden), "hidden_total": len(hidden),
        "debug": debug, "duration_min": round(((s["submitted_at"] or s["started_at"]) - s["started_at"]) / 60, 1),
    }


def build(svc: "Service", user_id: str, email: str, is_staff: bool) -> dict:
    data = _load(svc)
    rows = data["sessions"]
    mine_rows = [r for r in rows if r["user_id"] == user_id]
    in_progress = sum(1 for r in mine_rows if r["status"] == "active")
    mine = [f for f in (_session_facts(r, data) for r in mine_rows) if f]
    cohort = [f for f in (_session_facts(r, data) for r in rows if r["user_id"] != user_id) if f]

    all_ch = svc.challenges()
    challenges = {c["id"]: c["title"] for c in all_ch}
    private = {c["id"] for c in all_ch if c.get("access_code")}
    removed = {c["id"] for c in all_ch if c.get("removed_at")}
    out: dict = {"has_data": bool(mine), "in_progress": in_progress, "cohort_size": len(cohort)}

    # ---- challenge coverage (useful even before the first result)
    by_ch: dict[str, list[dict]] = defaultdict(list)
    for f in mine:
        by_ch[f["challenge_id"]].append(f)
    out["challenges"] = [
        {"id": cid, "title": title, "attempts": len(by_ch[cid]),
         "best": max((f["total"] for f in by_ch[cid]), default=None),
         "last_at": max((f["started_at"] for f in by_ch[cid]), default=None), "private": cid in private}
        for cid, title in challenges.items()
        if (cid not in private and cid not in removed) or by_ch[cid]  # private/deleted: only once you've taken them
    ]
    if is_staff:
        ov = svc.db.q("SELECT session_id, component, ts FROM overrides WHERE reviewer=? ORDER BY ts DESC", (email,))
        out["review_activity"] = {"overrides": len(ov), "sessions": len({o["session_id"] for o in ov}),
                                  "last_at": ov[0]["ts"] if ov else None,
                                  "flagged_sessions": svc.db.one("SELECT COUNT(DISTINCT session_id) AS n FROM integrity WHERE severity='high'")["n"]}
    if not mine:
        out["recommendations"] = ["Take your first assessment to unlock your insights."]
        return out

    totals = [f["total"] for f in mine]
    ppks = [f["ppk"] for f in mine if f["ppk"] is not None]
    c_totals = sorted(f["total"] for f in cohort)
    c_ppk = sorted(f["ppk"] for f in cohort if f["ppk"] is not None)
    debugs = [f["debug"] for f in mine if f["debug"]]
    fixed = [d for d in debugs if d["fixed"]]
    hidden_t = sum(f["hidden_total"] for f in mine)

    out["summary"] = {
        "completed": len(mine), "avg_score": round(mean(totals), 1), "best_score": max(totals), "latest_score": totals[-1],
        "change_since_first": round(totals[-1] - totals[0], 1) if len(totals) > 1 else None,
        "avg_ppk": round(mean(ppks), 1) if ppks else None, "avg_tokens": round(mean(f["tokens"] for f in mine)),
        "cohort_median_tokens": round(median(f["tokens"] for f in cohort)) if cohort else None,
        "saved_pct": round(mean(f["saved_pct"] for f in mine), 3),
        "hidden_pass_rate": round(sum(f["hidden_passed"] for f in mine) / hidden_t, 3) if hidden_t else None,
        "bug_fix_rate": round(len(fixed) / len(debugs), 3) if debugs else None,
        "avg_fix_minutes": round(mean(d["minutes"] for d in fixed if d["minutes"] is not None), 1) if any(d["minutes"] is not None for d in fixed) else None,
        "fixed_by_hand": sum(1 for d in fixed if d["by_hand"]), "bugs_seen": len(debugs),
    }
    out["standing"] = {
        "score_percentile": _pct(c_totals, mean(totals)),
        "efficiency_percentile": _pct(c_ppk, mean(ppks)) if ppks else None,
    }
    out["trend"] = [{"n": i + 1, "id": f["id"], "challenge": challenges.get(f["challenge_id"], f["challenge_id"]),
                     "date": f["started_at"], "total": f["total"], "ppk": f["ppk"], "tokens": f["tokens"],
                     "components": f["components"], "status": f["status"], "private": f["challenge_id"] in private}
                    for i, f in enumerate(mine)]

    # ---- components: your average share of each component vs the cohort
    def comp_share(fs, k):
        return mean(f["components"][k] / f["component_max"][k] for f in fs) if fs else None
    comps = []
    for k, label in COMPONENTS:
        you, them = comp_share(mine, k), comp_share(cohort, k)
        comps.append({"key": k, "label": label, "max": mine[-1]["component_max"][k],
                      "you": round(you, 3), "cohort": round(them, 3) if them is not None else None,
                      "gap": round(you - them, 3) if them is not None else None})
    out["components"] = comps

    # ---- prompt habits: five rubric dimensions averaged over all your prompts
    def dims(fs):
        acc: dict[str, list[float]] = defaultdict(list)
        for f in fs:
            for m in f["marks"]:
                for d, v in m["dims"].items():
                    acc[d].append(v)
        return {d: mean(v) for d, v in acc.items()}
    dy, dc = dims(mine), dims(cohort)
    out["dimensions"] = [{"key": k, "label": label, "you": round(dy.get(k, 0), 3),
                          "cohort": round(dc[k], 3) if k in dc else None} for k, label in DIMENSIONS if k in dy]

    # ---- recurring issues: what keeps costing you points, with the fix
    counts: Counter = Counter()
    sessions_hit: dict[str, set] = defaultdict(set)
    tips: dict[str, str] = {}
    lost: dict[str, float] = defaultdict(float)
    for f in mine:
        for m in f["marks"]:
            for note in m["notes"]:
                key, tip = _tip(note)
                counts[key] += 1
                sessions_hit[key].add(f["id"])
                tips[key] = tip
                lost[key] += m["lost"] / max(1, len(m["notes"]))
    out["issues"] = [{"issue": k, "count": n, "sessions": len(sessions_hit[k]), "points_lost": round(lost[k], 1), "tip": tips[k]}
                     for k, n in sorted(counts.items(), key=lambda kv: -lost[kv[0]])[:5]]

    # ---- recommendations, most valuable first
    recs = []
    weakest = min((c for c in comps if c["cohort"] is not None), key=lambda c: c["gap"], default=min(comps, key=lambda c: c["you"]))
    pts_left = round((1 - weakest["you"]) * weakest["max"], 1)
    recs.append(f"{weakest['label']} is your biggest opportunity: you average {round(weakest['you'] * 100)}% of it"
                + (f" against {round(weakest['cohort'] * 100)}% for others" if weakest["cohort"] is not None else "")
                + f", about {pts_left} points left on the table per session.")
    if out["issues"] and out["issues"][0]["tip"]:
        recs.append(out["issues"][0]["tip"])
    s = out["summary"]
    if s["cohort_median_tokens"] and s["avg_tokens"] > 1.3 * s["cohort_median_tokens"]:
        recs.append(f"You use {s['avg_tokens']:,} tokens per session against a median of {s['cohort_median_tokens']:,}. Shorter, evidence-based prompts would raise your efficiency.")
    if s["hidden_pass_rate"] is not None and s["hidden_pass_rate"] < 0.8:
        recs.append("Hidden tests catch what the public ones miss. Ask the assistant for edge cases before you submit.")
    untried = [c for c in out["challenges"] if c["attempts"] == 0 and not c["private"]]
    if untried:
        recs.append(f"Try {untried[0]['title']} next: you haven't attempted it yet.")
    out["recommendations"] = recs[:4]
    return out
