# Raycast extension

Five Raycast commands for Claude Code sessions in Warp.

**Search Claude History** finds a past conversation and gets you back into it.
It searches the claude-history index (the rest of this repo) as you type,
previews the selected session and resumes it in a new Warp tab.

**Switch Claude Session** lists the sessions running right now and jumps to
one's tab, lists the ones that ended in the last day, and moves a session to
another account.

**Start Claude** opens a new session in a project's Warp tab, with a first
prompt, on the account `claude-history route` picks.

**Resume Handoff** lists the handoffs in `~/.claude/handoffs` and starts a
session from one: Start Claude, prefilled with the folder the handoff names
(its repo if that worktree is gone), the handoff skill's kickoff prompt, and a
`--name` from the file name.

**Claude Sessions Menu Bar** shows how many sessions need you, with the
sessions, the recently ended ones and each account's usage in its menu.

## Switch Claude Session

Running sessions in three groups: the ones blocked on a permission or a question,
the ones that finished their turn and are waiting on you, and the ones still
working. It refreshes every couple of seconds while it's open. Enter switches
Warp to that session's tab.

Claude keeps a small status file per running session, and Warp gives each
session's process a link that focuses its tab - the command just reads both.
A session running somewhere other than Warp (tmux, another terminal) is listed
but can't be switched to.

**Recently ended** lists sessions whose process exited in the last day, newest
first, so after Warp quits or crashes the lost sessions are at the top. Resume
one, or Resume All. A session is only known once the list or the menu bar has
seen it running; the menu bar looks every minute.

**Move to <account>** (any session not mid-turn) stops Claude, copies the
transcript into the other account's folder and resumes it there in a new tab.
The old tab is left at a shell prompt.

## Start Claude

Project (every git checkout directly under `~/dev`), an optional first prompt,
and account, model and effort. Account and model default to Auto: the account
whose weekly limit resets soonest, Fable before Opus, skipping anything at its
limit (`claude-history route`, which reads each account's usage). Each field
remembers its last value.

## Claude Sessions Menu Bar

The number of sessions waiting on you, refreshed every minute. Its menu lists
the running sessions (click to switch tabs), the recently ended ones (click to
resume) and each account's usage, plus Start Claude and the full session list.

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

- `claude-history` installed from this repo, with its SessionEnd hook
  indexing sessions. The extension looks for the command at
  `~/.local/bin/claude-history` - there's a preference if yours is elsewhere.
- [Warp](https://www.warp.dev) for the one-key resume and the transcript view.
  Without it, copying the resume command still works.

Three preferences, all optional:

| Preference | Default | |
|---|---|---|
| claude-history Command | `~/.local/bin/claude-history` | Raycast doesn't load your shell profile, so it needs the path. |
| Warp Build | Automatic | Warp, or a self-built WarpOss. Automatic picks WarpOss when it's installed. |
| Projects Folder | `~/dev` | Start Claude offers each git checkout directly under it. |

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
cd raycast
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
