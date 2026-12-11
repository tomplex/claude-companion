import { getPreferenceValues, open } from "@raycast/api";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { shellQuote, tabConfig } from "./resume";

export const HOME = homedir();
export const tilde = (path: string) => path.replace(HOME, "~");
export const preferences = getPreferenceValues<Preferences>();

export const WARP =
  preferences.warp === "oss" || (preferences.warp === "auto" && existsSync("/Applications/WarpOss.app"))
    ? { app: "WarpOss", scheme: "warposs", config: ".warp-oss" }
    : { app: "Warp", scheme: "warp", config: ".warp" };
// One fixed file, overwritten per tab: a file per session would fill Warp's tab-config menu.
const TAB_CONFIG = join(HOME, WARP.config, "tab_configs/claude-history-resume.toml");

// The default login keeps its config in ~/.claude.json. Any other has a ~/.claude-* directory of its own
// and is chosen with CLAUDE_CONFIG_DIR. Each config names its account; a transcript names its owner.
// `id` is the account id `claude-history route` uses: `default`, or the directory's suffix.
export const ACCOUNTS = [
  { id: "default", dir: join(HOME, ".claude"), config: join(HOME, ".claude.json"), env: "" },
  ...readdirSync(HOME)
    .filter((name) => name.startsWith(".claude-") && existsSync(join(HOME, name, ".claude.json")))
    .map((name) => ({
      id: name.slice(".claude-".length),
      dir: join(HOME, name),
      config: join(HOME, name, ".claude.json"),
      env: `CLAUDE_CONFIG_DIR=${shellQuote(join(HOME, name))} `,
    })),
].map((account) => ({
  ...account,
  // A for the default login, else the directory's suffix: ~/.claude-b is B.
  label: account.id === "default" ? "A" : account.id.toUpperCase(),
  uuid: JSON.parse(readFileSync(account.config, "utf8")).oauthAccount?.accountUuid as string | undefined,
}));
export type Account = (typeof ACCOUNTS)[number];

// A running Claude names its account by CLAUDE_CONFIG_DIR; none means the default login.
export const accountOf = (configDir?: string) => ACCOUNTS.find((a) => a.dir === configDir) ?? ACCOUNTS[0];

export async function openTab(dir: string, command: string) {
  mkdirSync(dirname(TAB_CONFIG), { recursive: true });
  writeFileSync(TAB_CONFIG, tabConfig(dir, command));
  await open(`${WARP.scheme}://tab_config/claude-history-resume`);
}
