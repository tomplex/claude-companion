// One file per running Claude in <config dir>/sessions/<pid>.json. Undocumented Claude Code internals.
export type LiveSession = {
  pid: number;
  sessionId: string;
  cwd: string;
  kind?: string;
  name?: string;
  status?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
};

export const SECTIONS = ["Needs you", "Your turn", "Working"] as const;

// waiting: blocked on a permission or a question. idle: the turn is over. Anything else is still running.
export const sectionOf = (status?: string): (typeof SECTIONS)[number] =>
  status === "waiting" ? "Needs you" : status === "idle" ? "Your turn" : "Working";

// `ps eww` prints a process's arguments, then its environment. Warp gives each session a link that
// focuses its tab; the last match is the environment's, whatever the arguments happen to mention.
export const focusUrlIn = (ps: string) => [...ps.matchAll(/\bWARP_FOCUS_URL=(warp\w*:\/\/session\/\w+)/g)].at(-1)?.[1];

export const configDirIn = (ps: string) => [...ps.matchAll(/\sCLAUDE_CONFIG_DIR=(\S+)/g)].at(-1)?.[1];

// A running session as last seen, kept so it can be resumed after its process exits.
export type Seen = { pid: number; sessionId: string; cwd: string; name?: string; configDir?: string; lastSeen: number };
export const ENDED_FOR_MS = 24 * 3600 * 1000;

// Keyed by pid: a /clear or /resume inside a running Claude changes its session, which is not an ending.
// One entry per session, so a session resumed and ended again is listed once.
export function remember(seen: Record<string, Seen>, live: Omit<Seen, "lastSeen">[], now: number) {
  const ids = new Set(live.map((s) => s.sessionId));
  const next = Object.fromEntries(
    Object.entries(seen).filter(([, s]) => now - s.lastSeen < ENDED_FOR_MS && !ids.has(s.sessionId)),
  );
  for (const { pid, sessionId, cwd, name, configDir } of live)
    next[pid] = { pid, sessionId, cwd, name, configDir, lastSeen: now };
  return next;
}

// Newest first: what a quit or a crash just took down is at the top.
export const ended = (seen: Record<string, Seen>, livePids: Set<number>) =>
  Object.values(seen)
    .filter((s) => !livePids.has(s.pid))
    .sort((a, b) => b.lastSeen - a.lastSeen);
