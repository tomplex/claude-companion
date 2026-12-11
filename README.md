# claude-companion

Tooling that runs beside Claude Code sessions in Warp:

- **`claude-history`**, a searchable index over every Claude Code conversation
  transcript in `~/.claude/projects/`: SQLite + FTS5, with a Haiku summary per
  session. Also `claude-history route`, which picks the account and model a new
  session starts on from each account's plan usage.
- **[`raycast/`](raycast/README.md)**, a Raycast extension: switch to a running
  session, resume one that ended, start one with a prompt, search history, and
  a menu-bar count of sessions waiting on you.

## Install

```sh
uv tool install git+https://github.com/tomplex/claude-companion   # or: uv tool install <checkout>
claude-history backfill --workers 5      # one-shot index
claude-history search "the timezone bug"
```

The install is a snapshot: after changing a checkout, `uv tool install --reinstall <checkout>`.

Summaries need an Anthropic API key in `~/.claude/history.env`
(`ANTHROPIC_API_KEY=...`; another file with `$CLAUDE_HISTORY_ENV`). The key
stays out of the shell on purpose: exported, it switches Claude Code itself to
API billing. Without it sessions are still indexed on their mechanical fields
(FTS over the messages, project, branch) with `summary=NULL`;
`claude-history resummarize --missing` fills those in once a key is set.

Summaries are written by Haiku 5.5 unless `CLAUDE_HISTORY_MODEL` names another
model (`claude-sonnet-5-5`, `claude-opus-5-5`); the same file is the place for
it. A larger model costs 20–40× as much per session. `resummarize --all`
rewrites every summary on that model; if it is interrupted, `reindex --all`
finishes the rows it had not reached. Set the model in the file rather than
with `--model` for such a run: the resume, the hook and the daily backfill
read the file, not the flag. `stats` lists how many summaries each model wrote.

A session a safety classifier declines keeps the summary it had, or gets the
mechanical one; it is not retried until `resummarize --all`.

## Verbs

| Verb | Purpose |
|---|---|
| `backfill` | One-shot index of `~/.claude/projects/`. Idempotent. |
| `hook` | SessionEnd hook entry point. Reads JSON from stdin. |
| `search [<q>]` | FTS5 search. `--rerank` adds Haiku re-rank (~1s, ~$0.001). `--since` / `--until` (YYYY-MM-DD) keep the sessions that overlap the range; with no words, lists them newest first. |
| `show <session id>` | One session as JSON: its row and the last 30 compacted messages (`--offset`, `--limit`). |
| `stats` | Row counts, summarization coverage, model. |
| `clean` | Remove rows whose JSONL has been deleted from disk. |
| `reindex --all` | Re-extract every row (reuses summary via hash, free). |
| `resummarize --missing\|--all` | Re-run Haiku for missing rows, or force a full re-summarize. |

## Hook

A `SessionEnd` hook in each account's `settings.json` keeps the index current:

```json
{ "type": "command", "command": "~/.local/bin/claude-history hook", "timeout": 120 }
```

It reads a JSON event from stdin with a `transcript_path` field. Errors are
swallowed — the hook never blocks Claude Code shutdown.

The hook only fires when a session ends cleanly; a killed tab or a crash
leaves its transcript unindexed, and Claude Code deletes transcripts after
about 30 days. Run `claude-history backfill` daily to catch those (it is
idempotent). On macOS, a LaunchAgent with `ProgramArguments`
`[~/.local/bin/claude-history, backfill]` and a `StartCalendarInterval`.

## Skill

`skills/claude-history/` teaches Claude to search and read the index. Link it
into an account: `ln -s <checkout>/skills/claude-history ~/.claude/skills/`.

## Storage

- DB: `~/.claude/history.db` (override with `$CLAUDE_HISTORY_DB`).
- Archive: each indexed JSONL is copied to `~/.claude/projects-archive`
  (`$CLAUDE_HISTORY_ARCHIVE_DIR`), so a session outlives Claude Code's rotation
  of `projects/`. Nothing here deletes from it.
- The DB is a derived index, rebuildable at any time with `backfill`.

## Development

```sh
uv sync && uv run pytest -q
```
