import assert from "node:assert/strict";
import { test } from "node:test";
import { configDirIn, focusUrlIn, sectionOf } from "./sessions.ts";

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
