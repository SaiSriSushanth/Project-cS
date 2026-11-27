"""Test database selection.

By default every test uses a throwaway SQLite file (fast, offline). Set TEST_DATABASE_URL to a Postgres
URL (Supabase *session* pooler, port 5432, because per-test schemas rely on a session-level search_path)
to run the same suite against Postgres: each test gets its own fresh schema, dropped when the test ends,
so the real tables are never touched and pooler connections are released straight away.
"""
import os
import uuid

import pytest

import app.db as appdb

PG_URL = os.environ.get("TEST_DATABASE_URL", "").strip()
_created: list = []

# Never let a test run reach the production database: backend/.env's DATABASE_URL would otherwise be
# picked up when app.main is imported. An existing (empty) variable stops python-dotenv overriding it.
os.environ["DATABASE_URL"] = ""

if PG_URL:
    def _pg_database(_target=None, **_kw):
        db = appdb.PostgresDatabase(PG_URL, schema=f"cs_test_{uuid.uuid4().hex[:10]}", max_size=2)
        _created.append(db)
        return db

    # tests (and app.main) import `Database` after conftest runs, so they get the Postgres factory
    appdb.Database = _pg_database  # type: ignore[assignment]


def _drop(db) -> None:
    try:
        with db.pool.connection() as c:
            c.execute(f'DROP SCHEMA IF EXISTS "{db.schema}" CASCADE')
    finally:
        db.close()


@pytest.fixture(autouse=True)
def _cleanup_pg_schemas():
    start = len(_created)
    yield
    while len(_created) > start:
        _drop(_created.pop())


def pytest_sessionfinish(session, exitstatus):
    while _created:
        _drop(_created.pop())
