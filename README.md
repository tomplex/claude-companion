# claude-history-raycast

Two Raycast commands for Claude Code sessions in Warp.

**Search Claude History** finds a past conversation and gets you back into it.
It searches the [claude-history](https://github.com/tomplex/claude-history)
index as you type, previews the selected session and resumes it in a new Warp tab.

**Switch Claude Session** lists the sessions running right now and jumps to
one's tab.

## Switch Claude Session

Running sessions in three groups: the ones blocked on a permission or a question,
the ones that finished their turn and are waiting on you, and the ones still
working. It refreshes every couple of seconds while it's open. Enter switches
Warp to that session's tab.

It needs no setup and doesn't use claude-history. Claude keeps a small status
file per running session, and Warp gives each session's process a link that
focuses its tab - the command just reads both. A session running somewhere
other than Warp (tmux, another terminal) is listed but can't be switched to.

## Search Claude History

- **Search.** Type to search every indexed conversation. With nothing typed,
  sessions are listed by when they were closed - so after Warp dies or the
  machine restarts, the ones you lost are at the top.
- **Preview.** Claude's own title for the session, the summary, directory,
  account, branch, dates, files and the first few turns.
- **Enter** resumes the session in a new Warp tab, in its directory, on the
  account that owns it.
- **Cmd+Shift+C** copies the resume command (`cd <dir> && claude --resume <id>`)
  for any other terminal.
- **Cmd+T** opens the whole transcript as markdown in Warp.

With more than one Claude account there's also a "Resume on ..." action per
other account. Claude asks before it copies the session over.

It can also resume sessions Claude Code has already cleaned up. Claude deletes
transcripts from `~/.claude/projects` after about 30 days. claude-history keeps
a copy in `~/.claude/projects-archive`, and the extension copies it back before
resuming.

If the session's directory is gone (usually a removed worktree), it resumes in
the repo the worktree belonged to, or the nearest parent that still exists.

## Requirements

- [claude-history](https://github.com/tomplex/claude-history), with its
  SessionEnd hook indexing sessions. The extension looks for the command at
  `~/.local/bin/claude-history` - there's a preference if yours is elsewhere.
- [Warp](https://www.warp.dev) for the one-key resume and the transcript view.
  Without it, copying the resume command still works.

Two preferences, both optional:

| Preference | Default | |
|---|---|---|
| claude-history Command | `~/.local/bin/claude-history` | Raycast doesn't load your shell profile, so it needs the path. |
| Warp Build | Automatic | Warp, or a self-built WarpOss. Automatic picks WarpOss when it's installed. |

### More than one account

Nothing to configure. The default login is the one in `~/.claude.json`. Any
`~/.claude-*` directory with its own `.claude.json` counts as another account
and is launched with `CLAUDE_CONFIG_DIR` pointing at it. I run a second one out
of `~/.claude-b`.

The transcript records which account owns a session, so Enter picks the right
one. If your accounts don't share a `projects` directory, the transcript is
copied into the target account's before resuming.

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
`~/.warp/tab_configs/claude-history-resume.toml` (the directory plus
`claude --resume <id>`) and opens `warp://tab_config/claude-history-resume`.
It's one fixed file, overwritten each time, so Warp's tab config menu gets one
extra entry rather than one per session. A self-built WarpOss uses `~/.warp-oss`
and `warposs://` instead.

Which account owns a session, and Claude's title for it, come from the
transcript itself - Claude rewrites both at every turn. Sessions from before
early November 2026 have no owner recorded and resume on the default account.

## Tests

```sh
npm test
```

Covers the parsing and the directory-picking logic. The UI is tested by using it.
