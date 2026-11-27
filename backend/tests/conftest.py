"""Tests run against Supabase Postgres, each in its own throwaway schema.

URL: TEST_DATABASE_URL if set, otherwise backend/.env's DATABASE_URL switched to the *session* pooler
(port 5432). Per-test schemas rely on a per-connection search_path, which the transaction pooler (6543)
does not keep. Every schema is dropped when its test ends, so real tables are never touched.
"""
import os
import uuid

import pytest
from dotenv import dotenv_values

import app.db as appdb

_env = dotenv_values(os.path.join(os.path.dirname(__file__), "..", ".env"))
PG_URL = (os.environ.get("TEST_DATABASE_URL") or "").strip() or \
    (_env.get("DATABASE_URL") or "").strip().replace(".pooler.supabase.com:6543/", ".pooler.supabase.com:5432/")
if not PG_URL:
    raise pytest.UsageError("Set TEST_DATABASE_URL (Supabase session pooler, port 5432) or DATABASE_URL in backend/.env")

# app.main must never open the production tables during tests
os.environ["DATABASE_URL"] = ""
_RealDatabase = appdb.Database
_created: list = []


def make_db():
    db = _RealDatabase(PG_URL, schema=f"cs_test_{uuid.uuid4().hex[:10]}", max_size=2)
    _created.append(db)
    return db


# app.main does `Database(settings.database_url)` at import: give it a throwaway schema too
appdb.Database = lambda *_a, **_k: make_db()  # type: ignore[assignment]


def _drop(db) -> None:
    try:
        with db.pool.connection() as c:
            c.execute(f'DROP SCHEMA IF EXISTS "{db.schema}" CASCADE')
    finally:
        db.close()


@pytest.fixture
def db():
    """A fresh, empty database for one test."""
    return make_db()


@pytest.fixture(autouse=True)
def _isolation(monkeypatch):
    from app import auth
    monkeypatch.setattr(auth, "account_lookup", None)  # test users are fake JWT subjects, not real accounts
    start = len(_created)
    yield
    while len(_created) > start:
        _drop(_created.pop())


def pytest_sessionfinish(session, exitstatus):
    while _created:
        _drop(_created.pop())
