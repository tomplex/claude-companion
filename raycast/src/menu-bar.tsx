import { Icon, LaunchType, MenuBarExtra, launchCommand, open } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { basename } from "node:path";
import { resume, snapshot } from "./live";
import { SECTIONS, sectionOf } from "./sessions";
import { ACCOUNTS, accountOf } from "./warp";

export default function Command() {
  const { data, isLoading } = usePromise(snapshot);
  const live = data?.live ?? [];
  const waiting = live.filter((row) => sectionOf(row.status) === "Needs you").length;
  const label = (row: { name?: string; cwd: string; configDir?: string }) =>
    (row.name ?? basename(row.cwd)) + (ACCOUNTS.length > 1 ? `  ·  ${accountOf(row.configDir).label}` : "");

  return (
    <MenuBarExtra
      icon={Icon.Terminal}
      title={waiting ? String(waiting) : undefined}
      tooltip={`${waiting} Claude sessions need you`}
      isLoading={isLoading}
    >
      {SECTIONS.map((section) => (
        <MenuBarExtra.Section key={section} title={section}>
          {live
            .filter((row) => sectionOf(row.status) === section)
            .map((row) => (
              <MenuBarExtra.Item
                key={row.pid}
                title={label(row)}
                subtitle={row.waitingFor}
                onAction={row.focusUrl ? () => open(row.focusUrl!) : undefined}
              />
            ))}
        </MenuBarExtra.Section>
      ))}
      {data?.ended.length ? (
        <MenuBarExtra.Section title="Recently ended">
          {data.ended.slice(0, 8).map((s) => (
            <MenuBarExtra.Item key={`${s.pid}-${s.sessionId}`} title={label(s)} onAction={() => resume(s)} />
          ))}
        </MenuBarExtra.Section>
      ) : null}
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Start Claude…"
          onAction={() => launchCommand({ name: "start-claude", type: LaunchType.UserInitiated })}
        />
        <MenuBarExtra.Item
          title="All Sessions…"
          onAction={() => launchCommand({ name: "switch-session", type: LaunchType.UserInitiated })}
        />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
