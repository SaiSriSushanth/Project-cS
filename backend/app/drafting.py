"""Studio assistant: turns a plain-language description into a complete challenge draft.

The model returns JSON (statement, signature, tests, reference solution, difficulty, ...). The reference is
then run against its own tests in the sandbox; if anything fails, the model gets one chance to repair the
draft. The admin always reviews the draft in the studio form, and saving validates it again.
"""
from __future__ import annotations

import ast
import json
import re
from typing import TYPE_CHECKING, Any

from . import testrunner
from .seed import DEFAULT_RUBRIC
from .service import ServiceError, parse_difficulty

if TYPE_CHECKING:
    from .service import Service

MAX_TURNS = 20
MAX_CHARS = 4000

SYSTEM = """You help an admin of a coding-assessment platform write coding challenges. Candidates solve each
challenge by prompting an AI assistant to write a single Python 3 function, so every challenge is one pure
function: no input(), no printing, no files, no network, no randomness.

Reply with ONE JSON object and nothing else:
{
  "reply": "1-3 sentences to the admin: what you drafted or changed, and at most one question if the request was ambiguous",
  "challenge": {
    "title": "short title, max 60 characters",
    "summary": "one line, max 140 characters",
    "statement": "what the candidate must build: inputs, outputs, edge cases and rules. Name the function in backticks.",
    "function_name": "lowercase_snake_case",
    "signature": "def function_name(arg: type, ...) -> type",
    "difficulty": 1-10,
    "time_limit_min": 15-90,
    "token_budget": 5000-20000,
    "tests": [{"name": "what it checks", "args": [ ...positional arguments... ], "expected": <value>, "visibility": "public" | "hidden"}],
    "reference_solution": "a complete, correct Python function",
    "known_bug": {"find": "exact substring of reference_solution", "replace": "a small change", "description": "what that breaks"}
  }
}

Rules:
- Difficulty: 1-3 warm-ups (loops, strings), 4-5 medium (sorting, hashing, parsing), 6-7 hard (sliding windows,
  dynamic programming basics), 8-9 expert (advanced dynamic programming, graphs, parsers), 10 hardest.
  Scale time_limit_min and token_budget with difficulty.
- Tests: 3-5 public tests showing the main behaviour, and 3-6 hidden tests for edge cases the statement mentions
  (empty input, negatives, ties, large input...). Every hidden case must follow from the statement.
- args is the JSON list of positional arguments, e.g. a function taking one list gets [[1, 2, 3]].
- You MUST include hidden tests: at least 3 with "visibility": "hidden".
- args and expected must be plain JSON: lists not tuples or sets, no floats unless the statement says how they're rounded.
- expected must be exactly what reference_solution returns. Work each one out carefully.
- Keep every test small enough to write out literally and verify by hand (at most about 30 elements). For a
  "large input" test use a regular pattern you can still count exactly; never promise a test you can't write.
- Use built-in type hints (list[int], dict[str, int]); never typing.List or other imports in the signature.
- known_bug.find must appear verbatim in reference_solution, and replacing it must make a public test fail.
- If the admin's message refers to the current draft, change only what they asked for and keep the rest, but
  always return the COMPLETE challenge object, including the unchanged reference_solution and every test.
"""

MOCK_NOTE = "Offline mode: the mock assistant drafts a sample problem. Set OPENAI_API_KEY to get real drafts from your description."


def _clean_messages(messages: Any) -> list[dict]:
    if not isinstance(messages, list) or not messages:
        raise ServiceError("Describe the problem you want")
    out = []
    for m in messages[-MAX_TURNS:]:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant") or not isinstance(m.get("content"), str):
            raise ServiceError("Each message needs a role (user or assistant) and text")
        text = m["content"].strip()
        if not text:
            continue
        out.append({"role": m["role"], "content": text[:MAX_CHARS]})
    if not out or out[-1]["role"] != "user":
        raise ServiceError("The last message must be your request")
    return out


def _slug(title: str) -> str:
    return (re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40].strip("-")) or "new-challenge"


def normalize(raw: dict) -> dict:
    """Coerce the model's JSON into the studio's challenge shape (missing fields get sensible defaults)."""
    if not isinstance(raw, dict):
        raise ServiceError("The assistant returned something that isn't a challenge; try rephrasing")
    signature = str(raw.get("signature") or "").strip().rstrip(":")
    fn = str(raw.get("function_name") or "").strip()
    try:
        node = ast.parse(signature + ": pass").body[0]
        fn = node.name  # the signature is the source of truth for the name
    except (SyntaxError, IndexError, AttributeError):
        pass
    tests, n_pub, n_hid = [], 0, 0
    for t in raw.get("tests") or []:
        if not isinstance(t, dict) or not isinstance(t.get("args"), list) or "expected" not in t:
            continue
        hidden = t.get("visibility") == "hidden"
        n_hid, n_pub = (n_hid + 1, n_pub) if hidden else (n_hid, n_pub + 1)
        tests.append({"id": f"h{n_hid}" if hidden else f"p{n_pub}", "name": str(t.get("name") or "test")[:80],
                      "args": t["args"], "expected": t["expected"],
                      "visibility": "hidden" if hidden else "public", "weight": 1})
    kb = raw.get("known_bug") if isinstance(raw.get("known_bug"), dict) else {}
    try:
        difficulty = parse_difficulty(raw.get("difficulty"))
    except ServiceError:
        difficulty = 3

    def num(key, lo, hi, default):
        try:
            return max(lo, min(hi, int(raw.get(key) or default)))
        except (TypeError, ValueError):
            return default

    title = str(raw.get("title") or "New challenge").strip()[:80]
    return {
        "id": _slug(title), "title": title, "summary": str(raw.get("summary") or "").strip()[:200],
        "statement": str(raw.get("statement") or "").strip()[:4000], "function_name": fn, "signature": signature,
        "language": "python", "supported_languages": ["python"], "difficulty": difficulty,
        "time_limit_min": num("time_limit_min", 5, 240, 40), "token_budget": num("token_budget", 1000, 50000, 10000),
        "rubric": dict(DEFAULT_RUBRIC), "tests": tests,
        "reference_solution": str(raw.get("reference_solution") or "").strip() + "\n",
        "known_bug": {"find": str(kb.get("find") or ""), "replace": str(kb.get("replace") or ""),
                      "description": str(kb.get("description") or "")},
    }


def validate(ch: dict) -> dict:
    if not ch["tests"]:
        return {"passed": 0, "total": 0, "failures": [{"name": "tests", "message": "The draft has no tests"}]}
    # run every test as public: candidates never see hidden-test details, but the author may
    visible = {**ch, "tests": [{**t, "visibility": "public"} for t in ch["tests"]]}
    run = testrunner.run(ch["reference_solution"], visible, "all")
    failures = []
    for t, r in zip(ch["tests"], run["results"]):
        if not r["passed"]:
            failures.append({"name": t["name"], "message": (r.get("message") or "failed")[:400],
                             "args": json.dumps(t["args"])[:200]})
    if run.get("import_error"):
        failures.insert(0, {"name": "reference solution", "message": run["import_error"][:400], "args": ""})
    # structure the platform relies on
    if not any(t["visibility"] == "hidden" for t in ch["tests"]):
        failures.append({"name": "hidden tests", "message": "There are no hidden tests; add at least 3 edge cases with visibility hidden", "args": ""})
    if not any(t["visibility"] == "public" for t in ch["tests"]):
        failures.append({"name": "public tests", "message": "There are no public tests", "args": ""})
    kb = ch.get("known_bug") or {}
    if kb.get("find") and kb["find"] not in ch["reference_solution"]:
        failures.append({"name": "known_bug", "message": "known_bug.find does not appear in reference_solution", "args": ""})
    return {"passed": run["passed"], "total": run["total"], "failures": failures}


MAX_REPAIRS = 2


def _actual(failures: list[dict]) -> str:
    return "\n".join(f"- {f['name']}: " + (f"args {f['args']}; " if f["args"] else "") + f["message"] for f in failures)


DRAFT_FIELDS = ("title", "summary", "statement", "function_name", "signature", "difficulty", "time_limit_min",
                "token_budget", "tests", "reference_solution", "known_bug")


def _merged(base: dict, raw: Any) -> dict:
    """The model's challenge on top of the current draft: fields it left out (or blank) keep their value."""
    raw = raw if isinstance(raw, dict) else {}
    return {**base, **{k: v for k, v in raw.items() if v not in (None, "", [], {})}}


def draft(svc: "Service", messages: Any, current: dict | None = None) -> dict:
    convo = _clean_messages(messages)
    prompt = [{"role": "system", "content": SYSTEM}]
    base: dict = {}
    if current:
        base = {k: current.get(k) for k in DRAFT_FIELDS if current.get(k) not in (None, "", [], {})}
        prompt.append({"role": "system", "content": "Current draft in the studio form:\n" + json.dumps(base)[:12000]})
    prompt += convo

    obj, res = svc.provider.draft(prompt)
    if not obj:
        raise ServiceError("The assistant couldn't produce a draft. Try again or describe it differently.", 502)
    ch = normalize(_merged(base, obj.get("challenge")))
    check = validate(ch)
    tokens = (res.prompt_tokens + res.output_tokens) if res else 0
    repaired = False
    for _ in range(MAX_REPAIRS):
        if not check["failures"] or svc.provider.name == "mock":
            break
        fix = prompt + [{"role": "assistant", "content": json.dumps(obj)},
                        {"role": "user", "content": "I checked your draft by running reference_solution against your tests. "
                         "Problems:\n" + _actual(check["failures"]) + "\nFix them: correct the reference solution or the "
                         "expected values so they agree with the statement (if a test is too big to get exactly right, "
                         "replace it with a smaller one). Keep the same problem. Reply with the full JSON object again."}]
        obj2, res2 = svc.provider.draft(fix)
        if not obj2:
            break
        tokens += (res2.prompt_tokens + res2.output_tokens) if res2 else 0
        try:
            ch2 = normalize(_merged(base, obj2.get("challenge")))
        except ServiceError:
            break
        check2 = validate(ch2)
        if len(check2["failures"]) > len(check["failures"]):
            break  # got worse: keep the better draft
        obj, ch, check, repaired = {**obj2, "reply": obj.get("reply") or obj2.get("reply")}, ch2, check2, True
    reply = str(obj.get("reply") or "Here's a draft.").strip()[:1000]
    if svc.provider.name == "mock":
        reply = f"{reply} {MOCK_NOTE}"
    return {"reply": reply, "draft": ch, "validation": check, "repaired": repaired, "tokens": tokens,
            "model": res.model if res else svc.provider.model}
