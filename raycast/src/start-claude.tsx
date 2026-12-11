import { Action, ActionPanel, Form, popToRoot, showHUD } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { route } from "./live";
import { shellQuote } from "./resume";
import { ACCOUNTS, HOME, accountOf, openTab, preferences, tilde } from "./warp";

type Values = { project: string; prompt: string; account: string; model: string; effort: string };

// Every git checkout directly under the projects folder.
const PROJECTS_DIR = preferences.projectsPath.replace(/^~/, HOME);
const PROJECTS = readdirSync(PROJECTS_DIR)
  .map((name) => join(PROJECTS_DIR, name))
  .filter((dir) => existsSync(join(dir, ".git")))
  .sort();
const MODELS = ["fable", "opus", "opus[1m]", "sonnet", "haiku"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

async function start(values: Values, name?: string) {
  // "auto" leaves the choice to the launch policy: the account whose week resets soonest, Fable before Opus.
  // If routing fails, a hand-picked account and model still start; Auto falls back to the default account.
  const picked = await route([
    ...(values.account !== "auto" ? ["--account", values.account] : []),
    ...(values.model !== "auto" ? ["--model", values.model] : []),
    "--effort",
    values.effort,
  ]).catch(() => ({
    config_dir: ACCOUNTS.find((a) => a.id === values.account)?.dir ?? "",
    model: values.model !== "auto" ? values.model : null,
    effort: values.effort,
    reason: "routing unavailable",
  }));
  const account = accountOf(picked.config_dir || undefined);
  const command = [
    `${account.env}claude`,
    ...(picked.model ? ["--model", shellQuote(picked.model)] : []),
    ...(picked.effort ? ["--effort", picked.effort] : []),
    ...(name ? ["--name", shellQuote(name)] : []),
    ...(values.prompt.trim() ? ["--", shellQuote(values.prompt.trim())] : []),
  ].join(" ");
  await openTab(values.project, command);
  await showHUD(`Claude in ${tilde(values.project)} on ${account.label}: ${picked.reason}`);
  await popToRoot();
}

// Prefilled by Resume Handoff: its folder (a worktree is offered beside the checkouts), kickoff prompt and name.
export function StartForm({ project, prompt, name }: { project?: string; prompt?: string; name?: string }) {
  const projects = project && !PROJECTS.includes(project) ? [project, ...PROJECTS] : PROJECTS;
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Start in Warp"
            onSubmit={(values: Values) => void start(values, name).catch(showFailureToast)}
          />
        </ActionPanel>
      }
    >
      {/* A prefilled project must not be overridden by the last one picked. */}
      <Form.Dropdown id="project" title="Project" storeValue={!project} defaultValue={project}>
        {projects.map((dir) => (
          <Form.Dropdown.Item key={dir} value={dir} title={tilde(dir)} />
        ))}
      </Form.Dropdown>
      <Form.TextArea id="prompt" title="Prompt" placeholder="Optional: the first message" defaultValue={prompt} />
      <Form.Dropdown id="account" title="Account" storeValue defaultValue="auto">
        <Form.Dropdown.Item value="auto" title="Auto (soonest weekly reset)" />
        {ACCOUNTS.map((a) => (
          <Form.Dropdown.Item key={a.id} value={a.id} title={a.label} />
        ))}
      </Form.Dropdown>
      <Form.Dropdown id="model" title="Model" storeValue defaultValue="auto">
        <Form.Dropdown.Item value="auto" title="Auto (Fable, then Opus)" />
        {MODELS.map((m) => (
          <Form.Dropdown.Item key={m} value={m} title={m} />
        ))}
      </Form.Dropdown>
      <Form.Dropdown id="effort" title="Effort" storeValue defaultValue="high">
        {EFFORTS.map((e) => (
          <Form.Dropdown.Item key={e} value={e} title={e} />
        ))}
      </Form.Dropdown>
    </Form>
  );
}

export default function Command() {
  return <StartForm />;
}
