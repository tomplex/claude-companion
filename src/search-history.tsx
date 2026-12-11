import { Action, ActionPanel, Icon, List, closeMainWindow, open, showHUD } from "@raycast/api";
import { showFailureToast, useCachedPromise, usePromise } from "@raycast/utils";
import { execFile } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { useState } from "react";
import {
  cwdsIn,
  encodeDir,
  lastField,
  parseRows,
  resumeDir,
  speaker,
  tabConfig,
  transcriptMarkdown,
  type Row,
  type Session,
} from "./resume";

type TitledRow = Row & { title: string; closed: number };
type LoadedSession = Session & { title?: string; account?: string };

const HOME = homedir();
// Raycast does not load the shell profile, so ~/.local/bin is not on its PATH.
const HISTORY = join(HOME, ".local/bin/claude-history");
const ARCHIVE = join(HOME, ".claude/projects-archive");
// One fixed file, overwritten per resume: a file per session would fill Warp's tab-config menu.
const TAB_CONFIG = join(HOME, ".warp-oss/tab_configs/claude-history-resume.toml");
// Each login's config file names its account; a transcript names the account that owns it.
const ACCOUNTS = [
  { label: "A", launcher: "claude", config: join(HOME, ".claude.json") },
  { label: "B", launcher: "claude-b", config: join(HOME, ".claude-b/.claude.json") },
].map((account) => ({
  ...account,
  uuid: JSON.parse(readFileSync(account.config, "utf8")).oauthAccount?.accountUuid as string | undefined,
}));
// `search` prints no transcript path, and a transcript's folder is not always named after the index's directory.
// Claude writes to a transcript as it exits and the archive copy keeps that time, so it is when the session closed.
const transcripts = new Map<string, { path: string; closed: number }>();
for (const relative of readdirSync(ARCHIVE, { recursive: true }) as string[]) {
  if (!relative.endsWith(".jsonl")) continue;
  const path = join(ARCHIVE, relative);
  const closed = statSync(path).mtimeMs;
  const id = basename(relative, ".jsonl");
  // A session resumed from another directory has a copy in each folder; the newer one is current.
  if (closed > (transcripts.get(id)?.closed ?? 0)) transcripts.set(id, { path, closed });
}

const exec = promisify(execFile);
const history = async (...args: string[]) => (await exec(HISTORY, args, { maxBuffer: 256 * 1024 * 1024 })).stdout;
const tilde = (path: string) => path.replace(HOME, "~");
// Raycast strikes through text between two tildes, and paths are full of them.
const plain = (text: string) => text.replaceAll("~", "\\~");
const ownerOf = (transcript: string) => {
  const uuid = lastField(transcript, "session-owner", "accountUuid");
  return ACCOUNTS.find((account) => uuid && account.uuid === uuid);
};

// The title and owner are rewritten every turn, so the end of the file has them.
function tail(path: string): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.min(64 * 1024, size));
    readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

async function show(id: string, ...args: string[]): Promise<Session> {
  const session = JSON.parse(await history("show", id, ...args));
  // A compaction marker comes back as a message with no text.
  const messages = session.messages.filter((message: { text?: string }) => typeof message.text === "string");
  return { ...session, messages };
}

const search = async (text: string, project: string, limit: string) =>
  parseRows(
    await history(
      "search",
      "--limit",
      limit,
      ...(project ? ["--project", project] : []),
      ...(text.trim() ? ["--", text.trim()] : []),
    ),
  );

// With nothing typed the list is by when each session closed, not the index's last-turn order,
// so the sessions a dying terminal took down are the top rows. A typed search keeps relevance order.
async function titledSearch(text: string, project: string): Promise<TitledRow[]> {
  const rows = (await search(text, project, text.trim() ? "50" : "300")).map((row) => ({
    ...row,
    closed: transcripts.get(row.id)?.closed ?? Date.parse(row.when.replace(" ", "T")),
  }));
  if (!text.trim()) rows.sort((a, b) => b.closed - a.closed);
  return rows.slice(0, 50).map((row) => {
    const path = transcripts.get(row.id)?.path;
    return { ...row, title: (path && lastField(tail(path), "ai-title", "aiTitle")) || row.summary };
  });
}

async function load(id: string | null): Promise<LoadedSession | undefined> {
  if (!id) return undefined;
  const session = await show(id, "--offset", "0", "--limit", "6");
  const end = tail(session.jsonl_path);
  return { ...session, title: lastField(end, "ai-title", "aiTitle"), account: ownerOf(end)?.label };
}

async function resume(id: string, onOtherAccount = false) {
  const session = await show(id, "--limit", "1");
  const archived = session.jsonl_path;
  const transcript = readFileSync(archived, "utf8");
  const dir = resumeDir(basename(dirname(archived)), session.project_path, cwdsIn(transcript), existsSync);
  // A session from before Claude recorded owners resumes on any account without a prompt.
  const owner = ownerOf(transcript) ?? ACCOUNTS[0];
  const account = onOtherAccount ? ACCOUNTS.find((candidate) => candidate !== owner)! : owner;
  // `--resume` reads Claude's own folder, which Claude empties after ~30 days; the archive keeps a copy.
  const live = join(HOME, ".claude/projects", encodeDir(dir), `${id}.jsonl`);
  if (!existsSync(live)) {
    mkdirSync(dirname(live), { recursive: true });
    copyFileSync(archived, live);
  }
  writeFileSync(TAB_CONFIG, tabConfig(dir, `${account.launcher} --resume ${id}`));
  await open("warposs://tab_config/claude-history-resume");
  await showHUD(
    `Resuming on account ${account.label}` + (dir === session.project_path ? "" : ` in ${tilde(dir)}`),
  );
}

async function readTranscript(id: string) {
  const path = join(tmpdir(), `claude-history-${id}.md`);
  writeFileSync(path, transcriptMarkdown(await show(id, "--offset", "0", "--limit", "100000")));
  await exec("/usr/bin/open", ["-a", "WarpOss", path]);
  await closeMainWindow();
}

function SessionDetail({ row, session }: { row: TitledRow; session?: LoadedSession }) {
  if (!session) return <List.Item.Detail markdown={plain(row.summary)} />;
  const turns = session.messages.map((message) => `**${speaker(message.role)}:** ${message.text.slice(0, 1500)}`);
  const heading = session.title ? [`### ${session.title}`] : [];
  return (
    <List.Item.Detail
      markdown={plain([...heading, session.summary ?? "", "---", ...turns].join("\n\n"))}
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.Label
            title="Directory"
            text={tilde(session.project_path) + (existsSync(session.project_path) ? "" : " (gone)")}
          />
          <List.Item.Detail.Metadata.Label title="Account" text={session.account ?? "not recorded"} />
          <List.Item.Detail.Metadata.Label title="Branch" text={session.branch ?? "-"} />
          <List.Item.Detail.Metadata.Label title="Started" text={new Date(session.started_at * 1000).toLocaleString()} />
          <List.Item.Detail.Metadata.Label title="Duration" text={`${Math.round(session.duration_s / 60)} min`} />
          <List.Item.Detail.Metadata.Label
            title="Messages"
            text={`${session.user_msg_count} from you, ${session.asst_msg_count} from Claude`}
          />
          {session.tags?.length ? (
            <List.Item.Detail.Metadata.TagList title="Tags">
              {session.tags.map((tag) => (
                <List.Item.Detail.Metadata.TagList.Item key={tag} text={tag} />
              ))}
            </List.Item.Detail.Metadata.TagList>
          ) : null}
          {session.files_touched?.length ? (
            <List.Item.Detail.Metadata.Label
              title="Files"
              text={session.files_touched.slice(0, 8).map((file) => basename(file)).join(", ")}
            />
          ) : null}
        </List.Item.Detail.Metadata>
      }
    />
  );
}

export default function Command() {
  const [text, setText] = useState("");
  const [project, setProject] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const { data: rows = [], isLoading } = useCachedPromise(titledSearch, [text, project], { keepPreviousData: true });
  // The dropdown offers the directories of the 300 most recent sessions; the filter is an exact match.
  const { data: recent = [] } = useCachedPromise(search, ["", "", "300"]);
  const { data: session } = usePromise(load, [selected]);

  return (
    <List
      isLoading={isLoading}
      isShowingDetail
      throttle
      searchBarPlaceholder="Search Claude conversations"
      onSearchTextChange={setText}
      onSelectionChange={setSelected}
      searchBarAccessory={
        <List.Dropdown tooltip="Directory" value={project} onChange={setProject}>
          <List.Dropdown.Item title="All directories" value="" />
          {[...new Set(recent.map((row) => row.project))].map((dir) => (
            <List.Dropdown.Item key={dir} title={tilde(dir)} value={dir} />
          ))}
        </List.Dropdown>
      }
    >
      {rows.map((row) => (
        <List.Item
          key={row.id}
          id={row.id}
          title={row.title}
          accessories={[{ date: new Date(row.closed) }]}
          detail={<SessionDetail row={row} session={session?.session_id === row.id ? session : undefined} />}
          actions={
            <ActionPanel>
              <Action
                title="Resume in Warp"
                icon={Icon.Terminal}
                onAction={() => resume(row.id).catch(showFailureToast)}
              />
              <Action
                title="Resume on the Other Account"
                icon={Icon.Terminal}
                onAction={() => resume(row.id, true).catch(showFailureToast)}
              />
              <Action
                title="Read Transcript in Warp"
                icon={Icon.Document}
                shortcut={{ modifiers: ["cmd"], key: "t" }}
                onAction={() => readTranscript(row.id).catch(showFailureToast)}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}
