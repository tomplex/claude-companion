"""CLI verb dispatch: `python -m history <verb> [args]`."""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

from .db import connect, get_meta, set_meta


def main(argv: list[str] | None = None) -> int:
    import logging

    logging.basicConfig(
        level=os.environ.get("HISTORY_LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    # One INFO line per API request otherwise lands in the middle of search output.
    for noisy in ("httpx", "httpx2"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    # ANTHROPIC_API_KEY lives in a file, not the shell: exported, it would
    # switch Claude Code itself to API billing. An installed command has no
    # repo root to find a .env in, so the file sits beside the index.
    try:
        from pathlib import Path as _Path

        from dotenv import load_dotenv

        load_dotenv(os.environ.get("CLAUDE_HISTORY_ENV") or _Path.home() / ".claude" / "history.env")
    except ImportError:
        pass  # python-dotenv not installed; ANTHROPIC_API_KEY must be exported
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv:
        _print_help()
        return 2
    verb = argv.pop(0)
    handler = _VERBS.get(verb)
    if handler is None:
        # Print to stdout so tests/users see both the error and the verb list
        # in one place; help itself is informational, not an error.
        print(f"unknown verb: {verb!r}")
        _print_help()
        return 2
    return handler(argv)


def _print_help(*, file=None) -> None:
    # Default-evaluated `file=sys.stdout` binds at function-def time and would
    # bypass pytest's capsys replacement; resolve sys.stdout at call time.
    if file is None:
        file = sys.stdout
    print("usage: claude-history <verb> [args]", file=file)
    print("verbs: " + ", ".join(_VERBS), file=file)


# --- verb: hook ---------------------------------------------------------


def _cmd_hook(_argv: list[str]) -> int:
    """Hook doesn't accept argv — it reads JSON from stdin."""
    from .hook import run_hook

    return run_hook()


# --- verb: backfill -----------------------------------------------------


def _cmd_backfill(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history backfill")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--projects-dir", default=None)
    parser.add_argument("--db-path", default=None)
    parser.add_argument("--since", default=None, help="YYYY-MM-DD or unix ts")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--model", default=None, help="override the summarizer model for this run")
    args = parser.parse_args(argv)
    from pathlib import Path

    from .backfill import backfill, find_jsonl_files

    projects = Path(args.projects_dir) if args.projects_dir else None
    since_ts = _ts(args.since) if args.since else None
    if args.dry_run:
        paths = find_jsonl_files(projects) if projects is not None else find_jsonl_files()
        print(f"would scan {len(paths)} jsonl files")
        return 0
    kwargs: dict[str, Any] = {"workers": args.workers, "db_path": args.db_path, "since": since_ts, "model": args.model}
    if projects is not None:
        kwargs["projects_dir"] = projects
    result = backfill(**kwargs)
    # Record when the last full scan happened for `stats`.
    conn = connect(args.db_path)
    try:
        import time as _t

        set_meta(conn, "last_full_scan_at", str(int(_t.time())))
    finally:
        conn.close()
    print(json.dumps(result, indent=2))
    # Non-zero exit when any row failed outright. summary-failed is treated as
    # a soft failure (mechanical row landed; summary just NULL) and doesn't
    # bump the exit code — running --resummarize-missing later picks them up.
    if result.get("errors"):
        return 1
    return 0


# --- verb: search -------------------------------------------------------


def _cmd_search(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history search")
    parser.add_argument("query", nargs="*", help="no words: list sessions, newest first")
    parser.add_argument("--rerank", action="store_true")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--project", default=None)
    parser.add_argument("--branch", default=None)
    parser.add_argument("--since", type=_ts, default=None, help="YYYY-MM-DD or unix ts: last turn at or after")
    parser.add_argument("--until", type=_ts, default=None, help="YYYY-MM-DD or unix ts: started at or before")
    parser.add_argument("--db-path", default=None)
    parser.add_argument("--include-trivial", action="store_true")
    args = parser.parse_args(argv)
    from .search import recent, search

    common: dict[str, Any] = {
        "db_path": args.db_path,
        "project": args.project,
        "since": args.since,
        "until": args.until,
        "include_trivial": args.include_trivial,
        "limit": args.limit,
    }
    if args.query:
        results = search(" ".join(args.query), branch=args.branch, rerank=args.rerank, **common)
    elif args.branch or args.rerank:
        parser.error("--branch and --rerank need search words")
    else:
        results = recent(**common)
    for r in results:
        when = _fmt_ts(r["started_at"])
        print(
            "\t".join(
                [
                    when,
                    r["session_id"],
                    r["project_path"],
                    (r["summary"] or r["first_user_msg"] or "")[:200].replace("\n", " "),
                ]
            )
        )
    return 0


# --- verb: show ---------------------------------------------------------


def _cmd_show(argv: list[str]) -> int:
    """One session as JSON: its row plus a slice of its compacted messages.
    The default slice is the last 30, where a conversation's resolution is."""
    parser = argparse.ArgumentParser(prog="history show")
    parser.add_argument("session_id")
    parser.add_argument("--offset", type=int, default=-30, help="first message; negative counts from the end")
    parser.add_argument("--limit", type=int, default=30)
    parser.add_argument("--db-path", default=None)
    args = parser.parse_args(argv)
    from .search import compact_messages, get_session

    session = get_session(args.session_id, db_path=args.db_path)
    if session is None:
        print(f"no session {args.session_id!r} in the index", file=sys.stderr)
        return 1
    messages = compact_messages(session["messages"])
    start = args.offset if args.offset >= 0 else max(0, len(messages) + args.offset)
    # notable_cmds holds whole multi-line scripts: untrimmed they outweigh the messages.
    session["notable_cmds"] = [c if len(c) <= 150 else c[:150] + "…[truncated]" for c in session["notable_cmds"][:10]]
    session["total_messages"] = len(messages)
    session["offset"] = start
    session["messages"] = messages[start : start + max(1, args.limit)]
    print(json.dumps(session, indent=2))
    return 0


# --- verb: stats --------------------------------------------------------


def _cmd_stats(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history stats")
    parser.add_argument("--db-path", default=None)
    args = parser.parse_args(argv)
    conn = connect(args.db_path)
    try:
        total = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
        summarized = conn.execute(
            "SELECT COUNT(*) FROM sessions WHERE summary IS NOT NULL AND summary_model IS NOT NULL"
        ).fetchone()[0]
        heuristic = conn.execute(
            "SELECT COUNT(*) FROM sessions WHERE summary IS NOT NULL AND summary_model IS NULL"
        ).fetchone()[0]
        null_summary = conn.execute("SELECT COUNT(*) FROM sessions WHERE summary IS NULL").fetchone()[0]
        by_model = conn.execute(
            "SELECT summary_model, COUNT(*) FROM sessions WHERE summary_model IS NOT NULL GROUP BY 1 ORDER BY 2 DESC"
        ).fetchall()
        last_scan = get_meta(conn, "last_full_scan_at")
        model = os.environ.get("CLAUDE_HISTORY_MODEL") or get_meta(conn, "haiku_model")
        mech_ver = get_meta(conn, "mechanical_version")
    finally:
        conn.close()
    print(f"sessions: {total}")
    print(f"  model-summarized: {summarized}")
    for name, count in by_model:
        print(f"    {name}: {count}")
    print(f"  heuristic (trivial): {heuristic}")
    print(f"  no summary: {null_summary}")
    print(f"  mechanical_version: {mech_ver}")
    print(f"  summary model: {model}")
    if last_scan:
        print(f"  last full scan: {_fmt_ts(int(last_scan))}")
    return 0


# --- verb: clean --------------------------------------------------------


def _cmd_clean(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history clean")
    parser.add_argument("--db-path", default=None)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    conn = connect(args.db_path)
    try:
        rows = conn.execute("SELECT session_id, jsonl_path FROM sessions").fetchall()
        orphans = [r["session_id"] for r in rows if not os.path.isfile(r["jsonl_path"])]
        if args.dry_run:
            print(f"would remove {len(orphans)} orphan rows")
            for sid in orphans:
                print(f"  - {sid}")
            return 0
        for sid in orphans:
            conn.execute("DELETE FROM sessions WHERE session_id = ?", (sid,))
        conn.commit()
        print(f"removed {len(orphans)} rows")
    finally:
        conn.close()
    return 0


# --- verb: reindex ------------------------------------------------------


def _cmd_reindex(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history reindex")
    parser.add_argument(
        "--all", action="store_true", required=True, help="re-extract every row (mechanical_version bump effect)"
    )
    parser.add_argument("--db-path", default=None)
    parser.add_argument("--projects-dir", default=None)
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args(argv)
    # Bumping local MECHANICAL_VERSION constant happens at code-edit time;
    # this verb forces re-extraction in case rows were inserted under an older
    # version. It walks every JSONL again — Haiku is reused via hash if the
    # underlying content is stable, so this is a free pass in the common case.
    from pathlib import Path

    from .backfill import backfill

    projects = Path(args.projects_dir) if args.projects_dir else None
    kwargs: dict[str, Any] = {"workers": args.workers, "db_path": args.db_path}
    if projects is not None:
        kwargs["projects_dir"] = projects
    result = backfill(**kwargs)
    print(json.dumps(result, indent=2))
    return 0


# --- verb: resummarize --------------------------------------------------


def _cmd_resummarize(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="history resummarize")
    grp = parser.add_mutually_exclusive_group(required=True)
    grp.add_argument("--missing", action="store_true", help="only re-summarize rows where summary IS NULL")
    grp.add_argument("--all", action="store_true", help="force re-summary of every row (clears summary_input_hash)")
    parser.add_argument("--db-path", default=None)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--model", default=None, help="override the summarizer model for this run")
    args = parser.parse_args(argv)
    conn = connect(args.db_path)
    try:
        if args.all:
            conn.execute("UPDATE sessions SET summary_input_hash = NULL")
            conn.commit()
            print("cleared summary_input_hash for all rows")
            paths = [r["jsonl_path"] for r in conn.execute("SELECT jsonl_path FROM sessions")]
        else:
            paths = [r["jsonl_path"] for r in conn.execute("SELECT jsonl_path FROM sessions WHERE summary IS NULL")]
    finally:
        conn.close()
    if not paths:
        print("nothing to do")
        return 0
    from concurrent.futures import ThreadPoolExecutor, as_completed

    from .indexer import index_one

    statuses: dict[str, int] = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(index_one, p, db_path=args.db_path, model=args.model) for p in paths]
        for fut in as_completed(futures):
            try:
                status = fut.result().get("status", "?")
            except Exception:
                status = "error"
            statuses[status] = statuses.get(status, 0) + 1
    print(json.dumps({"scanned": len(paths), "statuses": statuses}, indent=2))
    return 0


# --- helpers ------------------------------------------------------------


def _fmt_ts(ts: int) -> str:
    from datetime import datetime

    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M")


def _ts(value: str) -> int:
    """A unix timestamp, or a YYYY-MM-DD date read as local midnight."""
    try:
        return int(value)
    except ValueError:
        from datetime import datetime

        return int(datetime.fromisoformat(value).timestamp())


def _cmd_route(argv: list[str]) -> int:
    from .route import main

    return main(argv)


_VERBS = {
    "hook": _cmd_hook,
    "backfill": _cmd_backfill,
    "search": _cmd_search,
    "show": _cmd_show,
    "stats": _cmd_stats,
    "clean": _cmd_clean,
    "reindex": _cmd_reindex,
    "resummarize": _cmd_resummarize,
    "route": _cmd_route,
}
