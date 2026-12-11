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
