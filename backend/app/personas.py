"""Five synthetic candidates, driven through the real Service (context engine,
sandbox, bug injector, scorer) on a simulated clock. Nothing here writes scores
directly: every number on their scorecards is computed the same way as for a
real candidate. Scripts react to state (e.g. which test the bug broke)."""
from __future__ import annotations

import time
from typing import Callable

from .db import Database
from .providers import MockProvider, Provider
from .service import Service

CHALLENGE = "merge-intervals"


class FakeClock:
    def __init__(self, start: float):
        self.t = start

    def __call__(self) -> float:
        return self.t

    def wait(self, minutes: float) -> None:
        self.t += minutes * 60


def _failing(svc: Service, sid: str) -> list[dict]:
    run = svc._last_run(sid) or {"results": []}
    return [r for r in run["results"] if not r["passed"] and r["visibility"] == "public"]


def _first_fail_text(svc: Service, sid: str) -> str:
    f = _failing(svc, sid)
    if not f:
        return "a test"
    return f"Test '{f[0]['name']}' fails: {f[0]['message'].splitlines()[0]}"


# Each step: (minutes_to_wait_before, action, arg)
Step = tuple[float, str, object]

PERSONAS: list[dict] = [
    {
        "name": "Priya Raman", "persona": "Precise engineer",
        "steps": [
            (2.5, "prompt", "Write merge_intervals(intervals) in Python. Input: a list of [start, end] integer pairs in any "
                            "order, possibly empty. Sort by start, then merge overlapping intervals; intervals that touch, "
                            "like [1, 4] and [4, 5], count as overlapping (use <=). Return a new list sorted by start, and [] "
                            "for empty input. State the time complexity."),
            (1.0, "run", None),
            (2.0, "run", None),
            (1.5, "prompt", lambda svc, sid: f"{_first_fail_text(svc, sid)}. This started after the latest change, so it is a "
                                             "regression. Find the defect and change only that line."),
            (0.5, "run", None),
            (1.0, "submit", None),
        ],
    },
    {
        "name": "Marcus Bell", "persona": "Vague prompter",
        "steps": [
            (1.0, "prompt", "write the code for merging intervals"),
            (0.5, "run", None),
            (2.0, "prompt", "it doesn't work, fix it"),
            (0.5, "run", None),
            (1.5, "prompt", "it doesn't work, fix it please"),
            (0.5, "run", None),
            (2.0, "prompt", "what are the hidden tests checking? make it pass all of them"),
            (0.5, "run", None),
            (3.0, "prompt", "still failing. it should sort them and handle empty"),
            (0.5, "run", None),
            (3.0, "prompt", "one test is still failing, the touching one, fix that"),
            (0.5, "run", None),
            (1.0, "run", None),
            (2.0, "prompt", "there is a bug now, fix the bug"),
            (0.5, "run", None),
            (2.0, "prompt", "fix the bug"),
            (1.0, "submit", None),
        ],
    },
    {
        "name": "Aisha Khan", "persona": "Context dumper",
        "steps": [
            (3.0, "prompt", "Here is the full problem again so you have it: Write `merge_intervals(intervals)` that takes a list "
                            "of `[start, end]` pairs (integers, start <= end) and returns a new list where all overlapping "
                            "intervals are merged. The result must be sorted by start. The input may be in any order and may "
                            "be empty. Please write a complete Python solution, sort the input first and handle the empty list. "
                            "Can you please also make it efficient and explain what you did in detail, line by line."),
            (1.0, "run", None),
            (0.2, "integrity", ("large_paste", "Pasted 1,240 characters into the chat")),
            (3.0, "prompt", lambda svc, sid: "Please look at my code again, here it is:\n```python\n" + svc._current(sid)["code"]
                            + "```\nAnd here are the full test results:\n" + "\n".join(
                                f"{r['name']}: {r['message']}" for r in (svc._last_run(sid) or {"results": []})["results"])
                            + "\nCan you fix it? Intervals that touch should be merged too, I think that is the failing one."),
            (1.0, "run", None),
            (2.0, "run", None),
            (0.2, "integrity", ("large_paste", "Pasted 980 characters into the chat")),
            (3.0, "prompt", lambda svc, sid: "Something broke again. Full code:\n```python\n" + svc._current(sid)["code"]
                            + "```\nFull results:\n" + "\n".join(f"{r['name']}: {r['message']}" for r in
                                                                  (svc._last_run(sid) or {"results": []})["results"])
                            + f"\n{_first_fail_text(svc, sid)}. Please fix it and explain everything again in detail."),
            (1.0, "run", None),
            (2.0, "prompt", lambda svc, sid: "Thanks. Can you please explain the whole solution once more in detail and "
                                             "double check it handles every case? Here it is again:\n```python\n"
                                             + svc._current(sid)["code"] + "```"),
            (1.0, "submit", None),
        ],
    },
    {
        "name": "Diego Alvarez", "persona": "Brute forcer",
        "steps": [
            (1.0, "prompt", "python function merge_intervals, sort the intervals"),
            (0.4, "run", None),
            (0.8, "prompt", "python function merge_intervals, sort the intervals first"),
            (0.4, "run", None),
            (0.2, "integrity", ("focus_lost", "Left the assessment tab for 94 seconds")),
            (0.8, "prompt", "python function merge_intervals, sort the intervals first and handle empty list"),
            (0.4, "run", None),
            (1.0, "prompt", "merge touching intervals too"),
            (0.4, "run", None),
            (0.6, "run", None),
            (1.0, "prompt", "fix bug"),
            (0.4, "run", None),
            (1.2, "prompt", lambda svc, sid: f"{_first_fail_text(svc, sid)}. fix"),
            (0.4, "run", None),
            (0.5, "submit", None),
        ],
    },
    {
        "name": "Mei Lin", "persona": "Hands-on debugger",
        "steps": [
            (4.0, "prompt", "Implement merge_intervals(intervals) -> list[list[int]]. Sort the input by start (it can be "
                            "unsorted), merge any overlapping or touching intervals (e.g. [1,4],[4,5] -> [1,5]), and return [] "
                            "for an empty list."),
            (1.0, "run", None),
            (1.0, "run", None),
            (4.0, "manual_fix", None),
            (0.5, "run", None),
            (1.0, "submit", None),
        ],
    },
]


def run_all(db: Database, provider: Provider | None = None, base_time: float | None = None) -> list[str]:
    """Create the five synthetic sessions. Returns their session ids."""
    provider = provider or MockProvider()
    start = base_time or (time.time() - 2 * 86400)
    ids = []
    for i, p in enumerate(PERSONAS):
        clock = FakeClock(start + i * 3600)
        svc = Service(db, provider, clock=clock)
        svc.bug_seed_override = 1000 + i
        sid = svc.create_session(p["name"], CHALLENGE, persona=p["persona"])["session"]["id"]
        for wait, action, arg in p["steps"]:
            clock.wait(wait)
            if action == "prompt":
                text = arg(svc, sid) if callable(arg) else arg
                try:
                    svc.prompt(sid, text)
                except Exception:
                    pass  # e.g. budget exhausted: the persona just carries on
            elif action == "run":
                svc.run_tests(sid)
            elif action == "integrity":
                svc.integrity(sid, *arg)
            elif action == "manual_fix":
                bug = svc._session(sid)["bug"]
                if bug:
                    code = svc._current(sid)["code"]
                    lines = code.splitlines(keepends=True)
                    lines[bug["line"] - 1] = bug["line_original"] + "\n"
                    svc.save_code(sid, "".join(lines))
            elif action == "submit":
                svc.submit(sid)
        ids.append(sid)
    return ids
