import { Action, ActionPanel, Color, Icon, List, closeMainWindow, open, showHUD } from "@raycast/api";
import { showFailureToast, usePromise } from "@raycast/utils";
import { basename } from "node:path";
import { useEffect } from "react";
import { move, resume, snapshot } from "./live";
import { SECTIONS, sectionOf } from "./sessions";
import { ACCOUNTS, accountOf, tilde } from "./warp";

const COLORS = { "Needs you": Color.Orange, "Your turn": Color.Green, Working: Color.Blue };

export default function Command() {
  const { data, revalidate } = usePromise(snapshot);
  useEffect(() => {
    const timer = setInterval(revalidate, 2000);
    return () => clearInterval(timer);
  }, []);
  const live = data?.live ?? [];
  const ended = data?.ended ?? [];

  return (
    <List isLoading={data === undefined} searchBarPlaceholder="Switch to a running Claude session">
      {SECTIONS.map((section) => (
        <List.Section key={section} title={section}>
          {live
            .filter((row) => sectionOf(row.status) === section)
            .map((row) => (
              <List.Item
                key={row.pid}
                id={String(row.pid)}
                icon={{ source: Icon.CircleFilled, tintColor: COLORS[section] }}
                title={row.name ?? basename(row.cwd)}
                subtitle={tilde(row.cwd)}
                accessories={[
                  ...(row.waitingFor ? [{ text: row.waitingFor }] : []),
                  ...(ACCOUNTS.length > 1 ? [{ tag: accountOf(row.configDir).label }] : []),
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
                    {/* A busy session would lose the turn it is in the middle of. */}
                    {row.status !== "busy" &&
                      ACCOUNTS.filter((a) => a !== accountOf(row.configDir)).map((to) => (
                        <Action
                          key={to.id}
                          title={`Move to ${to.label}`}
                          icon={Icon.ArrowRight}
                          onAction={() =>
                            move(row, to)
                              .then(() => showHUD(`Moved to ${to.label}; its old tab is now a shell`))
                              .catch(showFailureToast)
                          }
                        />
                      ))}
                    <Action.CopyToClipboard title="Copy Session ID" content={row.sessionId} />
                  </ActionPanel>
                }
              />
            ))}
        </List.Section>
      ))}
      <List.Section title="Recently ended">
        {ended.map((s) => (
          <List.Item
            key={`${s.pid}-${s.sessionId}`}
            icon={{ source: Icon.Circle, tintColor: Color.SecondaryText }}
            title={s.name ?? basename(s.cwd)}
            subtitle={tilde(s.cwd)}
            accessories={[
              ...(ACCOUNTS.length > 1 ? [{ tag: accountOf(s.configDir).label }] : []),
              { date: new Date(s.lastSeen) },
            ]}
            actions={
              <ActionPanel>
                <Action
                  title="Resume in Warp"
                  icon={Icon.Terminal}
                  onAction={() => resume(s).catch(showFailureToast)}
                />
                <Action
                  title={`Resume All ${ended.length}`}
                  icon={Icon.Repeat}
                  onAction={async () => {
                    // Warp reads the tab config when the link opens, so each tab gets the file before it is rewritten.
                    for (const e of ended) {
                      await resume(e);
                      await new Promise((r) => setTimeout(r, 1500));
                    }
                  }}
                />
                <Action.CopyToClipboard title="Copy Session ID" content={s.sessionId} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
