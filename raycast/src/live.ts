import { LocalStorage } from "@raycast/api";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { encodeDir, resumeDir } from "./resume";
import { configDirIn, ended, focusUrlIn, remember, type LiveSession, type Seen } from "./sessions";
import { ACCOUNTS, HOME, accountOf, openTab, preferences, type Account } from "./warp";

export type Row = LiveSession & { focusUrl?: string; configDir?: string };
const exec = promisify(execFile);

async function liveSessions(): Promise<Row[]> {
  // Each account's config directory has a sessions folder; accounts that share one list a session twice.
  const sessions = new Map<number, LiveSession>();
  for (const dir of ACCOUNTS.map((a) => join(a.dir, "sessions")).filter((d) => existsSync(d))) {
    for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
      const session: LiveSession = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (session.kind === "interactive") sessions.set(session.pid, session);
    }
  }
  const rows = await Promise.all(
    [...sessions.values()].map(async (session): Promise<Row | undefined> => {
      // A file can outlive its process, and the pid can be reused: only a running claude counts.
      const ps = await exec("/bin/ps", ["eww", "-o", "command=", "-p", String(session.pid)]).then(
        (result) => result.stdout,
        () => "",
      );
      if (!/^\S*claude\b/.test(ps)) return undefined;
      return { ...session, focusUrl: focusUrlIn(ps), configDir: configDirIn(ps) };
    }),
  );
  return rows
    .filter((row) => row !== undefined)
    .sort((a, b) => (b.statusUpdatedAt ?? 0) - (a.statusUpdatedAt ?? 0));
}

// The running sessions, and the ones whose process has exited in the last day. Every refresh of the
// list or the menu bar records what is running, which is what makes an ended session resumable.
export async function snapshot(): Promise<{ live: Row[]; ended: Seen[] }> {
  const live = await liveSessions();
  const stored = await LocalStorage.getItem<string>("seen");
  const seen = remember(stored ? JSON.parse(stored) : {}, live, Date.now());
  await LocalStorage.setItem("seen", JSON.stringify(seen));
  return { live, ended: ended(seen, new Set(live.map((row) => row.pid))) };
}

// `--resume` looks under its own account and directory, so the transcript is copied to wherever it will run:
// the other account after a move, or a parent folder once the session's worktree has been removed.
function fileTranscript(sessionId: string, cwd: string, fromDir: string, to: Account, dir: string) {
  const from = join(fromDir, "projects", encodeDir(cwd), `${sessionId}.jsonl`);
  const into = join(to.dir, "projects", encodeDir(dir), `${sessionId}.jsonl`);
  if (from !== into && existsSync(from)) {
    mkdirSync(dirname(into), { recursive: true });
    copyFileSync(from, into);
  }
}

export async function resume(s: Seen) {
  const account = accountOf(s.configDir);
  const dir = resumeDir(encodeDir(s.cwd), s.cwd, [], existsSync);
  fileTranscript(s.sessionId, s.cwd, account.dir, account, dir);
  await openTab(dir, `${account.env}claude --resume ${s.sessionId}`);
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The list's status can be two seconds old; a session that just went busy would lose its turn.
const statusNow = (pid: number) => {
  for (const a of ACCOUNTS) {
    const file = join(a.dir, "sessions", `${pid}.json`);
    if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as LiveSession).status;
  }
};

// Claude may run exit hooks after SIGTERM, so the wait is generous; resuming while it still runs
// would put two Claudes on one transcript.
export async function move(row: Row, to: Account) {
  if (statusNow(row.pid) === "busy") throw new Error("It started working again; move it once it is idle");
  process.kill(row.pid, "SIGTERM");
  for (let i = 0; i < 300 && alive(row.pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive(row.pid)) throw new Error(`Claude (pid ${row.pid}) is still exiting; resume it from Recently ended`);
  fileTranscript(row.sessionId, row.cwd, accountOf(row.configDir).dir, to, row.cwd);
  await openTab(row.cwd, `${to.env}claude --resume ${row.sessionId}`);
}

export type Meter = { label?: string; percent?: number; resets_at?: number | null };
export type Route = {
  account: string;
  config_dir: string;
  model: string | null;
  effort: string | null;
  reason: string;
  usage: Record<string, { meters: Record<string, Meter> }>;
};

// periscope's launch policy, run from its checkout without the server (`python -m periscope.route`).
export async function route(args: string[] = []): Promise<Route> {
  const dir = preferences.periscopePath.replace(/^~/, HOME);
  const { stdout } = await exec(join(dir, ".venv/bin/python"), ["-m", "periscope.route", ...args], { cwd: dir });
  return JSON.parse(stdout);
}
