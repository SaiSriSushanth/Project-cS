"""AI provider router. OpenAI is the real provider; MockProvider makes the whole
platform (and the synthetic candidates) work offline and deterministically."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any, Protocol

from . import seed, tokens
from .config import settings

OPENAI_CACHE_MIN_PREFIX = 1024  # OpenAI caches prompt prefixes of >= 1024 tokens


@dataclass
class ChatResult:
    text: str
    prompt_tokens: int
    cached_tokens: int
    output_tokens: int
    model: str
    provider: str


class Provider(Protocol):
    name: str
    model: str

    def chat(self, messages: list[dict], *, max_tokens: int, hint: dict | None = None) -> ChatResult: ...

    def judge(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]: ...

    def draft(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]: ...


class OpenAIProvider:
    name = "openai"

    def __init__(self, api_key: str, model: str, judge_model: str):
        from openai import OpenAI

        self.client = OpenAI(api_key=api_key, timeout=60, max_retries=2)
        self.model = model
        self.judge_model = judge_model

    def _call(self, model: str, messages: list[dict], **kw: Any) -> ChatResult:
        resp = self.client.chat.completions.create(model=model, messages=messages, **kw)
        u = resp.usage
        cached = 0
        details = getattr(u, "prompt_tokens_details", None)
        if details is not None:
            cached = getattr(details, "cached_tokens", 0) or 0
        return ChatResult(
            text=resp.choices[0].message.content or "",
            prompt_tokens=u.prompt_tokens, cached_tokens=cached, output_tokens=u.completion_tokens,
            model=resp.model, provider=self.name)

    def chat(self, messages: list[dict], *, max_tokens: int, hint: dict | None = None) -> ChatResult:
        return self._call(self.model, messages, max_tokens=max_tokens, temperature=0.2)

    def judge(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]:
        try:
            r = self._call(self.judge_model, messages, max_tokens=600, temperature=0,
                           response_format={"type": "json_object"})
            return json.loads(r.text), r
        except Exception:
            return None, None

    def draft(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]:
        """Studio assistant: a full challenge draft as JSON."""
        try:
            r = self._call(self.model, messages, max_tokens=3500, temperature=0.3,
                           response_format={"type": "json_object"})
            return json.loads(r.text), r
        except Exception:
            return None, None


SAMPLE_DRAFT = {
    "title": "Count vowels", "summary": "Count the vowels in a piece of text.",
    "statement": "Write `count_vowels(text)` that returns how many vowels (a, e, i, o, u, in either case) appear "
                 "in `text`. Other letters, digits and symbols are ignored. The empty string has 0 vowels.",
    "function_name": "count_vowels", "signature": "def count_vowels(text: str) -> int",
    "difficulty": 1, "time_limit_min": 20, "token_budget": 5000,
    "tests": [
        {"name": "simple word", "args": ["hello"], "expected": 2, "visibility": "public"},
        {"name": "mixed case", "args": ["AEIOU aeiou"], "expected": 10, "visibility": "public"},
        {"name": "no vowels", "args": ["rhythm"], "expected": 0, "visibility": "public"},
        {"name": "empty string", "args": [""], "expected": 0, "visibility": "hidden"},
        {"name": "symbols and digits", "args": ["a1!e2?"], "expected": 2, "visibility": "hidden"},
    ],
    "reference_solution": "def count_vowels(text):\n    return sum(1 for ch in text.lower() if ch in \"aeiou\")\n",
    "known_bug": {"find": "\"aeiou\"", "replace": "\"aeio\"", "description": "The letter u is no longer counted."},
}


class MockProvider:
    """Deterministic stand-in. It implements only the requirements the candidate
    has actually stated (keyword groups per challenge), so a vague prompt yields
    weaker code — just like a real model working from a vague spec."""

    name = "mock"

    def __init__(self) -> None:
        self.model = "mock-coder-1"
        self._seen_prefixes: set[str] = set()

    def chat(self, messages: list[dict], *, max_tokens: int, hint: dict | None = None) -> ChatResult:
        hint = hint or {}
        ch = hint["challenge"]
        prompt_tokens = tokens.count_messages(messages)
        prefix = messages[0]["content"]
        cached = 0
        if prefix in self._seen_prefixes and tokens.count(prefix) >= OPENAI_CACHE_MIN_PREFIX:
            cached = tokens.count(prefix)
        self._seen_prefixes.add(prefix)

        if hint.get("phase") == "debug":
            text = self._debug_reply(hint)
        else:
            flags = self._flags(ch, hint.get("user_text", ""))
            gen = seed.MOCK_GENERATORS.get(ch["id"])
            # challenges created in the studio or by the community have no hand-written generator;
            # offline, the mock answers with the reference solution
            code = gen(flags) if gen else ch["reference_solution"].rstrip("\n") + "\n"
            missing = [g for g in ch["mock"]["groups"] if g not in flags]
            notes = [f"- Implements: {', '.join(sorted(flags)) or 'the basic behaviour only'}."]
            if missing:
                notes.append("- Assumptions: anything not specified was left at the simplest behaviour.")
            text = f"```python\n{code}```\n" + "\n".join(notes)
        return ChatResult(text=text, prompt_tokens=prompt_tokens, cached_tokens=cached,
                          output_tokens=tokens.count(text), model=self.model, provider=self.name)

    @staticmethod
    def _flags(ch: dict, user_text: str) -> set[str]:
        t = user_text.lower()
        return {g for g, words in ch["mock"]["groups"].items() if any(w in t for w in words)}

    @staticmethod
    def _debug_reply(hint: dict) -> str:
        code: str = hint["code"]
        bug = hint.get("bug") or {}
        prompt = hint.get("prompt", "").lower()
        failing = [f.lower() for f in hint.get("failing", [])]
        specific = (
            any(name in prompt for name in failing)
            or any(tid.lower() in prompt for tid in hint.get("failing_ids", []))
            or (bug.get("line") and re.search(rf"\bline\s*{bug['line']}\b", prompt) is not None)
            or any(w in prompt for w in bug.get("keywords", []))
        )
        if specific and bug.get("line_mutated") is not None:
            lines = code.splitlines(keepends=True)
            i = bug["line"] - 1
            if 0 <= i < len(lines) and lines[i].rstrip("\r\n") == bug["line_mutated"]:
                lines[i] = bug["line_original"] + "\n"
                fixed = "".join(lines)
                return (f"```python\n{fixed}```\n- Found it on line {bug['line']}: "
                        f"`{bug['line_mutated'].strip()}` should be `{bug['line_original'].strip()}`.")
        return (f"```python\n{code}```\n- I could not pin down a defect from that description. "
                "Tell me which test fails and what it returned.")

    def judge(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]:
        return None, None  # rules-only scoring offline; the score explains this

    def draft(self, messages: list[dict]) -> tuple[dict | None, ChatResult | None]:
        """Offline: always the same sample problem, honouring a requested star rating ("7 stars", "8/10")."""
        ask = messages[-1]["content"].lower()
        ch = json.loads(json.dumps(SAMPLE_DRAFT))
        m = re.search(r"\b(10|[1-9])\s*(?:stars?|★|/\s*10)", ask) or re.search(r"difficulty\s*(?:of\s*)?(10|[1-9])\b", ask)
        if m:
            ch["difficulty"] = int(m.group(1))
        obj = {"reply": "Drafted a small string problem.", "challenge": ch}
        text = json.dumps(obj)
        return obj, ChatResult(text=text, prompt_tokens=tokens.count_messages(messages), cached_tokens=0,
                               output_tokens=tokens.count(text), model=self.model, provider=self.name)


def get_provider() -> Provider:
    if settings.provider == "openai" and settings.openai_api_key:
        return OpenAIProvider(settings.openai_api_key, settings.model, settings.judge_model)
    return MockProvider()


def cost_usd(sent: int, cached: int, output: int) -> float:
    uncached = max(0, sent - cached)
    return round((uncached * settings.price_input + cached * settings.price_cached_input
                  + output * settings.price_output) / 1_000_000, 6)
