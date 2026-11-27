"""Context Engine: assemble the smallest context that still lets the model do the job.

Layers (each one is counted separately in the token ledger):
  L0 system rules      static, identical for every request  -> provider prefix cache
  L1 challenge         static per challenge                 -> provider prefix cache
  L2 history           older turns as a zero-cost extractive summary (code bodies
                       dropped: the current code is always attached); last turn verbatim
  L3 code              "unchanged since your last reply" / unified diff / full file
  L4 feedback          failing public tests only, first error line, trimmed trace
  L5 request           candidate prompt with re-pasted code replaced by a reference

For every request we also build the *naive* context (full verbatim history incl.
every code version, full code, raw test dump, raw prompt) and record both sizes,
so "tokens saved" is measured, not estimated.

Integrity rules: hidden tests never enter any layer; after bug injection, no
pre-bug code is sent to the model (it would reveal the bug by comparison).
"""
from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass, field

from . import tokens

SYSTEM_RULES = """You are the coding assistant inside a timed coding assessment.
Rules:
1. Write Python 3 only. Implement exactly the requested function signature; no I/O, no prints, no tests in the answer.
2. Reply with the complete updated solution in ONE ```python fenced block, then at most 3 short bullet points explaining what changed.
3. Implement what the candidate asks. If the request is ambiguous, choose the simplest reasonable behaviour and state the assumption in a bullet.
4. You only know the public examples shown here. Never invent or claim knowledge of hidden tests.
5. When asked to debug, find the defect from the evidence given, change as little code as possible and say which line changed.
6. Keep explanations short: the candidate pays for every token you write."""

FENCE_RE = re.compile(r"```(?:python|py)?\s*\n(.*?)```", re.S)


def extract_code(reply: str) -> str | None:
    blocks = FENCE_RE.findall(reply)
    if not blocks:
        return None
    code = blocks[-1].strip("\n") + "\n"
    return code


def strip_code(reply: str, label: str) -> str:
    return FENCE_RE.sub(f"[{label}]", reply).strip()


def challenge_block(ch: dict) -> str:
    examples = [t for t in ch["tests"] if t["visibility"] == "public"]
    ex_lines = [f"- {ch['function_name']}({', '.join(json.dumps(a) for a in t['args'])}) -> {json.dumps(t['expected'])}"
                for t in examples[:4]]
    return (f"Challenge: {ch['title']}\n{ch['statement']}\nSignature: {ch['signature']}\n"
            f"Public examples:\n" + "\n".join(ex_lines))


@dataclass
class Turn:
    n: int
    phase: str
    prompt: str
    reply: str | None
    code_version: int | None  # code version produced by this turn's reply
    pre_bug: bool = False


@dataclass
class ContextInput:
    challenge: dict
    turns: list[Turn]
    current_code: str
    current_version: int
    last_ai_version: int | None
    last_ai_code: str | None
    last_run: dict | None  # public run result (testrunner format)
    phase: str
    prompt: str


@dataclass
class BuiltContext:
    messages: list[dict]
    layers: dict[str, int]
    naive_tokens: int
    sent_estimate: int
    techniques: list[str] = field(default_factory=list)
    dedup_note: str | None = None


def _dedupe_prompt(prompt: str, code: str, last_run: dict | None) -> tuple[str, str | None]:
    """Replace pasted copies of the current code / test output with references."""
    code_lines = {l.strip() for l in code.splitlines() if l.strip()}
    note = None

    def is_code_copy(block: str) -> bool:
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        return len(lines) >= 3 and sum(l in code_lines for l in lines) / len(lines) >= 0.8

    def repl(m: re.Match) -> str:
        nonlocal note
        if is_code_copy(m.group(1)):
            note = "pasted code matched the current code and was replaced by a reference"
            return "[the candidate's current code, attached below]"
        return m.group(0)

    out = FENCE_RE.sub(repl, prompt)
    # unfenced paste: 3+ consecutive lines that all belong to the current code
    result: list[str] = []
    run: list[str] = []
    for l in out.splitlines() + [None]:  # None flushes the last run
        if l is not None and ((l.strip() and l.strip() in code_lines) or (run and not l.strip())):
            run.append(l)
            continue
        if sum(1 for r in run if r.strip()) >= 3:
            result.append("[the candidate's current code, attached below]")
            note = note or "pasted code matched the current code and was replaced by a reference"
        else:
            result.extend(run)
        run = []
        if l is not None:
            result.append(l)
    out = "\n".join(result)
    if last_run and re.search(r"Expected .+, got ", out) and len(out) > 300:
        out = re.sub(r"(Expected .+?, got .+?)(\n|$)", "", out)
        note = (note + "; " if note else "") + "pasted test output dropped (latest results are attached)"
    return out.strip(), note


def _compress_feedback(run: dict | None) -> str:
    if not run:
        return "No tests run yet."
    failing = [r for r in run["results"] if not r["passed"] and r["visibility"] == "public"]
    head = f"Latest public test run: {run['public_passed']}/{run['public_total']} passed."
    if not failing:
        return head
    lines = []
    for r in failing[:4]:
        msg = r["message"].splitlines()
        first = msg[0][:200]
        where = next((l.strip() for l in msg if 'File "solution.py"' in l), "")
        lines.append(f"- FAIL {r['name']}: {first}" + (f" ({where})" if where else ""))
    if len(failing) > 4:
        lines.append(f"- ...and {len(failing) - 4} more failing")
    return head + "\n" + "\n".join(lines)


def _raw_feedback(run: dict | None) -> str:
    if not run:
        return ""
    public = [r for r in run["results"] if r["visibility"] == "public"]
    return "Test results:\n" + json.dumps(public, indent=2)


def _summary(turns: list[Turn]) -> str:
    parts = []
    for t in turns:
        ask = re.sub(r"\s+", " ", FENCE_RE.sub("[code]", t.prompt)).strip()
        ask = ask if len(ask) <= 140 else ask[:137] + "..."
        made = f" -> you produced code v{t.code_version}" if t.code_version else ""
        parts.append(f"{t.n}. ({t.phase}) asked: {ask}{made}")
    return "Earlier turns (summarised):\n" + "\n".join(parts)


def build(ci: ContextInput) -> BuiltContext:
    ch = ci.challenge
    system = SYSTEM_RULES + "\n\n" + challenge_block(ch)
    techniques = ["reusable system instructions (cacheable prefix)"]
    debug = ci.phase == "debug"

    # ---- L2 history
    history_msgs: list[dict] = []
    visible = [t for t in ci.turns if t.reply]
    older, last = visible[:-1], visible[-1:]
    if older:
        history_msgs.append({"role": "user", "content": _summary(older)})
        history_msgs.append({"role": "assistant", "content": "Understood."})
        techniques.append(f"rolling summary of {len(older)} earlier turn(s)")
    last_has_code = False
    for t in last:
        reply = t.reply or ""
        if debug and t.pre_bug:
            reply = strip_code(reply, f"code v{t.code_version} omitted")
        else:
            last_has_code = bool(FENCE_RE.search(reply))
        history_msgs.append({"role": "user", "content": FENCE_RE.sub("[code]", t.prompt)})
        history_msgs.append({"role": "assistant", "content": reply})

    # ---- L3 code
    if (last_has_code and ci.last_ai_version == ci.current_version):
        code_part = f"Current code (v{ci.current_version}): unchanged since your last reply."
        techniques.append("code reference instead of resend")
    elif last_has_code and ci.last_ai_code is not None and not debug:
        diff = "".join(difflib.unified_diff(ci.last_ai_code.splitlines(True), ci.current_code.splitlines(True),
                                            f"v{ci.last_ai_version}", f"v{ci.current_version}", n=1))
        if diff and tokens.count(diff) < tokens.count(ci.current_code):
            code_part = f"Current code (v{ci.current_version}) = your last version with these candidate edits:\n```diff\n{diff}```"
            techniques.append("code sent as diff")
        else:
            code_part = f"Current code (v{ci.current_version}):\n```python\n{ci.current_code}```"
    else:
        code_part = f"Current code (v{ci.current_version}):\n```python\n{ci.current_code}```"

    # ---- L4 feedback, L5 request
    feedback = _compress_feedback(ci.last_run)
    if ci.last_run:
        techniques.append("compressed test feedback")
    prompt, dedup_note = _dedupe_prompt(ci.prompt, ci.current_code, ci.last_run)
    if dedup_note:
        techniques.append("duplicate paste removed")
    final_user = f"{code_part}\n\n{feedback}\n\nCandidate request:\n{prompt}"
    messages = [{"role": "system", "content": system}, *history_msgs, {"role": "user", "content": final_user}]

    layers = {
        "system": tokens.count(SYSTEM_RULES),
        "challenge": tokens.count(challenge_block(ch)),
        "history": sum(tokens.count(m["content"]) for m in history_msgs),
        "code": tokens.count(code_part),
        "feedback": tokens.count(feedback),
        "request": tokens.count(prompt),
    }

    # ---- naive baseline: everything verbatim, every turn, full code, raw results
    naive_msgs = [{"role": "system", "content": system}]
    for t in visible:
        naive_msgs.append({"role": "user", "content": t.prompt})
        naive_msgs.append({"role": "assistant", "content": t.reply or ""})
    naive_msgs.append({"role": "user", "content": f"Current code:\n```python\n{ci.current_code}```\n\n"
                                                   f"{_raw_feedback(ci.last_run)}\n\n{ci.prompt}"})
    return BuiltContext(messages=messages, layers=layers, naive_tokens=tokens.count_messages(naive_msgs),
                        sent_estimate=tokens.count_messages(messages), techniques=techniques, dedup_note=dedup_note)
