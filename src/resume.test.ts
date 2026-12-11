import assert from "node:assert/strict";
import { test } from "node:test";
import { cwdsIn, encodeDir, lastField, parseRows, resumeDir, shellQuote, tabConfig } from "./resume.ts";

const existing = (...paths: string[]) => (path: string) => paths.includes(path) || path === "/";

test("parseRows keeps tabs inside the summary", () => {
  assert.deepEqual(parseRows("2026-12-10 11:47\tabc\t/dev/x\tfixed\tthe bug\n"), [
    { when: "2026-12-10 11:47", id: "abc", project: "/dev/x", summary: "fixed\tthe bug" },
  ]);
});

test("encodeDir matches Claude's folder names", () => {
  assert.equal(encodeDir("/Users/me/dev/app/.claude/worktrees/a_b"), "-Users-me-dev-app--claude-worktrees-a-b");
});

test("cwdsIn lists each directory once and ignores a cut line", () => {
  assert.deepEqual(cwdsIn('{"cwd":"/a"}\n{"cwd":"/a"}\n{"cwd":"/b"}\n{"cwd":"/c'), ["/a", "/b"]);
});

test("lastField takes the newest record and unescapes it", () => {
  const transcript = '{"type":"ai-title","aiTitle":"Old"}\n{"type":"ai-title","aiTitle":"Fix \\"x\\" bug","sessionId":"1"}\n';
  assert.equal(lastField(transcript, "ai-title", "aiTitle"), 'Fix "x" bug');
  assert.equal(lastField(transcript, "session-owner", "accountUuid"), undefined);
});

test("resumeDir prefers the directory the transcript is filed under", () => {
  const worktree = "/repo/.claude/worktrees/x";
  assert.equal(resumeDir(encodeDir(worktree), "/repo", ["/repo", worktree], existing("/repo", worktree)), worktree);
});

test("resumeDir falls back to the index's directory, a removed worktree's repo, then a parent", () => {
  const worktree = "/repo/.claude/worktrees/x";
  assert.equal(resumeDir(encodeDir(worktree), "/repo", ["/repo", worktree], existing("/repo")), "/repo");
  assert.equal(resumeDir(encodeDir(worktree), worktree, [worktree], existing("/repo")), "/repo");
  assert.equal(resumeDir("-dev-gone-deep", "/dev/gone/deep", [], existing("/dev")), "/dev");
});

test("shellQuote survives spaces and quotes", () => {
  assert.equal(shellQuote("/a b/it's"), "'/a b/it'\\''s'");
});

test("tabConfig quotes the directory and command", () => {
  assert.match(tabConfig('/a "b"', "claude --resume 1"), /directory = "\/a \\"b\\""\ncommands = \["claude --resume 1"\]/);
});
