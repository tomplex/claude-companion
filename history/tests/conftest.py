"""Shared pytest fixtures for history tests."""

import os
import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

FIXTURE_DIR = Path(__file__).parent / "fixtures"

# Old timestamp used to back-date fixture JSONLs so the indexer's live-session
# heuristic (mtime < 60s ago) doesn't skip them. 2023-11-14, comfortably old.
OLD_MTIME = 1700000000


@pytest.fixture(autouse=True)
def _no_real_user_state(tmp_path, monkeypatch):
    """Indexing copies each transcript into the archive: without this every
    test that indexes a fixture writes it into the real ~/.claude/projects-archive.
    The CLI also loads the user's key file, which would hand tests a live API
    key and the user's model choice."""
    monkeypatch.setattr("history.indexer.ARCHIVE_DIR", tmp_path / "archive")
    monkeypatch.setenv("CLAUDE_HISTORY_ENV", str(tmp_path / "no-such.env"))
    monkeypatch.delenv("CLAUDE_HISTORY_MODEL", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr("history.indexer._anthropic_client", None)


@pytest.fixture
def fixture_dir() -> Path:
    """Path to the JSONL fixtures directory. Back-dates every fixture's
    mtime so the indexer doesn't classify them as live sessions."""
    for p in FIXTURE_DIR.glob("*.jsonl"):
        os.utime(p, (OLD_MTIME, OLD_MTIME))
    return FIXTURE_DIR


@pytest.fixture
def in_memory_db() -> Iterator[sqlite3.Connection]:
    """A fresh in-memory SQLite with the history schema applied."""
    from history.db import apply_schema

    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    apply_schema(conn)
    yield conn
    conn.close()
