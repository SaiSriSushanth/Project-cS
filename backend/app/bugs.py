"""Controlled bug injection.

After the candidate's code first passes all public tests, one small, realistic
regression is introduced into *their own* code:

1. Enumerate mutation sites with the AST (comparison flips, dropped negation,
   and/or swaps, +/- swaps, off-by-one constants).
2. Shuffle sites with a seed derived from the session id: the same session
   always gets the same bug (reproducible), and the seed is recorded.
3. Edit only the operator's characters in the original source (comments and
   formatting stay intact, so a visual diff doesn't stand out).
4. Validate: the mutant must parse and fail at least one public test; prefer
   subtle mutants that still pass some tests.
5. Fall back to the challenge's curated ``known_bug`` if no mutant qualifies.
"""
from __future__ import annotations

import ast
import hashlib
import random
from dataclasses import dataclass

from . import testrunner

CMP_FLIP = {ast.Lt: ("<", "<="), ast.LtE: ("<=", "<"), ast.Gt: (">", ">="), ast.GtE: (">=", ">"),
            ast.Eq: ("==", "!="), ast.NotEq: ("!=", "==")}
OPERATOR_NAMES = {
    "cmp": "Boundary comparison flipped", "not": "Negation dropped", "boolop": "and/or swapped",
    "binop": "Arithmetic sign swapped", "usub": "Unary minus dropped", "const": "Off-by-one constant",
}


@dataclass
class Site:
    op: str
    line: int
    start: int  # absolute char offsets in the source
    end: int
    before: str
    after: str


def _offsets(src: str):
    starts, pos = [], 0
    for line in src.splitlines(keepends=True):
        starts.append(pos)
        pos += len(line)
    lines = src.splitlines(keepends=True)

    def at(lineno: int, col_byte: int) -> int:
        text = lines[lineno - 1]
        col = len(text.encode("utf-8")[:col_byte].decode("utf-8", "ignore"))
        return starts[lineno - 1] + col
    return at


def find_sites(src: str) -> list[Site]:
    tree = ast.parse(src)
    at = _offsets(src)
    sites: list[Site] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Compare) and len(node.ops) == 1 and type(node.ops[0]) in CMP_FLIP:
            a, b = at(node.left.end_lineno, node.left.end_col_offset), at(node.comparators[0].lineno, node.comparators[0].col_offset)
            seg = src[a:b]
            old, new = CMP_FLIP[type(node.ops[0])]
            i = seg.find(old)
            if i >= 0:
                sites.append(Site("cmp", node.lineno, a + i, a + i + len(old), old, new))
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.Not, ast.USub)):
            s = at(node.lineno, node.col_offset)
            o = at(node.operand.lineno, node.operand.col_offset)
            sites.append(Site("not" if isinstance(node.op, ast.Not) else "usub", node.lineno, s, o, src[s:o], ""))
        elif isinstance(node, ast.BoolOp) and len(node.values) == 2:
            a, b = at(node.values[0].end_lineno, node.values[0].end_col_offset), at(node.values[1].lineno, node.values[1].col_offset)
            seg = src[a:b]
            old, new = ("and", "or") if isinstance(node.op, ast.And) else ("or", "and")
            i = seg.find(old)
            if i >= 0:
                sites.append(Site("boolop", node.lineno, a + i, a + i + len(old), old, new))
        elif isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub)):
            a, b = at(node.left.end_lineno, node.left.end_col_offset), at(node.right.lineno, node.right.col_offset)
            seg = src[a:b]
            old, new = ("+", "-") if isinstance(node.op, ast.Add) else ("-", "+")
            i = seg.find(old)
            if i >= 0:
                sites.append(Site("binop", node.lineno, a + i, a + i + 1, old, new))
        elif isinstance(node, (ast.Subscript, ast.Call)):
            # off-by-one on small int literals used as indices / slice bounds / range() args
            targets = []
            if isinstance(node, ast.Subscript):
                sl = node.slice
                targets = [sl] if isinstance(sl, ast.Constant) else [p for p in (getattr(sl, "lower", None), getattr(sl, "upper", None)) if p is not None]
            elif isinstance(node.func, ast.Name) and node.func.id == "range":
                targets = list(node.args)
            for c in targets:
                if isinstance(c, ast.Constant) and type(c.value) is int and 0 <= c.value <= 10:
                    s, e = at(c.lineno, c.col_offset), at(c.end_lineno, c.end_col_offset)
                    sites.append(Site("const", c.lineno, s, e, src[s:e], str(c.value + 1)))
    return sites


def seed_for(session_id: str) -> int:
    return int(hashlib.sha256(session_id.encode()).hexdigest()[:8], 16)


def inject(code: str, challenge: dict, seed: int) -> dict | None:
    """Returns a bug record (with the mutant code) or None if nothing qualified."""
    baseline = testrunner.run(code, challenge, "all")
    try:
        sites = find_sites(code)
    except SyntaxError:
        sites = []
    rng = random.Random(seed)
    rng.shuffle(sites)
    fallback = None
    for site in sites[:12]:
        mutant = code[:site.start] + site.after + code[site.end:]
        try:
            ast.parse(mutant)
        except SyntaxError:
            continue
        run = testrunner.run(mutant, challenge, "public")
        if run["public_passed"] == run["public_total"]:
            continue
        rec = _record(code, mutant, site.op, site.line, site.before, site.after, seed, challenge, baseline,
                      OPERATOR_NAMES[site.op])
        if run["public_passed"] > 0:
            return rec  # subtle: some tests still pass
        fallback = fallback or rec
    if fallback:
        return fallback
    kb = challenge.get("known_bug")
    if kb and kb["find"] in code:
        i = code.index(kb["find"])
        line = code[:i].count("\n") + 1
        mutant = code[:i] + kb["replace"] + code[i + len(kb["find"]):]
        run = testrunner.run(mutant, challenge, "public")
        if run["public_passed"] < run["public_total"]:
            return _record(code, mutant, "known_bug", line, kb["find"], kb["replace"], seed, challenge, baseline,
                           kb["description"])
    return None


def _record(code, mutant, op, line, before, after, seed, challenge, baseline, description) -> dict:
    after_all = testrunner.run(mutant, challenge, "all")
    was = {r["id"]: r["passed"] for r in baseline["results"]}
    broken = [r["id"] for r in after_all["results"] if was.get(r["id"]) and not r["passed"]]
    public_ids = {t["id"] for t in challenge["tests"] if t["visibility"] == "public"}
    return {
        "seed": seed, "operator": op, "description": description, "line": line,
        "before": before, "after": after,
        "line_original": code.splitlines()[line - 1], "line_mutated": mutant.splitlines()[line - 1],
        "mutant": mutant, "broken_tests": broken,
        "passed_before": [r["id"] for r in baseline["results"] if r["passed"]],
        "broken_public": [t for t in broken if t in public_ids],
    }
