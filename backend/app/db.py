"""SQLite persistence. The `events` table is the append-only source of truth;
the other tables are materialised views of it kept for fast reads."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    candidate_name TEXT NOT NULL,
    challenge_id TEXT NOT NULL REFERENCES challenges(id),
    status TEXT NOT NULL,              -- active | submitted | expired
    phase TEXT NOT NULL,               -- build | debug | done
    started_at REAL NOT NULL,
    ends_at REAL NOT NULL,
    submitted_at REAL,
    bug TEXT,                          -- JSON: injected bug record
    model_seen_version INTEGER,        -- last code version the model has seen
    persona TEXT,                      -- set for synthetic candidates
    user_id TEXT                       -- Supabase user who owns the session (NULL = synthetic/local)
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    ts REAL NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_events_session ON events(session_id, id);
CREATE TABLE IF NOT EXISTS code_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    n INTEGER NOT NULL,
    code TEXT NOT NULL,
    source TEXT NOT NULL,              -- seed | ai | manual | bug
    ts REAL NOT NULL,
    UNIQUE(session_id, n)
);
CREATE TABLE IF NOT EXISTS prompts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    n INTEGER NOT NULL,
    phase TEXT NOT NULL,               -- build | debug
    text TEXT NOT NULL,
    reply TEXT,
    code_version INTEGER,
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS token_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    prompt_id INTEGER,
    purpose TEXT NOT NULL,             -- chat | judge
    model TEXT NOT NULL,
    naive_tokens INTEGER NOT NULL,     -- what a full-history prompt would have cost
    sent_tokens INTEGER NOT NULL,      -- prompt tokens actually sent
    cached_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    layers TEXT NOT NULL,              -- JSON breakdown per context layer
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS test_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    code_version INTEGER NOT NULL,
    scope TEXT NOT NULL,               -- public | all | bugcheck
    results TEXT NOT NULL,
    passed INTEGER NOT NULL,
    total INTEGER NOT NULL,
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS scores (
    session_id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    computed_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    component TEXT NOT NULL,
    points REAL NOT NULL,
    reason TEXT NOT NULL,
    reviewer TEXT NOT NULL,
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL UNIQUE,   -- one public post per assessment
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    challenge_id TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,             -- JSON snapshot of what was made public
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_posts_created ON posts(created_at);
CREATE TABLE IF NOT EXISTS post_likes (
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS post_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_comments_post ON post_comments(post_id, id);
CREATE TABLE IF NOT EXISTS karma_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,             -- whose balance changes
    amount INTEGER NOT NULL,           -- signed
    kind TEXT NOT NULL,                -- like | unlike | gift_received | gift_sent
    from_user_id TEXT,
    from_name TEXT,
    post_id TEXT,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_karma_user ON karma_events(user_id, id);
CREATE TABLE IF NOT EXISTS integrity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,            -- info | warn | high
    detail TEXT NOT NULL,
    ts REAL NOT NULL
);
"""


class Database:
    def __init__(self, path: Path | str):
        self.path = str(path)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(SCHEMA)
        self._migrate()

    def _migrate(self) -> None:
        """Additive migrations for databases created by earlier versions."""
        cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(sessions)").fetchall()}
        if "user_id" not in cols:
            self._conn.execute("ALTER TABLE sessions ADD COLUMN user_id TEXT")
        self._conn.execute("CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)")

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield self._conn
                self._conn.execute("COMMIT")
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise

    def q(self, sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn.execute(sql, params).fetchall()

    def one(self, sql: str, params: tuple | dict = ()) -> sqlite3.Row | None:
        rows = self.q(sql, params)
        return rows[0] if rows else None

    def x(self, sql: str, params: tuple | dict = ()) -> int:
        with self._lock:
            cur = self._conn.execute(sql, params)
            return cur.lastrowid

    # ---- event log -------------------------------------------------------
    def log_event(self, session_id: str, type_: str, payload: dict[str, Any], ts: float | None = None) -> int:
        return self.x(
            "INSERT INTO events(session_id, ts, type, payload) VALUES (?,?,?,?)",
            (session_id, ts if ts is not None else time.time(), type_, json.dumps(payload)),
        )

    def events(self, session_id: str) -> list[dict[str, Any]]:
        return [
            {"id": r["id"], "ts": r["ts"], "type": r["type"], "payload": json.loads(r["payload"])}
            for r in self.q("SELECT * FROM events WHERE session_id=? ORDER BY id", (session_id,))
        ]
