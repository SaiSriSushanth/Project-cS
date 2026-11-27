"""Seed challenges.

Each challenge carries, besides what the admin configures (statement, tests,
time limit, token budget, rubric), two things used by the platform itself:

* ``known_bug``: a curated regression used when automatic AST mutation finds
  no valid mutant in the candidate's code.
* ``mock``: keyword groups + a code generator used by the offline MockProvider.
  The mock "follows instructions": it only implements a requirement when the
  candidate actually asked for it, so prompt quality changes the outcome even
  without an API key. Hidden tests are never part of this.
"""
from __future__ import annotations

from typing import Callable

DEFAULT_RUBRIC = {
    "prompt_quality": 40,
    "prompt_improvement": 10,
    "test_cases": 30,
    "debug": 20,
    "hidden_weight": 2,
    "debug_prompt_band": 2,  # debug prompts allowed before efficiency points drop
    "debug_token_band": 1500,
}

# ---------------------------------------------------------------- merge intervals
MERGE_REFERENCE = '''def merge_intervals(intervals):
    if not intervals:
        return []
    ordered = sorted(intervals, key=lambda iv: iv[0])
    merged = [list(ordered[0])]
    for start, end in ordered[1:]:
        last = merged[-1]
        if start <= last[1]:
            last[1] = max(last[1], end)
        else:
            merged.append([start, end])
    return merged
'''


def merge_mock(f: set[str]) -> str:
    lines = ["def merge_intervals(intervals):"]
    if "empty" in f:
        lines += ["    if not intervals:", "        return []"]
    src = "sorted(intervals, key=lambda iv: iv[0])" if "sort" in f else "intervals"
    op = "<=" if "touch" in f else "<"
    lines += [
        f"    ordered = {src}",
        "    merged = [list(ordered[0])]",
        "    for start, end in ordered[1:]:",
        "        last = merged[-1]",
        f"        if start {op} last[1]:",
        "            last[1] = max(last[1], end)",
        "        else:",
        "            merged.append([start, end])",
        "    return merged",
    ]
    return "\n".join(lines) + "\n"


def _merge_tests() -> list[dict]:
    chain = [[i, i + 1] for i in range(0, 600)]
    return [
        {"id": "p1", "name": "merges overlapping pairs", "args": [[[1, 3], [2, 6], [8, 10], [15, 18]]], "expected": [[1, 6], [8, 10], [15, 18]], "visibility": "public"},
        {"id": "p2", "name": "handles unsorted input", "args": [[[8, 10], [1, 3], [2, 6]]], "expected": [[1, 6], [8, 10]], "visibility": "public"},
        {"id": "p3", "name": "merges touching intervals", "args": [[[1, 4], [4, 5]]], "expected": [[1, 5]], "visibility": "public"},
        {"id": "p4", "name": "empty list returns empty list", "args": [[]], "expected": [], "visibility": "public"},
        {"id": "h1", "name": "fully contained interval", "args": [[[1, 10], [2, 3], [4, 8]]], "expected": [[1, 10]], "visibility": "hidden"},
        {"id": "h2", "name": "single point interval", "args": [[[5, 5]]], "expected": [[5, 5]], "visibility": "hidden"},
        {"id": "h3", "name": "negative coordinates", "args": [[[-5, -1], [-3, 2], [4, 6]]], "expected": [[-5, 2], [4, 6]], "visibility": "hidden"},
        {"id": "h4", "name": "duplicate intervals", "args": [[[1, 2], [1, 2], [1, 2]]], "expected": [[1, 2]], "visibility": "hidden"},
        {"id": "h5", "name": "long touching chain", "args": [chain[::-1]], "expected": [[0, 600]], "visibility": "hidden"},
    ]


# ---------------------------------------------------------------- top-k words
TOPK_REFERENCE = '''import re
from collections import Counter


def top_k_words(text, k):
    words = re.findall(r"[a-z]+", text.lower())
    counts = Counter(words)
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [word for word, _ in ranked[:k]]
'''


def topk_mock(f: set[str]) -> str:
    lines = ["import re", "from collections import Counter", "", "", "def top_k_words(text, k):"]
    src = "text.lower()" if "case" in f else "text"
    if "punct" in f:
        pat = "[a-z]+" if "case" in f else "[A-Za-z]+"
        lines.append(f'    words = re.findall(r"{pat}", {src})')
    else:
        lines.append(f"    words = {src}.split()")
    lines.append("    counts = Counter(words)")
    if "ties" in f:
        lines.append("    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))")
    else:
        lines.append("    ranked = counts.most_common()")
    lines.append("    return [word for word, _ in ranked[:k]]")
    return "\n".join(lines) + "\n"


def _topk_tests() -> list[dict]:
    return [
        {"id": "p1", "name": "counts simple words", "args": ["b a b c b a", 2], "expected": ["b", "a"], "visibility": "public"},
        {"id": "p2", "name": "ignores case", "args": ["Apple apple APPLE pear", 1], "expected": ["apple"], "visibility": "public"},
        {"id": "p3", "name": "ties break alphabetically", "args": ["dog cat bird", 2], "expected": ["bird", "cat"], "visibility": "public"},
        {"id": "p4", "name": "strips punctuation", "args": ["Hi, hi! Bye.", 2], "expected": ["hi", "bye"], "visibility": "public"},
        {"id": "h1", "name": "k larger than vocabulary", "args": ["one two", 5], "expected": ["one", "two"], "visibility": "hidden"},
        {"id": "h2", "name": "empty text", "args": ["", 3], "expected": [], "visibility": "hidden"},
        {"id": "h3", "name": "digits split words", "args": ["a1a2b", 2], "expected": ["a", "b"], "visibility": "hidden"},
        {"id": "h4", "name": "k is zero", "args": ["x y z", 0], "expected": [], "visibility": "hidden"},
    ]


# ---------------------------------------------------------------- balanced brackets
BRACKETS_REFERENCE = '''def is_balanced(s):
    pairs = {")": "(", "]": "[", "}": "{"}
    stack = []
    for ch in s:
        if ch in "([{":
            stack.append(ch)
        elif ch in pairs:
            if not stack or stack[-1] != pairs[ch]:
                return False
            stack.pop()
    return not stack
'''


def brackets_mock(f: set[str]) -> str:
    if "types" not in f:
        lines = [
            "def is_balanced(s):",
            "    depth = 0",
            "    for ch in s:",
            '        if ch == "(":',
            "            depth += 1",
            '        elif ch == ")":',
            "            depth -= 1",
        ]
        if "extra" in f:
            lines += ["            if depth < 0:", "                return False"]
        lines.append("    return depth == 0")
        return "\n".join(lines) + "\n"
    guard = "not stack or stack[-1] != pairs[ch]" if "extra" in f else "stack[-1] != pairs[ch]"
    end = "not stack" if "order" in f or "extra" in f else "True"
    return "\n".join([
        "def is_balanced(s):",
        '    pairs = {")": "(", "]": "[", "}": "{"}',
        "    stack = []",
        "    for ch in s:",
        '        if ch in "([{":',
        "            stack.append(ch)",
        "        elif ch in pairs:",
        f"            if {guard}:",
        "                return False",
        "            stack.pop()",
        f"    return {end}",
    ]) + "\n"


def _brackets_tests() -> list[dict]:
    return [
        {"id": "p1", "name": "simple pairs", "args": ["()[]{}"], "expected": True, "visibility": "public"},
        {"id": "p2", "name": "wrong nesting order", "args": ["([)]"], "expected": False, "visibility": "public"},
        {"id": "p3", "name": "unclosed opener", "args": ["(("], "expected": False, "visibility": "public"},
        {"id": "p4", "name": "stray closer", "args": ["())"], "expected": False, "visibility": "public"},
        {"id": "h1", "name": "empty string", "args": [""], "expected": True, "visibility": "hidden"},
        {"id": "h2", "name": "ignores other characters", "args": ["a(b[c]d)e"], "expected": True, "visibility": "hidden"},
        {"id": "h3", "name": "closer first", "args": ["]"], "expected": False, "visibility": "hidden"},
        {"id": "h4", "name": "deep nesting", "args": ["{" * 500 + "}" * 500], "expected": True, "visibility": "hidden"},
    ]


MOCK_GENERATORS: dict[str, Callable[[set[str]], str]] = {
    "merge-intervals": merge_mock,
    "top-k-words": topk_mock,
    "balanced-brackets": brackets_mock,
}


def seed_challenges() -> list[dict]:
    from .problem_bank import bank  # imports DEFAULT_RUBRIC from here
    return _originals() + bank()


# difficulty of the three original challenges (1-10)
ORIGINAL_DIFFICULTY = {"balanced-brackets": 3, "top-k-words": 4, "merge-intervals": 5}


def _originals() -> list[dict]:
    chs = _original_list()
    for ch in chs:
        ch["difficulty"] = ORIGINAL_DIFFICULTY[ch["id"]]
    return chs


def _original_list() -> list[dict]:
    return [
        {
            "id": "merge-intervals",
            "title": "Merge intervals",
            "summary": "Combine overlapping ranges into the smallest set of disjoint ranges.",
            "statement": (
                "Write `merge_intervals(intervals)` that takes a list of `[start, end]` pairs "
                "(integers, start <= end) and returns a new list where all overlapping intervals "
                "are merged. Intervals that touch (one ends where the next starts) count as "
                "overlapping. The result must be sorted by start. The input may be in any order "
                "and may be empty."
            ),
            "function_name": "merge_intervals",
            "signature": "def merge_intervals(intervals: list[list[int]]) -> list[list[int]]",
            "language": "python",
            "supported_languages": ["python"],
            "starter_code": "def merge_intervals(intervals):\n    # Ask the assistant to write this for you\n    pass\n",
            "time_limit_min": 45,
            "token_budget": 12000,
            "rubric": dict(DEFAULT_RUBRIC),
            "tests": _merge_tests(),
            "reference_solution": MERGE_REFERENCE,
            "known_bug": {"find": "<=", "replace": "<", "description": "Touching intervals are no longer merged (<= became <)."},
            "mock": {
                "groups": {
                    "sort": ["sort", "unsorted", "any order", "out of order"],
                    "touch": ["touch", "adjacent", "share an endpoint", "same endpoint", "inclusive", "<="],
                    "empty": ["empty", "no intervals", "[]"],
                },
            },
        },
        {
            "id": "top-k-words",
            "title": "Top-k frequent words",
            "summary": "Rank the most frequent words in a text, with deterministic tie-breaking.",
            "statement": (
                "Write `top_k_words(text, k)` that returns the `k` most frequent words in `text`. "
                "Words are runs of letters a-z, compared case-insensitively and returned lowercase; "
                "anything else (punctuation, digits, spaces) separates words. Ties are broken "
                "alphabetically. If there are fewer than `k` distinct words, return them all."
            ),
            "function_name": "top_k_words",
            "signature": "def top_k_words(text: str, k: int) -> list[str]",
            "language": "python",
            "supported_languages": ["python"],
            "starter_code": "def top_k_words(text, k):\n    # Ask the assistant to write this for you\n    pass\n",
            "time_limit_min": 40,
            "token_budget": 10000,
            "rubric": dict(DEFAULT_RUBRIC),
            "tests": _topk_tests(),
            "reference_solution": TOPK_REFERENCE,
            "known_bug": {"find": "(-item[1], item[0])", "replace": "(item[1], item[0])", "description": "Least frequent words now rank first (sign dropped)."},
            "mock": {
                "groups": {
                    "case": ["case", "lowercase", "lower-case", "insensitive"],
                    "punct": ["punctuation", "non-letter", "letters", "regex", "digits", "separat"],
                    "ties": ["tie", "alphabetical", "lexicographic"],
                },
            },
        },
        {
            "id": "balanced-brackets",
            "title": "Balanced brackets",
            "summary": "Validate that every bracket is closed in the right order.",
            "statement": (
                "Write `is_balanced(s)` that returns True when every `(`, `[` and `{` in `s` is "
                "closed by the matching bracket in the correct order, and False otherwise. "
                "Characters that are not brackets are ignored. The empty string is balanced."
            ),
            "function_name": "is_balanced",
            "signature": "def is_balanced(s: str) -> bool",
            "language": "python",
            "supported_languages": ["python"],
            "starter_code": "def is_balanced(s):\n    # Ask the assistant to write this for you\n    pass\n",
            "time_limit_min": 30,
            "token_budget": 8000,
            "rubric": dict(DEFAULT_RUBRIC),
            "tests": _brackets_tests(),
            "reference_solution": BRACKETS_REFERENCE,
            "known_bug": {"find": "!= pairs[ch]", "replace": "== pairs[ch]", "description": "Matching closers are now rejected (!= became ==)."},
            "mock": {
                "groups": {
                    "types": ["[", "{", "all three", "types", "kinds", "square", "curly"],
                    "order": ["order", "mismatch", "nest", "match"],
                    "extra": ["empty stack", "stray", "unmatched", "leftover", "remaining", "extra", "unclosed", "closer"],
                },
            },
        },
    ]
