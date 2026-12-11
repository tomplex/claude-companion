import assert from "node:assert/strict";
import { test } from "node:test";
import { ENDED_FOR_MS, configDirIn, ended, focusUrlIn, remember, sectionOf } from "./sessions.ts";

test("focusUrlIn reads the environment, not a mention in the arguments", () => {
  const ps =
    'claude --system-prompt open "$WARP_FOCUS_URL" WARP_FOCUS_URL=notalink ' +
    "HOME=/Users/me WARP_FOCUS_URL=warposs://session/abc123 TERM=xterm";
  assert.equal(focusUrlIn(ps), "warposs://session/abc123");
  assert.equal(focusUrlIn("claude TMUX=/tmp/tmux-501/default"), undefined);
});

test("configDirIn finds another account's directory", () => {
  assert.equal(configDirIn("claude --resume 1 CLAUDE_CONFIG_DIR=/Users/me/.claude-b PATH=/bin"), "/Users/me/.claude-b");
  assert.equal(configDirIn("claude PATH=/bin"), undefined);
});

test("sectionOf puts a blocked session first and an unknown status with the running ones", () => {
  assert.equal(sectionOf("waiting"), "Needs you");
  assert.equal(sectionOf("idle"), "Your turn");
  assert.equal(sectionOf("shell"), "Working");
  assert.equal(sectionOf(undefined), "Working");
});

test("a session ends when its process exits, not when it changes session in place", () => {
  const a = { pid: 1, sessionId: "a", cwd: "/x" };
  let seen = remember({}, [a, { pid: 2, sessionId: "b", cwd: "/y" }], 1000);
  seen = remember(seen, [{ ...a, sessionId: "a2" }], 2000); // pid 1 ran /clear; pid 2 exited
  assert.deepEqual(
    ended(seen, new Set([1])).map((s) => s.sessionId),
    ["b"],
  );
});

test("a resumed session leaves the ended list, and old entries expire", () => {
  let seen = remember({}, [{ pid: 2, sessionId: "b", cwd: "/y" }], 1000);
  seen = remember(seen, [{ pid: 3, sessionId: "b", cwd: "/y" }], 2000); // resumed under a new pid
  assert.deepEqual(ended(seen, new Set([3])), []);
  seen = remember(seen, [], 3000);
  assert.deepEqual(ended(seen, new Set()).map((s) => s.pid), [3]);
  assert.deepEqual(remember(seen, [], 3000 + ENDED_FOR_MS), {});
});
