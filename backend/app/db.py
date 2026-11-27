"""Persistence: Supabase Postgres in production, SQLite for local runs and quick tests.

`Database(target)` picks the backend: a `postgres://` / `postgresql://` URL gives Postgres (pooled
connections, advisory locks that work across server instances); anything else is a SQLite file.
Application SQL is written once with `?` (positional) or `:name` (named) placeholders and translated
for psycopg. JSON documents are stored as text so both backends return identical Python values.

The `events` table is the append-only source of truth; the other tables are materialised views of it
kept for fast reads.
"""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
import uuid
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    created_at REAL NOT NULL DEFAULT 0,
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
    model_seen_version INTEGER,
    persona TEXT,                      -- set for synthetic candidates
    user_id TEXT                       -- Supabase user who owns the session (NULL = synthetic)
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
    phase TEXT NOT NULL,
    text TEXT NOT NULL,
    reply TEXT,
    code_version INTEGER,
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS token_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    prompt_id INTEGER,
    purpose TEXT NOT NULL,
    model TEXT NOT NULL,
    naive_tokens INTEGER NOT NULL,
    sent_tokens INTEGER NOT NULL,
    cached_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cost_usd REAL NOT NULL,
    layers TEXT NOT NULL,
    ts REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS test_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    code_version INTEGER NOT NULL,
    scope TEXT NOT NULL,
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
    session_id TEXT NOT NULL UNIQUE,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    challenge_id TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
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
    user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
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
    severity TEXT NOT NULL,
    detail TEXT NOT NULL,
    ts REAL NOT NULL
);
"""

# Postgres: same tables, native types. Epoch-second timestamps stay double precision so the
# application code is identical on both backends.
PG_SCHEMA = (
    SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
    .replace(" REAL", " DOUBLE PRECISION")
    + """
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_sessions_challenge ON sessions(challenge_id);
CREATE INDEX IF NOT EXISTS ix_posts_author ON posts(author_id);
CREATE INDEX IF NOT EXISTS ix_karma_post ON karma_events(post_id);
-- short leases that serialise work on one session across server instances (see PostgresDatabase.lock)
CREATE TABLE IF NOT EXISTS app_locks (
    key TEXT PRIMARY KEY,
    holder TEXT NOT NULL,
    expires_at DOUBLE PRECISION NOT NULL
);
"""
)

# tables whose id is generated: INSERTs into these return the new id
SERIAL_TABLES = {"events", "code_versions", "prompts", "token_ledger", "test_runs", "overrides",
                 "post_comments", "karma_events", "integrity"}
APP_TABLES = ["challenges", "sessions", "events", "code_versions", "prompts", "token_ledger", "test_runs",
              "scores", "overrides", "posts", "post_likes", "post_comments", "karma_events", "integrity"]


class Database:
    """Factory: Database("postgresql://...") -> PostgresDatabase, Database(path) -> SQLite."""

    def __new__(cls, target: str | Path, **kw: Any):
        if cls is Database:
            if str(target).startswith(("postgres://", "postgresql://")):
                return super().__new__(PostgresDatabase)
            return super().__new__(SqliteDatabase)
        return super().__new__(cls)

    kind = "base"

    # ---- shared helpers ------------------------------------------------------
    def one(self, sql: str, params: tuple | dict = ()) -> Any:
        rows = self.q(sql, params)
        return rows[0] if rows else None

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


# ============================================================================ SQLite
class SqliteDatabase(Database):
    kind = "sqlite"

    def __init__(self, path: Path | str, **_: Any):
        self.path = str(path)
        self._lock = threading.RLock()
        self._session_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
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
        ccols = {r["name"] for r in self._conn.execute("PRAGMA table_info(challenges)").fetchall()}
        if "created_at" not in ccols:
            self._conn.execute("ALTER TABLE challenges ADD COLUMN created_at REAL NOT NULL DEFAULT 0")
            self._conn.execute("UPDATE challenges SET created_at = rowid")  # keep the original order
        self._conn.execute("CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)")

    @contextmanager
    def tx(self) -> Iterator["SqliteDatabase"]:
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield _SqliteTx(self._conn)
                self._conn.execute("COMMIT")
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise

    def q(self, sql: str, params: tuple | dict = ()) -> list[Any]:
        with self._lock:
            return self._conn.execute(sql, params).fetchall()

    def x(self, sql: str, params: tuple | dict = ()) -> int:
        with self._lock:
            return self._conn.execute(sql, params).lastrowid

    @contextmanager
    def lock(self, key: str) -> Iterator[None]:
        with self._session_locks[key]:
            yield

    @staticmethod
    def json_num(expr: str, key: str) -> str:
        return f"json_extract({expr}, '$.{key}')"


class _SqliteTx:
    def __init__(self, conn: sqlite3.Connection):
        self._conn = conn

    def execute(self, sql: str, params: tuple | dict = ()):
        return self._conn.execute(sql, params)


# ============================================================================ Postgres
_NAMED = re.compile(r"(?<![:\w]):([A-Za-z_]\w*)")
_INSERT_TABLE = re.compile(r"^\s*INSERT\s+INTO\s+(\w+)", re.I)


def to_pg(sql: str) -> str:
    """Translate `?` / `:name` placeholders to psycopg's `%s` / `%(name)s` (escaping literal %)."""
    sql = sql.replace("%", "%%")
    sql = _NAMED.sub(r"%(\1)s", sql)
    return sql.replace("?", "%s")


class PostgresDatabase(Database):
    kind = "postgres"

    def __init__(self, url: str, schema: str | None = None, create: bool = True, max_size: int = 10, **_: Any):
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool

        self.schema = schema

        def configure(conn):  # runs once per new pooled connection
            if schema:
                conn.execute(f'SET search_path TO "{schema}"')

        # prepare_threshold=None: no server-side prepared statements (safe behind Supabase's pooler)
        self.pool = ConnectionPool(url, min_size=1, max_size=max_size, open=True, configure=configure,
                                   kwargs={"autocommit": True, "row_factory": dict_row, "prepare_threshold": None})
        if create:
            with self.pool.connection() as c:
                if schema:
                    c.execute(f'CREATE SCHEMA IF NOT EXISTS "{schema}"')
                    c.execute(f'SET search_path TO "{schema}"')
                c.execute(PG_SCHEMA)

    def close(self) -> None:
        self.pool.close()

    def q(self, sql: str, params: tuple | dict = ()) -> list[dict]:
        with self.pool.connection() as c:
            return c.execute(to_pg(sql), params or None).fetchall()

    def x(self, sql: str, params: tuple | dict = ()) -> int:
        pg = to_pg(sql)
        m = _INSERT_TABLE.match(sql)
        returning = bool(m and m.group(1).lower() in SERIAL_TABLES and "returning" not in sql.lower())
        with self.pool.connection() as c:
            cur = c.execute(pg + (" RETURNING id" if returning else ""), params or None)
            return cur.fetchone()["id"] if returning else cur.rowcount

    @contextmanager
    def tx(self) -> Iterator["_PgTx"]:
        with self.pool.connection() as c:
            with c.transaction():
                yield _PgTx(c)

    @contextmanager
    def lock(self, key: str, ttl: float = 180.0, wait: float = 120.0) -> Iterator[None]:
        """Cross-instance mutual exclusion on a key (e.g. one session) using a lease row.

        Unlike an advisory lock it holds no database connection while the work runs (a prompt or test
        run can take many seconds), so it works behind Supabase's transaction pooler and can't exhaust
        the connection pool. A lease whose holder crashed simply expires after `ttl` seconds."""
        holder = uuid.uuid4().hex
        deadline = time.monotonic() + wait
        delay = 0.05
        while True:
            now = time.time()
            got = self.one(
                "INSERT INTO app_locks(key, holder, expires_at) VALUES (?,?,?) "
                "ON CONFLICT (key) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at "
                "WHERE app_locks.expires_at < ? RETURNING holder",
                (key, holder, now + ttl, now))
            if got and got["holder"] == holder:
                break
            if time.monotonic() > deadline:
                raise TimeoutError(f"Timed out waiting for lock {key}")
            time.sleep(delay)
            delay = min(delay * 2, 0.5)
        try:
            yield
        finally:
            self.x("DELETE FROM app_locks WHERE key=? AND holder=?", (key, holder))

    @staticmethod
    def json_num(expr: str, key: str) -> str:
        return f"(({expr})::jsonb ->> '{key}')::double precision"


class _PgTx:
    def __init__(self, conn):
        self._conn = conn

    def execute(self, sql: str, params: tuple | dict = ()):
        return self._conn.execute(to_pg(sql), params or None)
