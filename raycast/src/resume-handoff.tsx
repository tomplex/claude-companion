import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { handoffDir, handoffTitle, kickoff, sessionName } from "./handoffs";
import { encodeDir, resumeDir } from "./resume";
import { StartForm } from "./start-claude";
import { HOME, tilde } from "./warp";

const DIR = join(HOME, ".claude/handoffs");

// A worktree removed since the handoff was written starts in its repo, or the nearest folder that still exists.
const startDir = (dir?: string) => dir && resumeDir(encodeDir(dir), dir, [], existsSync);

function handoffs() {
  return readdirSync(DIR)
    .filter((file) => file.endsWith(".md"))
    .map((file) => {
      const path = join(DIR, file);
      const text = readFileSync(path, "utf8");
      return { file, path, text, title: handoffTitle(text, file), dir: startDir(handoffDir(text)), at: statSync(path).mtimeMs };
    })
    .sort((a, b) => b.at - a.at);
}

export default function Command() {
  // Once per launch, not per keystroke: there are hundreds of files.
  const [items] = useState(handoffs);
  return (
    <List isShowingDetail searchBarPlaceholder="Resume a handoff">
      {items.map((h) => (
        <List.Item
          key={h.file}
          title={h.title}
          keywords={[h.file]}
          accessories={[{ date: new Date(h.at) }]}
          // Raycast strikes through text between two tildes, and handoffs are full of paths.
          detail={<List.Item.Detail markdown={h.text.replaceAll("~", "\\~")} />}
          actions={
            <ActionPanel>
              <Action.Push
                title="Start Claude from Handoff"
                icon={Icon.Terminal}
                target={<StartForm project={h.dir} prompt={kickoff(tilde(h.path))} name={sessionName(h.file)} />}
              />
              <Action.Open title="Open in Editor" target={h.path} />
              <Action.CopyToClipboard title="Copy Kickoff Prompt" content={kickoff(tilde(h.path))} />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}
