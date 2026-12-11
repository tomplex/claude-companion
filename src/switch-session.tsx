import { Action, ActionPanel, Color, Icon, List, closeMainWindow, open } from "@raycast/api";
import { showFailureToast, usePromise } from "@raycast/utils";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { useEffect } from "react";
import { SECTIONS, configDirIn, focusUrlIn, sectionOf, type LiveSession } from "./sessions";

type Row = LiveSession & { focusUrl?: string; account?: string };

const HOME = homedir();
const exec = promisify(execFile);
const COLORS = { "Needs you": Color.Orange, "Your turn": Color.Green, Working: Color.Blue };

async function liveSessions(): Promise<Row[]> {
  // Each account's config directory has a sessions folder; accounts that share one list a session twice.
  const dirs = readdirSync(HOME)
    .filter((name) => name === ".claude" || name.startsWith(".claude-"))
    .map((name) => join(HOME, name, "sessions"))
    .filter((dir) => existsSync(dir));
  const sessions = new Map<number, LiveSession>();
  for (const dir of dirs) {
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
      const configDir = configDirIn(ps);
      return { ...session, focusUrl: focusUrlIn(ps), account: configDir && basename(configDir) };
    }),
  );
  return rows
    .filter((row) => row !== undefined)
    .sort((a, b) => (b.statusUpdatedAt ?? 0) - (a.statusUpdatedAt ?? 0));
}

export default function Command() {
  const { data: rows, revalidate } = usePromise(liveSessions);
  useEffect(() => {
    const timer = setInterval(revalidate, 2000);
    return () => clearInterval(timer);
  }, []);

  return (
    <List isLoading={rows === undefined} searchBarPlaceholder="Switch to a running Claude session">
      {SECTIONS.map((section) => (
        <List.Section key={section} title={section}>
          {(rows ?? [])
            .filter((row) => sectionOf(row.status) === section)
            .map((row) => (
              <List.Item
                key={row.pid}
                id={String(row.pid)}
                icon={{ source: Icon.CircleFilled, tintColor: COLORS[section] }}
                title={row.name ?? basename(row.cwd)}
                subtitle={row.cwd.replace(HOME, "~")}
                accessories={[
                  ...(row.waitingFor ? [{ text: row.waitingFor }] : []),
                  ...(row.account ? [{ tag: row.account }] : []),
                  ...(row.focusUrl ? [] : [{ tag: "not in Warp" }]),
                  ...(row.status && row.status !== "idle" ? [{ tag: row.status }] : []),
                  ...(row.statusUpdatedAt ? [{ date: new Date(row.statusUpdatedAt) }] : []),
                ]}
                actions={
                  <ActionPanel>
                    {row.focusUrl ? (
                      <Action
                        title="Switch to Tab"
                        icon={Icon.Terminal}
                        onAction={() =>
                          open(row.focusUrl!)
                            .then(() => closeMainWindow())
                            .catch(showFailureToast)
                        }
                      />
                    ) : null}
                    <Action.CopyToClipboard title="Copy Session ID" content={row.sessionId} />
                  </ActionPanel>
                }
              />
            ))}
        </List.Section>
      ))}
    </List>
  );
}
