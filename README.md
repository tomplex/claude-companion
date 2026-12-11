# claude-history-raycast

A Raycast command for finding a past Claude Code conversation and getting back
into it. It searches the [claude-history](https://github.com/tomplex/claude-history)
index as you type, previews the selected session and resumes it in a new Warp tab.

## What it does

- **Search.** Type to search every indexed conversation. With nothing typed,
  sessions are listed by when they were closed - so after Warp dies or the
  machine restarts, the ones you lost are at the top.
- **Preview.** Claude's own title for the session, the summary, directory,
  account, branch, dates, files and the first few turns.
- **Enter** resumes the session in a new Warp tab, in its directory, on the
  account that owns it.
- **Cmd+Enter** resumes it on the other account. Claude asks before it copies
  the session over.
- **Cmd+T** opens the whole transcript as markdown in Warp.

It can also resume sessions Claude Code has already cleaned up. Claude deletes
transcripts from `~/.claude/projects` after about 30 days. claude-history keeps
a copy in `~/.claude/projects-archive`, and the extension copies it back before
resuming.

If the session's directory is gone (usually a removed worktree), it resumes in
the repo the worktree belonged to, or the nearest parent that still exists.

## Requirements

This is built around my setup and some of it is hardcoded in
`src/search-history.tsx`:

- [claude-history](https://github.com/tomplex/claude-history) installed at
  `~/.local/bin/claude-history`, with its SessionEnd hook indexing sessions.
- A self-built Warp: `WarpOss.app`, `warposs://` links, config in
  `~/.warp-oss`. Stable Warp uses `warp://` and `~/.warp`, which isn't wired up.
- Two Claude accounts, launched as `claude` (config in `~/.claude.json`) and
  `claude-b` (config in `~/.claude-b`), sharing one `projects` directory. The
  command won't start without the second config file.

## Install

```sh
git clone https://github.com/tomplex/claude-history-raycast
cd claude-history-raycast
npm install
npm run dev    # registers the extension with Raycast - ctrl-c once it shows up
```

After a change, `npm run build` updates the installed copy.

## How resume works

Warp can open a tab from a config file through a link, but the link takes no
parameters. So the extension writes a one-pane config to
`~/.warp-oss/tab_configs/claude-history-resume.toml` (the directory plus
`claude --resume <id>`) and opens `warposs://tab_config/claude-history-resume`.
It's one fixed file, overwritten each time, so Warp's tab config menu gets one
extra entry rather than one per session.

Which account owns a session, and Claude's title for it, come from the
transcript itself - Claude rewrites both at every turn. Sessions from before
early November 2026 have no owner recorded and resume on the default account.

## Tests

```sh
npm test
```

Covers the parsing and the directory-picking logic. The UI is tested by using it.
