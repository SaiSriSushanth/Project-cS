"""Prompt-efficiency guidance shown live in the candidate's token meter."""
from __future__ import annotations

import difflib
import re

from . import context, tokens

FILLER = [
    r"\bcan you please\b", r"\bcould you please\b", r"\bcan you\b", r"\bcould you\b", r"\bplease\b",
    r"\bi want you to\b", r"\bi would like you to\b", r"\bi need you to\b", r"\bkindly\b",
    r"\bjust\b", r"\bbasically\b", r"\bactually\b", r"\breally\b", r"\bthank you\b", r"\bthanks\b",
    r"\bfor me\b", r"\bif possible\b", r"\bas you know\b",
]
WHOLE_REWRITE = re.compile(r"\b(rewrite|redo|start over|from scratch|whole thing|entire (code|solution|program))\b", re.I)


def compress(prompt: str, code: str) -> str:
    """Rules-based compression: drop politeness filler and re-pasted code. Meaning is kept."""
    out, _ = context._dedupe_prompt(prompt, code, None)
    for pat in FILLER:
        out = re.sub(pat, "", out, flags=re.I)
    out = re.sub(r"[ \t]{2,}", " ", out)
    out = re.sub(r"\n{3,}", "\n\n", out)
    out = re.sub(r"\s+([,.?!])", r"\1", out).strip(" ,")
    return out[:1].upper() + out[1:] if out else out


def analyse(draft: str, *, code: str, previous_prompts: list[str], last_run: dict | None,
            phase: str, remaining: int, statement: str = "") -> dict:
    from .scoring import restates_statement

    hints: list[dict] = []
    t = draft.strip()
    n_tokens = tokens.count(t)
    words = len(t.split())

    if statement and restates_statement(t, statement):
        hints.append({"id": "statement", "severity": "high",
                      "text": "The assistant already has the task statement. Say only what matters beyond it.",
                      "saving": tokens.count(statement)})

    _, dedup = context._dedupe_prompt(t, code, last_run)
    if dedup and "code" in dedup:
        pasted = sum(tokens.count(b) for b in context.FENCE_RE.findall(t)) or n_tokens // 2
        hints.append({"id": "paste", "severity": "high",
                      "text": "You pasted code the assistant already has. Name the function or line instead.",
                      "saving": pasted})
    if previous_prompts:
        ratio = difflib.SequenceMatcher(None, previous_prompts[-1].lower(), t.lower()).ratio()
        if ratio > 0.85 and words > 3:
            hints.append({"id": "repeat", "severity": "warn",
                          "text": "This is almost the same as your last prompt. Say what changed or which test still fails.",
                          "saving": 0})
    failing = [r for r in (last_run or {}).get("results", []) if not r["passed"] and r["visibility"] == "public"]
    if failing and not any(r["name"].lower() in t.lower() or r["id"].lower() in t.lower() for r in failing) \
            and not re.search(r"\b(test|fail|expected|got|error|line \d+)\b", t, re.I):
        hints.append({"id": "ground", "severity": "warn",
                      "text": f"Point at the evidence: name the failing test (“{failing[0]['name']}”) and what it returned.",
                      "saving": 0})
    if words and words < 6:
        hints.append({"id": "vague", "severity": "warn",
                      "text": "Very short prompts tend to need extra rounds. Add the inputs, edge cases or expected output you care about.",
                      "saving": 0})
    if n_tokens > 350:
        hints.append({"id": "long", "severity": "warn",
                      "text": "Long prompt. The assistant already sees the challenge, your code and the latest test results.",
                      "saving": 0})
    if WHOLE_REWRITE.search(t) and code.strip() and "pass\n" not in code:
        hints.append({"id": "rewrite", "severity": "info",
                      "text": "Ask for the smallest change instead of a full rewrite. Output tokens cost 4x input.",
                      "saving": 0})
    if phase == "debug" and words >= 1 and not re.search(r"\b(line|test|expected|got|returns?|when|input)\b", t, re.I):
        hints.append({"id": "debug", "severity": "info",
                      "text": "For debugging, describe the symptom: which input, what you expected, what came back.",
                      "saving": 0})

    compressed = compress(t, code) if t else ""
    compressed_tokens = tokens.count(compressed)
    suggestion = None
    if t and n_tokens - compressed_tokens >= max(8, n_tokens * 0.15):
        suggestion = {"text": compressed, "tokens": compressed_tokens, "saving": n_tokens - compressed_tokens}
    return {
        "tokens": n_tokens,
        "fits": n_tokens < remaining,
        "hints": hints,
        "compressed": suggestion,
    }
