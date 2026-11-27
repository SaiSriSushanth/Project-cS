"""Run a challenge's tests against code and grade outputs outside the sandbox."""
from __future__ import annotations

import ast
from dataclasses import asdict, dataclass
from typing import Any

from . import sandbox


@dataclass
class TestResult:
    id: str
    name: str
    visibility: str
    weight: float
    passed: bool
    status: str  # pass | fail | error | timeout | not_run | syntax
    message: str
    ms: float | None = None
    expected: Any = None  # only populated for public tests
    actual: Any = None


def syntax_check(code: str) -> str | None:
    try:
        ast.parse(code)
        return None
    except SyntaxError as e:
        return f"SyntaxError on line {e.lineno}: {e.msg}"


def run(code: str, challenge: dict, scope: str = "public") -> dict:
    tests = [t for t in challenge["tests"] if scope == "all" or t["visibility"] == "public"]
    err = syntax_check(code)
    if err:
        results = [TestResult(t["id"], t["name"], t["visibility"], float(t.get("weight", 1)), False, "syntax", err) for t in tests]
        return _pack(results, wall_ms=0, isolation=[], import_error=err)

    ex = sandbox.execute(code, challenge["function_name"], tests)
    results: list[TestResult] = []
    for t in tests:
        o = ex.cases[t["id"]]
        public = t["visibility"] == "public"
        weight = float(t.get("weight", 1))
        if o.status == "ok":
            ok = o.output == t["expected"]
            msg = "Passed" if ok else f"Expected {_short(t['expected'])}, got {_short(o.output)}"
            results.append(TestResult(t["id"], t["name"], t["visibility"], weight, ok, "pass" if ok else "fail",
                                      msg if public else ("Passed" if ok else "Wrong answer"), o.ms,
                                      t["expected"] if public else None, o.output if public else None))
        else:
            msg = o.error or o.status
            if public and o.trace:
                msg = f"{msg}\n{o.trace}"
            results.append(TestResult(t["id"], t["name"], t["visibility"], weight, False, o.status,
                                      msg if public else _hidden_msg(o.status), o.ms))
    return _pack(results, ex.wall_ms, ex.isolation, ex.import_error)


def _hidden_msg(status: str) -> str:
    return {"timeout": "Timed out", "not_run": "Not run"}.get(status, "Raised an error")


def _short(v: Any, n: int = 120) -> str:
    s = repr(v)
    return s if len(s) <= n else s[: n - 3] + "..."


def _pack(results: list[TestResult], wall_ms: float, isolation: list[str], import_error: str | None) -> dict:
    return {
        "results": [asdict(r) for r in results],
        "passed": sum(r.passed for r in results),
        "total": len(results),
        "public_passed": sum(r.passed for r in results if r.visibility == "public"),
        "public_total": sum(r.visibility == "public" for r in results),
        "hidden_passed": sum(r.passed for r in results if r.visibility == "hidden"),
        "hidden_total": sum(r.visibility == "hidden" for r in results),
        "wall_ms": wall_ms,
        "isolation": isolation,
        "import_error": import_error,
    }


def for_candidate(run_result: dict) -> dict:
    """Hidden test names/ids are kept, but inputs, expectations and outputs never leave the server."""
    out = dict(run_result)
    out["results"] = [
        r if r["visibility"] == "public" else {**r, "name": "Hidden test", "expected": None, "actual": None}
        for r in run_result["results"]
    ]
    return out
