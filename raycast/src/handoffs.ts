// Handoff files the `handoff` skill writes to ~/.claude/handoffs. Their header is prose, not a schema:
// the folder is whatever path follows "worktree" or "cwd" near the top, when the writer recorded one.

export const handoffTitle = (text: string, file: string) =>
  text.match(/^# Handoff:\s*(.+)$/m)?.[1].trim() ?? file.replace(/\.md$/, "");

export const handoffDir = (text: string) =>
  text
    .split("\n")
    .slice(0, 12)
    .join("\n")
    .match(/\b(?:worktree|cwd)\s+`?(\/[^\s`·,)]+)/)?.[1];

// The handoff skill's own kickoff line, so a session started here behaves like one it spawned.
export const kickoff = (path: string) => `Read ${path} in full and follow the instructions in it exactly.`;

// `--name` makes the session addressable by SendMessage; the file's date prefix is noise in a name.
export const sessionName = (file: string) => file.replace(/\.md$/, "").replace(/^\d{4}-\d{2}-\d{2}-/, "");
