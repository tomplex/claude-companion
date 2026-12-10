---
name: claude-history
description: Search and read past Claude Code conversations with the `claude-history` CLI. Use when Tom refers to earlier work that is not in this conversation ("the session where…", "did we already…", "what did we decide about…"), or when prior experience on a task would change the approach.
---

The index covers every Claude Code session on this machine, in every project.

1. **Search** — `claude-history search <words> [--project <path>] [--branch <name>] [--limit N]`.
   One line per session, tab-separated: start time, session id, project path, summary.
   Search by concept ("tauri dev crash"). The index holds what Tom and Claude *said*, the files touched and the commands run; text that only ever appeared in tool output, such as an exact error string, is absent.
   A weak result set: rephrase once with different words, then add `--rerank` (one Haiku call) to reorder by meaning.
   By date: `--since <YYYY-MM-DD> --until <YYYY-MM-DD>` keeps the sessions with a turn in that range; with no words it lists them, newest first. The time shown is the session's start, which can precede the range.
   A session still running is absent: the index is written when a session ends.
2. **Read** — `claude-history show <session id>` prints the session as JSON: summary, files touched, and the last 30 messages, where the resolution usually is.
   `total_messages` says how long it is; page backwards with `--offset <n> --limit <n>` (offset counts from the start, negative from the end).
   Tool results are stripped from the messages. For one in full, read `jsonl_path` from the output.
3. **Cite** — quote the session id and date beside anything taken from a past session, so Tom can open it.

Done when the question is answered from a session that was read, or two differently-worded searches came back empty — say which.
