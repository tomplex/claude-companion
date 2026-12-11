import shutil
from unittest.mock import MagicMock, patch

from history.cli import main


def _fake_anthropic():
    client = MagicMock()
    blk = MagicMock()
    blk.type = "tool_use"
    blk.name = "save_session_summary"
    blk.input = {"summary": "x", "tags": ["a", "b", "c"]}
    m = MagicMock()
    m.content = [blk]
    client.messages.create.return_value = m
    return client


def test_cli_help_no_verb(capsys):
    rc = main([])
    out = capsys.readouterr().out
    assert rc == 2
    assert "verbs:" in out


def test_cli_unknown_verb(capsys):
    rc = main(["whoami"])
    out = capsys.readouterr().out
    assert rc != 0
    assert "unknown verb" in out.lower()


def test_cli_backfill(tmp_path, fixture_dir, capsys):
    proj_dir = tmp_path / "projects"
    cwd_dir = proj_dir / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "short_session.jsonl", cwd_dir / "s1.jsonl")
    # Back-date so live-skip doesn't fire
    import os

    os.utime(cwd_dir / "s1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    with patch("history.indexer.get_anthropic_client", return_value=_fake_anthropic()):
        rc = main(["backfill", "--projects-dir", str(proj_dir), "--db-path", str(db_path), "--workers", "1"])
    out = capsys.readouterr().out
    assert rc == 0
    assert "scanned 1" in out.lower() or '"scanned": 1' in out


def test_cli_search(tmp_path, fixture_dir, capsys):
    proj_dir = tmp_path / "projects"
    cwd_dir = proj_dir / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "normal_session.jsonl", cwd_dir / "n1.jsonl")
    import os

    os.utime(cwd_dir / "n1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    with patch("history.indexer.get_anthropic_client", return_value=_fake_anthropic()):
        main(["backfill", "--projects-dir", str(proj_dir), "--db-path", str(db_path), "--workers", "1"])
    capsys.readouterr()  # discard backfill output
    rc = main(["search", "investigate", "--db-path", str(db_path)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "normal-001" in out


def test_cli_stats(tmp_path, capsys):
    db_path = tmp_path / "h.db"
    rc = main(["stats", "--db-path", str(db_path)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "sessions" in out.lower()


def test_cli_hook_delegates_to_run_hook(monkeypatch):
    import io

    monkeypatch.setattr("sys.stdin", io.StringIO(""))
    rc = main(["hook"])
    assert rc == 0


def test_cli_clean_removes_missing_files(tmp_path, capsys):
    from history.db import connect

    db_path = tmp_path / "h.db"
    conn = connect(db_path)
    conn.execute(
        "INSERT INTO sessions(session_id, jsonl_path, project_path, started_at, ended_at, "
        "duration_s, user_msg_count, asst_msg_count, tool_use_count, indexed_at, "
        "mechanical_version, source_mtime, source_size, files_touched, notable_cmds, "
        "tool_use_counts) "
        "VALUES ('orphan', '/nope/missing.jsonl', '/p', 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, '[]', '[]', '{}')"
    )
    conn.commit()
    conn.close()
    rc = main(["clean", "--db-path", str(db_path)])
    assert rc == 0
    out = capsys.readouterr().out
    assert "1 row" in out.lower() or "removed 1" in out.lower()
    conn = connect(db_path)
    assert conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0] == 0
    conn.close()


def test_cli_backfill_dry_run_without_projects_dir(tmp_path, capsys):
    """Regression: --dry-run with no --projects-dir crashed with AttributeError
    because find_jsonl_files(None) doesn't work; we now resolve to the default."""
    # Point at a real (empty) dir so the test is deterministic
    proj_dir = tmp_path / "empty-projects"
    proj_dir.mkdir()
    rc = main(["backfill", "--dry-run", "--projects-dir", str(proj_dir)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "would scan 0 jsonl files" in out
    # Now check the no-projects-dir path doesn't crash. We can't predict the
    # count (depends on the real user's ~/.claude/projects), so just assert
    # no exception and rc=0.
    rc2 = main(["backfill", "--dry-run"])
    assert rc2 == 0


def test_cli_show_prints_the_session_and_a_slice_of_its_messages(tmp_path, fixture_dir, capsys):
    import json
    import os

    cwd_dir = tmp_path / "projects" / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "normal_session.jsonl", cwd_dir / "n1.jsonl")
    os.utime(cwd_dir / "n1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    with patch("history.indexer.get_anthropic_client", return_value=_fake_anthropic()):
        main(["backfill", "--projects-dir", str(tmp_path / "projects"), "--db-path", str(db_path), "--workers", "1"])
    capsys.readouterr()  # discard backfill output

    rc = main(["show", "normal-001", "--db-path", str(db_path)])
    whole = json.loads(capsys.readouterr().out)
    assert rc == 0
    assert whole["session_id"] == "normal-001"
    assert whole["total_messages"] == len(whole["messages"]) > 1
    assert {m["role"] for m in whole["messages"]} >= {"user", "assistant"}

    main(["show", "normal-001", "--db-path", str(db_path), "--offset", "1", "--limit", "1"])
    one = json.loads(capsys.readouterr().out)
    assert one["messages"] == whole["messages"][1:2]
    assert one["total_messages"] == whole["total_messages"]


def test_cli_show_unknown_session_exits_1(tmp_path, capsys):
    assert main(["show", "nope", "--db-path", str(tmp_path / "h.db")]) == 1
    assert capsys.readouterr().out == ""


def test_cli_loads_the_key_file_named_by_env(tmp_path, monkeypatch):
    import os

    env_file = tmp_path / "history.env"
    env_file.write_text("CLAUDE_HISTORY_TEST_MARKER=from-file\n")
    monkeypatch.setenv("CLAUDE_HISTORY_ENV", str(env_file))
    monkeypatch.setenv("CLAUDE_HISTORY_TEST_MARKER", "x")  # so teardown removes what main() loads
    monkeypatch.delenv("CLAUDE_HISTORY_TEST_MARKER")
    main([])
    assert os.environ["CLAUDE_HISTORY_TEST_MARKER"] == "from-file"


def test_cli_search_without_words_lists_sessions_in_a_date_range(tmp_path, fixture_dir, capsys):
    import os

    cwd_dir = tmp_path / "projects" / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "normal_session.jsonl", cwd_dir / "n1.jsonl")
    os.utime(cwd_dir / "n1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    with patch("history.indexer.get_anthropic_client", return_value=_fake_anthropic()):
        main(["backfill", "--projects-dir", str(tmp_path / "projects"), "--db-path", str(db_path), "--workers", "1"])
    capsys.readouterr()  # discard backfill output

    def listed(*args):
        assert main(["search", "--db-path", str(db_path), *args]) == 0
        return capsys.readouterr().out

    assert "normal-001" in listed("--since", "2000-01-01")
    assert "normal-001" in listed("--since", "2000-01-01", "--until", "2100-01-01")
    assert listed("--until", "2000-01-01") == ""
    assert listed("--since", "2100-01-01") == ""
    # The same bounds narrow a search with words.
    assert "normal-001" in listed("investigate", "--since", "2000-01-01")
    assert listed("investigate", "--since", "2100-01-01") == ""


def test_cli_summarizes_on_the_model_the_environment_names(tmp_path, fixture_dir, monkeypatch, capsys):
    import os

    cwd_dir = tmp_path / "projects" / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "normal_session.jsonl", cwd_dir / "n1.jsonl")
    os.utime(cwd_dir / "n1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    monkeypatch.setenv("CLAUDE_HISTORY_MODEL", "model-x")
    client = _fake_anthropic()
    with patch("history.indexer.get_anthropic_client", return_value=client):
        main(["backfill", "--projects-dir", str(tmp_path / "projects"), "--db-path", str(db_path), "--workers", "1"])
        assert client.messages.create.call_args.kwargs["model"] == "model-x"
        # A flag on the run still wins.
        main(["resummarize", "--all", "--model", "model-y", "--db-path", str(db_path), "--workers", "1"])
        assert client.messages.create.call_args.kwargs["model"] == "model-y"
    capsys.readouterr()
    main(["stats", "--db-path", str(db_path)])
    assert "summary model: model-x" in capsys.readouterr().out


def test_cli_a_refused_session_is_settled_and_not_billed_again(tmp_path, fixture_dir, capsys):
    import os

    from history.db import connect

    cwd_dir = tmp_path / "projects" / "-Users-tom-dev-foo"
    cwd_dir.mkdir(parents=True)
    shutil.copy(fixture_dir / "normal_session.jsonl", cwd_dir / "n1.jsonl")
    os.utime(cwd_dir / "n1.jsonl", (1700000000, 1700000000))
    db_path = tmp_path / "h.db"
    backfill = ["backfill", "--projects-dir", str(tmp_path / "projects"), "--db-path", str(db_path), "--workers", "1"]

    refusing = MagicMock()
    refusing.messages.create.return_value = MagicMock(content=[], stop_reason="refusal")
    with patch("history.indexer.get_anthropic_client", return_value=refusing):
        main(backfill)
        main(backfill)
    assert refusing.messages.create.call_count == 1
    conn = connect(db_path)
    summary, model = conn.execute("SELECT summary, summary_model FROM sessions").fetchone()
    assert summary and model is None

    # A session that already has a model summary keeps it when a later run is refused.
    with patch("history.indexer.get_anthropic_client", return_value=_fake_anthropic()):
        main(["resummarize", "--all", "--db-path", str(db_path), "--workers", "1"])
    with patch("history.indexer.get_anthropic_client", return_value=refusing):
        main(["resummarize", "--all", "--db-path", str(db_path), "--workers", "1"])
    assert conn.execute("SELECT summary, summary_model FROM sessions").fetchone()[:] == ("x", "claude-haiku-5-5")
    conn.close()
