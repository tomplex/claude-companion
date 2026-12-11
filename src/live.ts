import { LocalStorage } from "@raycast/api";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { encodeDir } from "./resume";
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

export const resume = (s: Seen) => openTab(s.cwd, `${accountOf(s.configDir).env}claude --resume ${s.sessionId}`);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// `--resume` reads only its own account's projects folder, so the transcript is copied across first,
// after the process has exited and written its last turn.
export async function move(row: Row, to: Account) {
  process.kill(row.pid, "SIGTERM");
  for (let i = 0; i < 50 && alive(row.pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive(row.pid)) throw new Error(`Claude (pid ${row.pid}) did not exit`);
  const file = join("projects", encodeDir(row.cwd), `${row.sessionId}.jsonl`);
  const from = join(accountOf(row.configDir).dir, file);
  const into = join(to.dir, file);
  if (from !== into && existsSync(from)) {
    mkdirSync(dirname(into), { recursive: true });
    copyFileSync(from, into);
  }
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
