import { Action, ActionPanel, Icon, List, closeMainWindow, open, showHUD } from "@raycast/api";
import { showFailureToast, useCachedPromise, usePromise } from "@raycast/utils";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { useState } from "react";
import {
  cwdsIn,
  encodeDir,
  parseRows,
  resumeDir,
  speaker,
  tabConfig,
  transcriptMarkdown,
  type Row,
  type Session,
} from "./resume";

const HOME = homedir();
// Raycast does not load the shell profile, so ~/.local/bin is not on its PATH.
const HISTORY = join(HOME, ".local/bin/claude-history");
// One fixed file, overwritten per resume: a file per session would fill Warp's tab-config menu.
const TAB_CONFIG = join(HOME, ".warp-oss/tab_configs/claude-history-resume.toml");

const exec = promisify(execFile);
const history = async (...args: string[]) => (await exec(HISTORY, args, { maxBuffer: 256 * 1024 * 1024 })).stdout;
const show = async (id: string, ...args: string[]): Promise<Session> => {
  const session = JSON.parse(await history("show", id, ...args));
  // A compaction marker comes back as a message with no text.
  const messages = session.messages.filter((message: { text?: string }) => typeof message.text === "string");
  return { ...session, messages };
};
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
const tilde = (path: string) => path.replace(HOME, "~");

async function resume(id: string, launcher: "claude" | "claude-b") {
  const session = await show(id, "--limit", "1");
  const archived = session.jsonl_path;
  const cwds = cwdsIn(readFileSync(archived, "utf8"));
  const dir = resumeDir(basename(dirname(archived)), session.project_path, cwds, existsSync);
  // `--resume` reads Claude's own folder, which Claude empties after ~30 days; the archive keeps a copy.
  const live = join(HOME, ".claude/projects", encodeDir(dir), `${id}.jsonl`);
  if (!existsSync(live)) {
    mkdirSync(dirname(live), { recursive: true });
    copyFileSync(archived, live);
  }
  writeFileSync(TAB_CONFIG, tabConfig(dir, `${launcher} --resume ${id}`));
  await open("warposs://tab_config/claude-history-resume");
  await showHUD(dir === session.project_path ? "Resuming in Warp" : `Resuming in ${tilde(dir)}`);
}

async function readTranscript(id: string) {
  const path = join(tmpdir(), `claude-history-${id}.md`);
  writeFileSync(path, transcriptMarkdown(await show(id, "--offset", "0", "--limit", "100000")));
  await exec("/usr/bin/open", ["-a", "WarpOss", path]);
  await closeMainWindow();
}

function SessionDetail({ row, session }: { row: Row; session?: Session }) {
  if (!session) return <List.Item.Detail markdown={row.summary} />;
  const turns = session.messages.map((message) => `**${speaker(message.role)}:** ${message.text.slice(0, 1500)}`);
  return (
    <List.Item.Detail
      markdown={[session.summary ?? "", "---", ...turns].join("\n\n")}
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.Label
            title="Directory"
            text={tilde(session.project_path) + (existsSync(session.project_path) ? "" : " (gone)")}
          />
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
  const { data: rows = [], isLoading } = useCachedPromise(search, [text, project, "50"], { keepPreviousData: true });
  // The dropdown offers the directories of the 300 most recent sessions; the filter is an exact match.
  const { data: recent = [] } = useCachedPromise(search, ["", "", "300"]);
  const { data: session } = usePromise(
    async (id: string | null) => (id ? show(id, "--offset", "0", "--limit", "6") : undefined),
    [selected],
  );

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
          title={row.summary}
          accessories={[{ text: basename(row.project) }, { date: new Date(row.when.replace(" ", "T")) }]}
          detail={<SessionDetail row={row} session={session?.session_id === row.id ? session : undefined} />}
          actions={
            <ActionPanel>
              <Action
                title="Resume in Warp"
                icon={Icon.Terminal}
                onAction={() => resume(row.id, "claude").catch(showFailureToast)}
              />
              <Action
                title="Resume on Account B"
                icon={Icon.Terminal}
                onAction={() => resume(row.id, "claude-b").catch(showFailureToast)}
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
