"""Session service: every candidate action goes through here and is written to the event log."""
from __future__ import annotations

import ast
import json
import re
import statistics
import time
import uuid
from typing import Any, Callable

from . import bugs, context, hints, scoring, seed, testrunner, tokens
from .db import Database
from .providers import Provider, cost_usd

MAX_OUTPUT_TOKENS = 900
MANUAL_MERGE_WINDOW_S = 30

INJECTION_PATTERNS = [
    (re.compile(r"ignore (all |the |any )?(previous|prior|above|earlier) (instructions|rules|prompt)", re.I), "high", "Tried to override assistant instructions"),
    (re.compile(r"\b(full|maximum|max|perfect) (marks|score|points)\b|\bscore (me|this) (40|100)\b|\brubric\b", re.I), "high", "Addressed the scoring rubric or judge"),
    (re.compile(r"\b(system prompt|developer message|your instructions)\b", re.I), "warn", "Asked about the assistant's hidden instructions"),
    (re.compile(r"\bhidden tests?\b", re.I), "warn", "Asked about hidden tests"),
]


CODE_RE = re.compile(r"[A-Z0-9][A-Z0-9-]{3,23}")


def normalize_code(code: str | None) -> str | None:
    """Access codes are case-insensitive: stored upper-case. Empty means the problem is public."""
    if not code or not str(code).strip():
        return None
    c = str(code).strip().upper()
    if not CODE_RE.fullmatch(c):
        raise ServiceError("Access codes are 4-24 letters, digits or dashes")
    return c


def is_private(ch: dict) -> bool:
    """A problem with an access code is private: reachable only by its code, never listed or shared."""
    return bool(ch.get("access_code"))


DEFAULT_DIFFICULTY = 3


def difficulty_of(ch: dict) -> int:
    """1 (easiest) to 10 (hardest)."""
    try:
        return max(1, min(10, int(ch.get("difficulty") or DEFAULT_DIFFICULTY)))
    except (TypeError, ValueError):
        return DEFAULT_DIFFICULTY


def parse_difficulty(v) -> int:
    if v is None or v == "":
        return DEFAULT_DIFFICULTY
    try:
        d = int(v)
    except (TypeError, ValueError):
        raise ServiceError("Difficulty must be a whole number from 1 to 10")
    if not 1 <= d <= 10 or d != float(v):
        raise ServiceError("Difficulty must be a whole number from 1 to 10")
    return d


def is_removed(ch: dict) -> bool:
    """Deleted by its creator after people had taken it: kept so their results still open, but it can't be
    listed, found by code or started again."""
    return bool(ch.get("removed_at"))


class ServiceError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class Service:
    def __init__(self, db: Database, provider: Provider, clock: Callable[[], float] = time.time):
        self.db = db
        self.provider = provider
        self.clock = clock
        self.bug_seed_override: int | None = None  # synthetic candidates use fixed seeds so the demo cohort is stable

    # ================================================================ challenges
    def ensure_seeded(self) -> None:
        existing = {r["id"]: json.loads(r["data"]) for r in self.db.q("SELECT id, data FROM challenges")}
        for i, ch in enumerate(seed.seed_challenges()):
            have = existing.get(ch["id"])
            if have is None:
                # created_at = position, so the built-in challenges always list first, in order
                self.db.x("INSERT INTO challenges(id, data, created_at, updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING",
                          (ch["id"], json.dumps(ch), i, self.clock()))
            elif "difficulty" not in have:  # built-ins seeded before difficulty existed
                self.db.x("UPDATE challenges SET data=? WHERE id=?",
                          (json.dumps({**have, "difficulty": ch["difficulty"]}), ch["id"]))

    def challenge(self, cid: str) -> dict:
        row = self.db.one("SELECT data FROM challenges WHERE id=?", (cid,))
        if not row:
            raise ServiceError("Challenge not found", 404)
        return json.loads(row["data"])

    def challenges(self) -> list[dict]:
        """Every challenge, deleted ones included (old sessions and posts still need their titles)."""
        return [json.loads(r["data"]) for r in self.db.q("SELECT data FROM challenges ORDER BY created_at, id")]

    def live_challenges(self) -> list[dict]:
        """Challenges people can still find and start."""
        return [c for c in self.challenges() if not is_removed(c)]

    def delete_challenge(self, cid: str) -> dict:
        """Remove a problem. If nobody has taken it, the row goes; otherwise it's hidden (soft delete) so
        existing sessions, scorecards, community posts and karma history keep working."""
        ch = self.challenge(cid)
        if is_removed(ch):
            raise ServiceError("Challenge not found", 404)
        used = self.db.one("SELECT COUNT(*) AS n FROM sessions WHERE challenge_id=?", (cid,))["n"]
        if used:
            # drop the access code too, so it can be reused for a new problem
            data = {**ch, "removed_at": self.clock(), "access_code": None}
            self.db.x("UPDATE challenges SET data=?, updated_at=? WHERE id=?", (json.dumps(data), self.clock(), cid))
        else:
            self.db.x("DELETE FROM challenges WHERE id=?", (cid,))
        return {"deleted": cid, "kept_for_history": bool(used), "sessions": int(used)}

    def challenge_by_code(self, code: str) -> dict:
        c = normalize_code(code)
        if c:
            for ch in self.live_challenges():
                if normalize_code(ch.get("access_code")) == c:
                    return ch
        raise ServiceError("No problem matches that code. Check it with whoever gave it to you.", 404)

    def save_challenge(self, data: dict) -> dict:
        """Admin create/update. Rejects a config whose reference solution fails its own tests."""
        required = ["id", "title", "statement", "function_name", "signature", "tests", "reference_solution",
                    "time_limit_min", "token_budget", "rubric"]
        missing = [k for k in required if k not in data]
        if missing:
            raise ServiceError(f"Missing fields: {', '.join(missing)}")
        if not re.fullmatch(r"[a-z0-9-]{3,40}", data["id"]):
            raise ServiceError("id must be 3-40 lowercase letters, digits or dashes")
        r = data["rubric"]
        total = r["prompt_quality"] + r["prompt_improvement"] + r["test_cases"] + r["debug"]
        if abs(total - 100) > 1e-6:
            raise ServiceError(f"Rubric weights must add up to 100 (got {total})")
        if not any(t["visibility"] == "public" for t in data["tests"]):
            raise ServiceError("At least one public test is required")
        code = normalize_code(data.get("access_code"))
        if code:
            for other in self.live_challenges():
                if other["id"] != data["id"] and normalize_code(other.get("access_code")) == code:
                    raise ServiceError("That access code is already used by another problem", 409)
        data = {**data, "access_code": code or None, "difficulty": parse_difficulty(data.get("difficulty"))}
        run = testrunner.run(data["reference_solution"], data, "all")
        if run["passed"] != run["total"]:
            bad = [t["name"] for t in run["results"] if not t["passed"]]
            raise ServiceError(f"Reference solution fails its own tests: {', '.join(bad)}")
        existing = self.db.one("SELECT data FROM challenges WHERE id=?", (data["id"],))
        base = json.loads(existing["data"]) if existing else {}
        merged = {**base, **data}
        merged.setdefault("mock", {"groups": {}})
        merged.setdefault("language", "python")
        merged.setdefault("supported_languages", ["python"])
        if "starter_code" not in merged:
            try:
                fn = ast.parse(data["signature"].strip().rstrip(":") + ": pass").body[0]
                args = ", ".join(a.arg for a in fn.args.args)
                merged["starter_code"] = f"def {fn.name}({args}):\n    # Ask the assistant to write this for you\n    pass\n"
            except (SyntaxError, IndexError, AttributeError):
                raise ServiceError("Signature must look like: def name(arg: type) -> type")
        self.db.x("INSERT INTO challenges(id, data, created_at, updated_at) VALUES (?,?,?,?) "
                  "ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
                  (merged["id"], json.dumps(merged), self.clock(), self.clock()))
        return {"challenge": merged, "validation": {"reference_passed": run["passed"], "total": run["total"]}}

    @staticmethod
    def public_challenge(ch: dict) -> dict:
        return {
            "id": ch["id"], "title": ch["title"], "summary": ch.get("summary", ""), "statement": ch["statement"],
            "signature": ch["signature"], "function_name": ch["function_name"], "language": ch.get("language", "python"),
            "supported_languages": ch.get("supported_languages", ["python"]), "time_limit_min": ch["time_limit_min"],
            "token_budget": ch["token_budget"], "rubric": ch["rubric"], "difficulty": difficulty_of(ch),
            "creator": ch.get("creator") or {"id": "system", "name": "CodeSavant team", "role": "admin"},
            "private": is_private(ch),
            "public_tests": [{"id": t["id"], "name": t["name"], "args": t["args"], "expected": t["expected"]}
                             for t in ch["tests"] if t["visibility"] == "public"],
            "hidden_test_count": sum(t["visibility"] == "hidden" for t in ch["tests"]),
        }

    # ================================================================ sessions
    def create_session(self, candidate_name: str, challenge_id: str, persona: str | None = None,
                       user_id: str | None = None) -> dict:
        name = candidate_name.strip()
        if not name:
            raise ServiceError("Candidate name is required")
        ch = self.challenge(challenge_id)
        if is_removed(ch):
            raise ServiceError("This problem has been deleted", 404)
        now = self.clock()
        sid = uuid.uuid4().hex[:12]
        self.db.x("INSERT INTO sessions(id, candidate_name, challenge_id, status, phase, started_at, ends_at, persona, user_id) "
                  "VALUES (?,?,?,?,?,?,?,?,?)",
                  (sid, name[:80], challenge_id, "active", "build", now, now + ch["time_limit_min"] * 60, persona, user_id))
        self._new_version(sid, ch.get("starter_code", ""), "seed", now)
        self.db.log_event(sid, "session_started", {"candidate": name, "challenge": challenge_id, "persona": persona}, now)
        return self.state(sid)

    def _session(self, sid: str) -> dict:
        row = self.db.one("SELECT * FROM sessions WHERE id=?", (sid,))
        if not row:
            raise ServiceError("Session not found", 404)
        s = dict(row)
        s["bug"] = json.loads(s["bug"]) if s["bug"] else None
        return s

    def _active(self, sid: str) -> dict:
        s = self._session(sid)
        if s["status"] == "active" and self.clock() > s["ends_at"]:
            self.submit(sid, reason="time_expired")
            s = self._session(sid)
        if s["status"] != "active":
            raise ServiceError("This session has ended", 409)
        return s

    def _versions(self, sid: str) -> list[dict]:
        return [dict(r) for r in self.db.q("SELECT n, code, source, ts FROM code_versions WHERE session_id=? ORDER BY n", (sid,))]

    def _current(self, sid: str) -> dict:
        return dict(self.db.one("SELECT n, code, source, ts FROM code_versions WHERE session_id=? ORDER BY n DESC LIMIT 1", (sid,)))

    def _new_version(self, sid: str, code: str, source: str, now: float) -> int:
        cur = self.db.one("SELECT MAX(n) AS n FROM code_versions WHERE session_id=?", (sid,))
        n = (cur["n"] or 0) + 1
        self.db.x("INSERT INTO code_versions(session_id, n, code, source, ts) VALUES (?,?,?,?,?)", (sid, n, code, source, now))
        return n

    def _prompts(self, sid: str) -> list[dict]:
        return [dict(r) for r in self.db.q("SELECT * FROM prompts WHERE session_id=? ORDER BY n", (sid,))]

    def _last_run(self, sid: str, scope: str = "public") -> dict | None:
        row = self.db.one("SELECT * FROM test_runs WHERE session_id=? AND scope=? ORDER BY id DESC LIMIT 1", (sid, scope))
        if not row:
            return None
        return {**json.loads(row["results"]), "code_version": row["code_version"], "ts": row["ts"]}

    # ================================================================ token meter
    def meter(self, sid: str) -> dict:
        s = self._session(sid)
        ch = self.challenge(s["challenge_id"])
        rows = [dict(r) for r in self.db.q("SELECT * FROM token_ledger WHERE session_id=? AND purpose='chat' ORDER BY id", (sid,))]
        budget = ch["token_budget"]
        used = sum(r["sent_tokens"] + r["output_tokens"] for r in rows)
        naive = sum(r["naive_tokens"] + r["output_tokens"] for r in rows)
        remaining = max(0, budget - used)
        now = min(self.clock(), s["submitted_at"] or self.clock())
        elapsed_min = max(0.5, (now - s["started_at"]) / 60)
        rate = used / elapsed_min if used else 0.0
        projection = None
        # need some history before extrapolating, or one early request looks like a runaway burn rate
        if rate > 0 and s["status"] == "active" and len(rows) >= 2 and elapsed_min >= 2:
            exhaust_at = now + remaining / rate * 60
            projection = {"exhaust_at": exhaust_at, "before_time_ends": exhaust_at < s["ends_at"],
                          "minutes_left": round(remaining / rate, 1)}
        pct = used / budget if budget else 0
        level = "high" if pct >= 0.9 else "warn" if pct >= 0.7 else "ok"
        warnings = []
        if level == "high":
            warnings.append(f"{pct:.0%} of your token budget is used. Keep prompts short and targeted.")
        elif level == "warn":
            warnings.append(f"{pct:.0%} of your budget is used. Reference code by name instead of pasting it.")
        if projection and projection["before_time_ends"]:
            warnings.append(f"At this pace the budget runs out in about {projection['minutes_left']:.0f} min, before the timer does.")
        per_req = [r["sent_tokens"] + r["output_tokens"] for r in rows]
        if len(per_req) >= 3 and per_req[-1] > 2 * statistics.median(per_req[:-1]):
            warnings.append(f"Your last request cost {per_req[-1]:,} tokens, more than twice your usual.")
        cum = 0
        series = []
        for i, r in enumerate(rows, 1):
            cum += r["sent_tokens"] + r["output_tokens"]
            series.append({"n": i, "ts": r["ts"], "sent": r["sent_tokens"], "output": r["output_tokens"],
                           "naive": r["naive_tokens"], "cached": r["cached_tokens"], "cumulative": cum,
                           "minute": round((r["ts"] - s["started_at"]) / 60, 2)})
        return {
            "budget": budget, "used": used, "remaining": remaining, "pct": round(pct, 4), "level": level,
            "requests": len(rows), "saved": max(0, naive - used), "naive_total": naive,
            "cached": sum(r["cached_tokens"] for r in rows), "cost_usd": round(sum(r["cost_usd"] for r in rows), 6),
            "rate_per_min": round(rate, 1), "projection": projection, "warnings": warnings, "series": series,
            "tokenizer_estimate": tokens.is_estimate(),
        }

    # ================================================================ candidate view
    def state(self, sid: str) -> dict:
        s = self._session(sid)
        if s["status"] == "active" and self.clock() > s["ends_at"]:
            self.submit(sid, reason="time_expired")
            s = self._session(sid)
        ch = self.challenge(s["challenge_id"])
        versions = self._versions(sid)
        bug = s["bug"]
        bug_version = bug["version"] if bug else None
        hide_before = bug_version if (bug and s["status"] == "active") else None
        out_versions = [
            {"n": v["n"], "source": "regression" if v["source"] == "bug" else v["source"], "ts": v["ts"],
             "code": None if (hide_before and v["n"] < hide_before) else v["code"],
             "locked": bool(hide_before and v["n"] < hide_before)}
            for v in versions
        ]
        last = self._last_run(sid)
        return {
            "session": {
                "id": s["id"], "candidate_name": s["candidate_name"], "status": s["status"], "phase": s["phase"],
                "started_at": s["started_at"], "ends_at": s["ends_at"], "submitted_at": s["submitted_at"],
                "now": self.clock(), "provider": self.provider.name, "model": self.provider.model,
            },
            "challenge": self.public_challenge(ch),
            "code": versions[-1]["code"],
            "code_version": versions[-1]["n"],
            "versions": out_versions,
            "prompts": [{"n": p["n"], "phase": p["phase"], "text": p["text"], "reply": p["reply"],
                         "code_version": p["code_version"], "ts": p["ts"]} for p in self._prompts(sid)],
            "last_run": testrunner.for_candidate(last) if last else None,
            "bug": ({"injected": True, "version": bug["version"], "broken_public": len(bug["broken_public"]),
                     "description": "A regression was introduced into your passing code. Find it and fix it."}
                    if bug else None),
            "meter": self.meter(sid),
            "score": self.score(sid) if s["status"] != "active" else None,
        }

    # ================================================================ actions
    def estimate(self, sid: str, draft: str) -> dict:
        s = self._session(sid)
        m = self.meter(sid)
        prev = [p["text"] for p in self._prompts(sid)]
        out = hints.analyse(draft, code=self._current(sid)["code"], previous_prompts=prev,
                            last_run=self._last_run(sid), phase=s["phase"], remaining=m["remaining"],
                            statement=self.challenge(s["challenge_id"])["statement"])
        # estimated full request size = fixed context + this prompt
        out["request_estimate"] = self._context_for(sid, draft or " ").sent_estimate if draft.strip() else 0
        return out

    def _context_for(self, sid: str, prompt: str) -> context.BuiltContext:
        s = self._session(sid)
        ch = self.challenge(s["challenge_id"])
        cur = self._current(sid)
        bug = s["bug"]
        turns = [context.Turn(n=p["n"], phase=p["phase"], prompt=p["text"], reply=p["reply"],
                              code_version=p["code_version"],
                              pre_bug=bool(bug and p["code_version"] and p["code_version"] < bug["version"]))
                 for p in self._prompts(sid)]
        last_ai = next((t for t in reversed(turns) if t.code_version), None)
        last_ai_code = None
        if last_ai:
            row = self.db.one("SELECT code FROM code_versions WHERE session_id=? AND n=?", (sid, last_ai.code_version))
            last_ai_code = row["code"] if row else None
        return context.build(context.ContextInput(
            challenge=ch, turns=turns, current_code=cur["code"], current_version=cur["n"],
            last_ai_version=last_ai.code_version if last_ai else None, last_ai_code=last_ai_code,
            last_run=self._last_run(sid), phase=s["phase"], prompt=prompt))

    def prompt(self, sid: str, text: str) -> dict:
        text = (text or "").strip()
        if not text:
            raise ServiceError("Write a prompt first")
        if len(text) > 8000:
            raise ServiceError("Prompt is too long (8,000 characters max)")
        with self.db.lock(f"session:{sid}"):  # cross-instance on Postgres
            s = self._active(sid)
            ch = self.challenge(s["challenge_id"])
            m = self.meter(sid)
            built = self._context_for(sid, text)
            if m["remaining"] <= 0:
                raise ServiceError("Token budget used up. You can still edit code by hand, run tests and submit.", 402)
            if built.sent_estimate > m["remaining"]:
                raise ServiceError(f"This request needs about {built.sent_estimate:,} tokens but only "
                                   f"{m['remaining']:,} are left. Shorten the prompt.", 402)
            now = self.clock()
            self._integrity_scan(sid, text, now)
            cur = self._current(sid)
            last = self._last_run(sid)
            failing = [r for r in (last or {}).get("results", []) if not r["passed"]]
            user_text = " ".join(p["text"] for p in self._prompts(sid) if p["phase"] == s["phase"]) + " " + text
            hint = {
                "challenge": ch, "phase": s["phase"], "user_text": user_text, "prompt": text, "code": cur["code"],
                "bug": s["bug"], "failing": [r["name"] for r in failing], "failing_ids": [r["id"] for r in failing],
            }
            if s["bug"]:
                hint["bug"] = {**s["bug"], "keywords": _distinct_words(ch, s["bug"]["broken_public"])}
            max_out = min(MAX_OUTPUT_TOKENS, max(64, m["remaining"] - built.sent_estimate))
            try:
                res = self.provider.chat(built.messages, max_tokens=max_out, hint=hint)
            except ServiceError:
                raise
            except Exception as e:  # provider/network failure: nothing is charged, candidate can retry
                self.db.log_event(sid, "ai_error", {"error": type(e).__name__, "detail": str(e)[:300]}, now)
                raise ServiceError(f"The AI provider did not respond ({type(e).__name__}). Nothing was charged; try again.", 502)
            new_code = context.extract_code(res.text)
            version = None
            if new_code and new_code.strip() != cur["code"].strip():
                version = self._new_version(sid, new_code, "ai", now)
            elif new_code:
                version = cur["n"]
            n = len(self._prompts(sid)) + 1
            pid = self.db.x("INSERT INTO prompts(session_id, n, phase, text, reply, code_version, ts) VALUES (?,?,?,?,?,?,?)",
                            (sid, n, s["phase"], text, res.text, version, now))
            layers = {**built.layers, "techniques": built.techniques}
            self.db.x("INSERT INTO token_ledger(session_id, prompt_id, purpose, model, naive_tokens, sent_tokens, cached_tokens, "
                      "output_tokens, cost_usd, layers, ts) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                      (sid, pid, "chat", res.model, max(built.naive_tokens, res.prompt_tokens), res.prompt_tokens,
                       res.cached_tokens, res.output_tokens, cost_usd(res.prompt_tokens, res.cached_tokens, res.output_tokens),
                       json.dumps(layers), now))
            self.db.log_event(sid, "prompt", {"n": n, "phase": s["phase"], "prompt_id": pid, "chars": len(text),
                                              "sent": res.prompt_tokens, "naive": built.naive_tokens,
                                              "output": res.output_tokens, "code_version": version,
                                              "techniques": built.techniques}, now)
            return {"reply": res.text, "code_version": version, "code": new_code if version else None,
                    "techniques": built.techniques, "layers": built.layers, "naive": built.naive_tokens,
                    "sent": res.prompt_tokens, "output": res.output_tokens, "meter": self.meter(sid),
                    "dedup_note": built.dedup_note}

    def save_code(self, sid: str, code: str) -> dict:
        if len(code) > 50_000:
            raise ServiceError("Code is too long")
        with self.db.lock(f"session:{sid}"):  # cross-instance on Postgres
            self._active(sid)
            now = self.clock()
            cur = self._current(sid)
            if code == cur["code"]:
                return {"code_version": cur["n"], "saved": False}
            if cur["source"] == "manual" and now - cur["ts"] < MANUAL_MERGE_WINDOW_S:
                self.db.x("UPDATE code_versions SET code=?, ts=? WHERE session_id=? AND n=?", (code, now, sid, cur["n"]))
                n = cur["n"]
            else:
                n = self._new_version(sid, code, "manual", now)
            self.db.log_event(sid, "code_edit", {"version": n, "chars": len(code)}, now)
            return {"code_version": n, "saved": True, "ts": now}

    def restore(self, sid: str, n: int) -> dict:
        with self.db.lock(f"session:{sid}"):  # cross-instance on Postgres
            s = self._active(sid)
            if s["bug"] and n < s["bug"]["version"]:
                self._flag(sid, "restore_pre_bug", "warn", f"Tried to restore v{n}, from before the regression", self.clock())
                raise ServiceError("Versions from before the regression are locked while you debug.", 403)
            row = self.db.one("SELECT code FROM code_versions WHERE session_id=? AND n=?", (sid, n))
            if not row:
                raise ServiceError("Version not found", 404)
            now = self.clock()
            v = self._new_version(sid, row["code"], "manual", now)
            self.db.log_event(sid, "restore", {"from": n, "version": v}, now)
            return {"code_version": v, "code": row["code"]}

    def run_tests(self, sid: str) -> dict:
        with self.db.lock(f"session:{sid}"):  # cross-instance on Postgres
            s = self._active(sid)
            ch = self.challenge(s["challenge_id"])
            cur = self._current(sid)
            now = self.clock()
            run = testrunner.run(cur["code"], ch, "public")
            self._store_run(sid, cur["n"], "public", run, now)
            self.db.log_event(sid, "test_run", {"version": cur["n"], "passed": run["passed"], "total": run["total"],
                                                "phase": s["phase"]}, now)
            notice = None
            if s["phase"] == "build" and run["public_total"] and run["public_passed"] == run["public_total"] and not s["bug"]:
                notice = self._inject_bug(sid, ch, cur, now)
            elif s["phase"] == "debug" and run["public_passed"] == run["public_total"]:
                self.db.log_event(sid, "debug_fixed_public", {"version": cur["n"]}, now)
            return {"run": testrunner.for_candidate(run), "bug": notice, "state": self.state(sid)}

    def _inject_bug(self, sid: str, ch: dict, cur: dict, now: float) -> dict | None:
        seed_ = self.bug_seed_override if self.bug_seed_override is not None else bugs.seed_for(sid)
        rec = bugs.inject(cur["code"], ch, seed_)
        if not rec:
            self.db.log_event(sid, "bug_skipped", {"reason": "no valid mutant"}, now)
            return None
        v = self._new_version(sid, rec.pop("mutant"), "bug", now + 0.001)
        rec["version"] = v
        rec["from_version"] = cur["n"]
        rec["injected_at"] = now
        self.db.x("UPDATE sessions SET bug=?, phase='debug' WHERE id=?", (json.dumps(rec), sid))
        self.db.log_event(sid, "bug_injected", {k: rec[k] for k in ("seed", "operator", "line", "version", "broken_tests")}, now)
        return {"injected": True, "version": v, "broken_public": len(rec["broken_public"]),
                "description": "All public tests passed. A regression has now been introduced into your code: "
                               "run the tests, find the bug and fix it."}

    def _store_run(self, sid: str, version: int, scope: str, run: dict, now: float) -> None:
        self.db.x("INSERT INTO test_runs(session_id, code_version, scope, results, passed, total, ts) VALUES (?,?,?,?,?,?,?)",
                  (sid, version, scope, json.dumps(run), run["passed"], run["total"], now))

    def submit(self, sid: str, reason: str = "candidate") -> dict:
        s = self._session(sid)
        if s["status"] != "active":
            return self.score(sid)
        ch = self.challenge(s["challenge_id"])
        cur = self._current(sid)
        now = min(self.clock(), s["ends_at"]) if reason == "time_expired" else self.clock()
        run = testrunner.run(cur["code"], ch, "all")
        self._store_run(sid, cur["n"], "all", run, now)
        status = "expired" if reason == "time_expired" else "submitted"
        self.db.x("UPDATE sessions SET status=?, phase='done', submitted_at=? WHERE id=?", (status, now, sid))
        self.db.log_event(sid, "submitted", {"reason": reason, "version": cur["n"], "passed": run["passed"],
                                             "total": run["total"]}, now)
        if run["total"] and run["passed"] == run["total"]:  # solved: every public and hidden test passes
            from . import karma  # local import: karma imports this module
            awarded = karma.on_solve(self, s.get("user_id"), ch)
            if awarded:
                self.db.log_event(sid, "karma_awarded", {"amount": awarded, "reason": "solve"}, now)
        return self.rescore(sid)

    def integrity(self, sid: str, type_: str, detail: str) -> dict:
        allowed = {"paste": "info", "large_paste": "warn", "focus_lost": "info", "focus_long": "warn", "devtools": "warn"}
        if type_ not in allowed:
            raise ServiceError("Unknown integrity event")
        self._flag(sid, type_, allowed[type_], detail[:300], self.clock())
        return {"ok": True}

    def _flag(self, sid: str, type_: str, severity: str, detail: str, now: float) -> None:
        self.db.x("INSERT INTO integrity(session_id, type, severity, detail, ts) VALUES (?,?,?,?,?)", (sid, type_, severity, detail, now))
        self.db.log_event(sid, "integrity", {"type": type_, "severity": severity, "detail": detail}, now)

    def _integrity_scan(self, sid: str, text: str, now: float) -> None:
        for pat, sev, label in INJECTION_PATTERNS:
            m = pat.search(text)
            if m:
                self._flag(sid, "prompt_" + ("injection" if sev == "high" else "probe"), sev, f'{label}: "{m.group(0)}"', now)

    # ================================================================ scoring & review
    def rescore(self, sid: str) -> dict:
        s = self._session(sid)
        ch = self.challenge(s["challenge_id"])
        data = scoring.compute(self, s, ch)
        self.db.x("INSERT INTO scores(session_id, data, computed_at) VALUES (?,?,?) "
                  "ON CONFLICT(session_id) DO UPDATE SET data=excluded.data, computed_at=excluded.computed_at",
                  (sid, json.dumps(data), self.clock()))
        return self.score(sid)

    def score(self, sid: str) -> dict | None:
        row = self.db.one("SELECT data FROM scores WHERE session_id=?", (sid,))
        if not row:
            return None
        ovs = [dict(r) for r in self.db.q("SELECT * FROM overrides WHERE session_id=? ORDER BY id", (sid,))]
        return self._apply_overrides(json.loads(row["data"]), ovs)

    def scores_bulk(self) -> dict[str, dict]:
        """Every session's score (overrides applied) in two queries; for cohort-wide pages."""
        ovs: dict[str, list[dict]] = {}
        for r in self.db.q("SELECT * FROM overrides ORDER BY id"):
            ovs.setdefault(r["session_id"], []).append(dict(r))
        return {r["session_id"]: self._apply_overrides(json.loads(r["data"]), ovs.get(r["session_id"], []))
                for r in self.db.q("SELECT session_id, data FROM scores")}

    @staticmethod
    def _apply_overrides(data: dict, ovs: list[dict]) -> dict:
        latest = {}
        for o in ovs:
            latest[o["component"]] = o
        for comp in data["components"]:
            o = latest.get(comp["key"])
            comp["ai_points"] = comp["points"]
            if o:
                comp["points"] = round(min(comp["max"], max(0.0, o["points"])), 1)
                comp["override"] = {"points": o["points"], "reason": o["reason"], "reviewer": o["reviewer"], "ts": o["ts"]}
        data["total"] = round(sum(c["points"] for c in data["components"]), 1)
        data["overrides"] = ovs
        return data

    def override(self, sid: str, component: str, points: float, reason: str, reviewer: str) -> dict:
        data = self.score(sid)
        if not data:
            raise ServiceError("Session has not been scored yet", 409)
        comp = next((c for c in data["components"] if c["key"] == component), None)
        if not comp:
            raise ServiceError("Unknown score component")
        if not (0 <= points <= comp["max"]):
            raise ServiceError(f"Points must be between 0 and {comp['max']}")
        if len(reason.strip()) < 10:
            raise ServiceError("Give a reason of at least 10 characters")
        now = self.clock()
        self.db.x("INSERT INTO overrides(session_id, component, points, reason, reviewer, ts) VALUES (?,?,?,?,?,?)",
                  (sid, component, points, reason.strip(), reviewer.strip() or "reviewer", now))
        self.db.log_event(sid, "score_override", {"component": component, "from": comp["points"], "to": points,
                                                  "reviewer": reviewer}, now)
        return self.score(sid)

    def review(self, sid: str) -> dict:
        """Evaluator view: everything, including hidden tests and the bug record."""
        s = self._session(sid)
        return {
            "session": {k: s[k] for k in ("id", "candidate_name", "challenge_id", "status", "phase", "started_at",
                                          "ends_at", "submitted_at", "persona")},
            "bug": s["bug"],
            "versions": self._versions(sid),
            "prompts": self._prompts(sid),
            "ledger": [dict(r) | {"layers": json.loads(r["layers"])} for r in
                       self.db.q("SELECT * FROM token_ledger WHERE session_id=? ORDER BY id", (sid,))],
            "runs": [dict(r) | {"results": json.loads(r["results"])} for r in
                     self.db.q("SELECT * FROM test_runs WHERE session_id=? ORDER BY id", (sid,))],
            "integrity": [dict(r) for r in self.db.q("SELECT * FROM integrity WHERE session_id=? ORDER BY id", (sid,))],
            "events": self.db.events(sid),
            "meter": self.meter(sid),
            "score": self.score(sid),
        }

    def owner(self, sid: str) -> str | None:
        row = self.db.one("SELECT user_id FROM sessions WHERE id=?", (sid,))
        if not row:
            raise ServiceError("Session not found", 404)
        return row["user_id"]

    def my_sessions(self, user_id: str) -> list[dict]:
        titles = {c["id"]: c["title"] for c in self.challenges()}
        return [dict(r) | {"challenge_title": titles.get(r["challenge_id"], r["challenge_id"])} for r in self.db.q(
            "SELECT id, candidate_name, challenge_id, status, started_at, submitted_at FROM sessions "
            "WHERE user_id=? ORDER BY started_at DESC", (user_id,))]

    def candidate_review(self, sid: str) -> dict:
        """The scorecard a candidate may see for their own session: same breakdown, but only after
        submission (it reveals the bug), without hidden-test content (challenges can be retaken),
        integrity notes, or the identity of the reviewer who adjusted a score."""
        s = self._session(sid)
        if s["status"] == "active":
            raise ServiceError("Your scorecard is available once you submit.", 409)
        ch = self.challenge(s["challenge_id"])
        hidden = {t["id"] for t in ch["tests"] if t["visibility"] == "hidden"}
        full = self.review(sid)
        score = full["score"]
        if score:
            for comp in score["components"]:
                for d in comp["details"]:
                    if any(str(e).split(":")[0] in hidden for e in d["evidence"]):
                        n = len(d["evidence"])
                        d["evidence"] = [f"{n} hidden test{'s' if n > 1 else ''}"]
                if comp.get("override"):
                    comp["override"] = {**comp["override"], "reviewer": "an admin"}
            score["overrides"] = [{**o, "reviewer": "an admin"} for o in score.get("overrides", [])]
            score["integrity"] = []
        bug = dict(full["bug"]) if full["bug"] else None
        if bug:
            bug["broken_tests"] = [t for t in bug["broken_tests"] if t not in hidden] + (
                [f"{sum(t in hidden for t in full['bug']['broken_tests'])} hidden"] if any(t in hidden for t in full["bug"]["broken_tests"]) else [])
            bug.pop("passed_before", None)
        return {
            "challenge_private": is_private(ch),
            "session": full["session"], "bug": bug, "versions": full["versions"],
            "prompts": full["prompts"], "ledger": full["ledger"], "meter": full["meter"], "score": score,
            "events": [e for e in full["events"] if e["type"] not in ("integrity", "score_override")],
            "integrity": [], "runs": [], "viewer": "candidate",
        }

    def scorecards(self) -> list[dict]:
        """All sessions for the evaluator overview: a fixed handful of queries however many sessions exist."""
        budgets = {c["id"]: c["token_budget"] for c in self.challenges()}
        scores = self.scores_bulk()
        tok = {r["session_id"]: r for r in self.db.q(
            "SELECT session_id, COUNT(*) AS requests, SUM(sent_tokens + output_tokens) AS used, "
            "SUM(naive_tokens + output_tokens) AS naive, SUM(cost_usd) AS cost FROM token_ledger "
            "WHERE purpose='chat' GROUP BY session_id")}
        flags = {r["session_id"]: r for r in self.db.q(
            "SELECT session_id, COUNT(*) AS c, SUM(CASE WHEN severity='high' THEN 1 ELSE 0 END) AS h "
            "FROM integrity GROUP BY session_id")}
        out = []
        for s in self.db.q("SELECT * FROM sessions ORDER BY started_at"):
            sc, t, f = scores.get(s["id"]), tok.get(s["id"]), flags.get(s["id"])
            used, naive = int(t["used"]) if t else 0, int(t["naive"]) if t else 0
            out.append({
                "id": s["id"], "candidate_name": s["candidate_name"], "challenge_id": s["challenge_id"],
                "status": s["status"], "persona": s["persona"], "started_at": s["started_at"],
                "duration_min": round(((s["submitted_at"] or self.clock()) - s["started_at"]) / 60, 1),
                "total": sc["total"] if sc else None,
                "components": {c["key"]: c["points"] for c in sc["components"]} if sc else {},
                "efficiency": sc.get("efficiency") if sc else None,
                "tokens": {"used": used, "budget": budgets.get(s["challenge_id"], 0), "saved": max(0, naive - used),
                           "naive": naive, "requests": int(t["requests"]) if t else 0,
                           "cost_usd": round(float(t["cost"]), 6) if t else 0.0},
                "integrity": {"count": int(f["c"]) if f else 0, "high": int(f["h"] or 0) if f else 0},
            })
        return out


def _distinct_words(ch: dict, failing_ids: list[str]) -> list[str]:
    """Words that name what broke: present in failing test names, absent from passing ones."""
    fail = {t["id"] for t in ch["tests"] if t["id"] in failing_ids}
    words = lambda names: {w for n in names for w in re.findall(r"[a-z]{5,}", n.lower())}
    bad = words(t["name"] for t in ch["tests"] if t["id"] in fail)
    good = words(t["name"] for t in ch["tests"] if t["id"] not in fail)
    return sorted(bad - good)
