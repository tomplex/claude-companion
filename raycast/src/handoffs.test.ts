import assert from "node:assert/strict";
import { test } from "node:test";
import { handoffDir, handoffTitle, sessionName } from "./handoffs.ts";

test("handoffDir finds a recorded worktree or launch cwd near the top, and nothing else", () => {
  assert.equal(
    handoffDir("# Handoff: x\nWritten 2026-12-01 · worktree `/Users/me/dev/fdy/.claude/worktrees/gen7` · branch b"),
    "/Users/me/dev/fdy/.claude/worktrees/gen7",
  );
  assert.equal(handoffDir("# Handoff: x\n\nWritten by `s` · launch cwd `/Users/me/dev/fdy` · as of"), "/Users/me/dev/fdy");
  assert.equal(handoffDir("# Handoff: x\nWritten 2026-12-01 in /Users/me/dev/fdy"), undefined);
});

test("handoffTitle reads the heading, else the file name", () => {
  assert.equal(handoffTitle("# Handoff: movers re-point\n", "2026-12-11-a.md"), "movers re-point");
  assert.equal(handoffTitle("no heading", "2026-12-11-a.md"), "2026-12-11-a");
});

test("sessionName drops the date", () => {
  assert.equal(sessionName("2026-12-11-movers-everyone-repoint.md"), "movers-everyone-repoint");
});
