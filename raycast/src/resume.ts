import { dirname } from "node:path";

export type Row = { when: string; id: string; project: string; summary: string };

export type Session = {
  session_id: string;
  jsonl_path: string;
  project_path: string;
  branch: string | null;
  started_at: number;
  duration_s: number;
  user_msg_count: number;
  asst_msg_count: number;
  summary: string | null;
  tags: string[] | null;
  files_touched: string[] | null;
  messages: { role: string; text: string }[];
};

// `claude-history search` prints: when, session id, directory, summary.
export const parseRows = (tsv: string): Row[] =>
  tsv
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [when, id, project, ...summary] = line.split("\t");
      return { when, id, project, summary: summary.join("\t") };
    });

// Claude files a transcript under a folder named after the directory it runs in.
export const encodeDir = (dir: string) => dir.replace(/[^a-zA-Z0-9]/g, "-");

// Every directory a transcript records. Matched as text: a transcript runs to tens of MB.
export const cwdsIn = (transcript: string): string[] => [
  ...new Set(
    [...transcript.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)].map((match) => JSON.parse(`"${match[1]}"`) as string),
  ),
];

// Claude rewrites its own short title (`ai-title`/`aiTitle`) and the owning account
// (`session-owner`/`accountUuid`) at every turn, so the last one in a transcript is current.
export function lastField(transcript: string, type: string, field: string): string | undefined {
  const records = [...transcript.matchAll(new RegExp(`"type":"${type}","${field}":"((?:[^"\\\\]|\\\\.)*)"`, "g"))];
  const last = records.at(-1);
  return last && (JSON.parse(`"${last[1]}"`) as string);
}

// The index's directory is the session's first; a session that entered a worktree is filed
// under the worktree, so a directory the transcript's folder is named after wins while it exists.
// Otherwise: the index's directory, the repo of a removed worktree, the nearest existing parent.
export function resumeDir(
  folder: string,
  projectPath: string,
  cwds: string[],
  exists: (path: string) => boolean,
): string {
  const filedUnder = cwds.find((cwd) => encodeDir(cwd) === folder && exists(cwd));
  if (filedUnder) return filedUnder;
  let dir = exists(projectPath) ? projectPath : projectPath.replace(/\/\.claude\/worktrees\/.*$/, "");
  while (!exists(dir)) dir = dirname(dir);
  return dir;
}

export const shellQuote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

// One pane: Warp's tab-config link takes no parameters, so every value is literal.
export const tabConfig = (dir: string, command: string) =>
  `name = "Resume from history"

[[panes]]
id = "claude"
type = "terminal"
directory = ${JSON.stringify(dir)}
commands = [${JSON.stringify(command)}]
`;

export const speaker = (role: string) => (role === "user" ? "You" : "Claude");

export const transcriptMarkdown = (session: Session) =>
  [
    `# ${session.project_path} · ${new Date(session.started_at * 1000).toLocaleString()}`,
    session.summary ?? "",
    ...session.messages.map((message) => `## ${speaker(message.role)}\n\n${message.text}`),
  ].join("\n\n");
