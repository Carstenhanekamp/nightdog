import { findBin, ghRun, GhMissing, shellPath } from "@nightdog/adapters";
import { writeJson } from "@nightdog/core";
import type { EnvironmentConfig, McpClient, McpClientId, McpOverview, McpService, McpSetup } from "@nightdog/protocol";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isSea } from "node:sea";
import { promisify } from "node:util";
import { readHosts, targetLabel } from "./hosting.ts";
import { readCalls, type Calls } from "./index.ts";
import { isActive, readMcpConfig, TOOLS, type McpConfig } from "./tools.ts";

// `pnpm tauri dev` puts node and the sidecar's source here while it builds (build-sidecar.mjs --dev); in every other build it is empty.
const source = (): string[] | undefined => (process.env.NIGHTDOG_DEV_SOURCE ? JSON.parse(process.env.NIGHTDOG_DEV_SOURCE) : isSea() ? undefined : [process.execPath, process.argv[1]]);

// How a client starts `nightdog mcp`: the app's own binary (on Linux the AppImage, not its temporary mount),
// or node with the source while developing, so a new session has the newest code without a build.
export const nightdogCommand = (): string[] => source() ?? [process.env.APPIMAGE || process.execPath];

// The name in the client's settings (plan 0091). A development version has its own, so it leaves the installed app connected.
export const serverName = (): string => (source() ? "nightdog-dev" : "nightdog");

// macOS runs an app opened from Downloads or a disk image from a temporary copy; a client could not start that later.
const temporary = (path: string) => process.platform === "darwin" && (path.includes("/AppTranslocation/") || path.startsWith("/Volumes/"));

// stdin is closed, so a CLI that would ask a question fails at once instead of waiting.
const run = (bin: string, args: string[], cwd: string) => {
  const p = promisify(execFile)(bin, args, { cwd, timeout: 10_000 });
  p.child.stdin?.end();
  return p;
};
const NAMES: Record<McpClientId, string> = { claude: "Claude Code", codex: "Codex", cursor: "Cursor", opencode: "opencode", freebuff: "Freebuff" };
const IDS = Object.keys(NAMES) as McpClientId[];
export const isMcpClient = (id: unknown): id is McpClientId => IDS.includes(id as McpClientId);

// Cursor and Freebuff have no command to add a server, so one entry is merged into their file (decisions 0012 and 0138).
const FILES = { cursor: () => join(homedir(), ".cursor", "mcp.json"), freebuff: () => join(homedir(), ".agents", "mcp.json") };
const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);

// Missing: empty. Broken: an error, so it is never written over.
async function readServers(file: string): Promise<{ json: Record<string, unknown>; servers: Record<string, unknown> }> {
  const text = await readFile(file, "utf8").catch((e) => (e.code === "ENOENT" ? "{}" : Promise.reject(e)));
  const json = record(JSON.parse(text));
  const servers = record(json?.mcpServers ?? {});
  if (!json || !servers) throw new Error("Not a list of servers");
  return { json, servers };
}

// ~/.agents is shared with other tools, so it does not show that Freebuff is there. ~/.config/manicode is where its CLI
// keeps its settings, ~/.freebuff where the desktop app does.
const hasFreebuff = () => !!findBin("freebuff") || [join(".config", "manicode"), ".freebuff"].some((dir) => existsSync(join(homedir(), dir)));

// opencode from its own installer sits in ~/.opencode/bin. It runs in the home folder, never in the project: there it
// would read the project's settings too.
const opencodeBin = () => findBin("opencode", [join(homedir(), ".opencode", "bin")]);

// `debug config` prints its settings and, unlike `mcp list`, starts no server. --pure: no plugins either.
// The settings can hold keys of other servers: only our own entry is read, nothing is kept.
export const opencodeCommand = (stdout: string, server: string): unknown => {
  try {
    const entry = record(record(record(JSON.parse(stdout))?.mcp)?.[server]);
    return Array.isArray(entry?.command) && entry.enabled !== false ? entry.command[0] : undefined;
  } catch {
    return undefined;
  }
};

async function stateOf(id: McpClientId, root: string): Promise<McpClient["state"]> {
  if (id === "cursor") {
    if (!existsSync(join(homedir(), ".cursor"))) return "missing";
    return readServers(FILES.cursor()).then(({ servers }) => (servers[serverName()] ? "connected" : "off"), () => "off");
  }
  await shellPath(); // a tool from npm can sit in nvm's folder
  if (id === "freebuff") {
    if (!hasFreebuff()) return "missing";
    return readServers(FILES.freebuff()).then(({ servers }) => (record(servers[serverName()])?.command === nightdogCommand()[0] ? "connected" : "off"), () => "off");
  }
  if (id === "opencode") {
    const bin = opencodeBin();
    if (!bin) return "missing";
    return run(bin, ["debug", "config", "--pure"], homedir()).then(({ stdout }) => (opencodeCommand(stdout, serverName()) === nightdogCommand()[0] ? "connected" : "off"), () => "off");
  }
  const bin = findBin(id);
  if (!bin) return "missing";
  // `mcp get` looks in the project's local scope too, so it runs in the project folder. An entry that starts
  // another Nightdog (moved or reinstalled) counts as off, so Verbinden can fix it.
  return run(bin, ["mcp", "get", serverName()], root).then(
    ({ stdout }) => (stdout.includes(nightdogCommand().at(-1)!) ? ("connected" as const) : ("off" as const)),
    () => "off" as const,
  );
}

// Claude Code's own login, which Naar Claude needs to start it (plan 0033). `auth status` prints JSON and exits 1 when signed out.
export const parseAuthStatus = (stdout: string): boolean | undefined => {
  try {
    const loggedIn = JSON.parse(stdout).loggedIn;
    return typeof loggedIn === "boolean" ? loggedIn : undefined;
  } catch {
    return undefined;
  }
};
const claudeSignedIn = async (root: string): Promise<boolean | undefined> => {
  await shellPath();
  const bin = findBin("claude");
  if (!bin) return undefined;
  return run(bin, ["auth", "status"], root).then(
    ({ stdout }) => parseAuthStatus(stdout),
    (e: { stdout?: string }) => parseAuthStatus(String(e.stdout ?? "")),
  );
};

// Opens the browser sign-in of Claude Code and waits until it is done; only on the user's click.
export async function loginClaude(root: string): Promise<void> {
  await shellPath();
  const bin = findBin("claude");
  if (!bin) throw new Error("Claude Code was not found");
  const p = promisify(execFile)(bin, ["auth", "login"], { cwd: root, timeout: 5 * 60_000 });
  p.child.stdin?.end(); // no code can be pasted here: the browser sign-in finishes it
  await p.catch(() => {
    throw new Error("Signing in to Claude Code did not work or took longer than 5 minutes. Try again.");
  });
}

// The client names its own MCP connection; match on the product. Freebuff still uses its old name, Codebuff.
// Claude Desktop's chat calls itself claude-ai: that is not Claude Code.
export const clientOf = (name: string): McpClientId | undefined => {
  const n = name.toLowerCase();
  return n === "claude-ai" ? undefined : n.includes("codebuff") ? "freebuff" : IDS.find((id) => n.includes(id));
};

// Last call per client, and the tools without a row of their own that called this month.
export function callsByClient(calls: Calls, now = Date.now()): { last: Map<McpClientId, number>; others: McpOverview["others"] } {
  const last = new Map<McpClientId, number>();
  const others: McpOverview["others"] = [];
  for (const [name, { at }] of Object.entries(calls)) {
    const id = clientOf(name);
    if (id) last.set(id, Math.max(at, last.get(id) ?? 0));
    else if (name !== "unknown" && now - at < 30 * 86_400_000) others.push({ name: name === "claude-ai" ? "Claude Desktop" : name.slice(0, 60), lastCall: at });
  }
  return { last, others: others.sort((a, b) => b.lastCall - a.lastCall) };
}

// The same server in the shape of each tool (plan 0093). A tool that starts it in the open project gets no folder: its
// settings count for every project, so a folder would keep it on this one.
export function mcpSetups([command, ...rest]: string[], root: string, server: string): McpSetup[] {
  const args = [...rest, "mcp"];
  const setup = (id: string, name: string, where: string, key: string, entry: object, pinned?: boolean): McpSetup => ({ id, name, where, key, server, text: JSON.stringify({ [key]: { [server]: entry } }, null, 2), ...(pinned ? { pinned } : {}) });
  return [
    setup("zed", "Zed", "settings.json, from the command palette: zed: open settings file", "context_servers", { command, args }),
    setup("vscode", "VS Code", "mcp.json, from the command palette: MCP: Open User Configuration", "servers", { type: "stdio", command, args: [...args, "${workspaceFolder}"] }),
    setup("claude-desktop", "Claude Desktop", "Settings › Developer › Edit Config. Restart Claude Desktop afterwards", "mcpServers", { command, args: [...args, root] }, true),
    setup("opencode", "opencode", "~/.config/opencode/opencode.jsonc", "mcp", { type: "local", command: [command, ...args] }),
    setup("freebuff", "Freebuff", "~/.agents/mcp.json. In the desktop app, switch it on under Integrations", "mcpServers", { command, args }),
    setup("other", "Other", "The MCP settings of your tool", "mcpServers", { command, args: [...args, root] }, true),
  ];
}

// The tools part of the overview, quick to answer after a switch.
export const mcpTools = (config: McpConfig): Pick<McpOverview, "tools"> => ({
  tools: TOOLS.map((t) => ({ name: t.name, module: t.module, answer: t.answer, active: isActive(config, t) })),
});

// Overzicht's chip: only Claude Code, kept a minute per project, since its CLI takes a second or more.
const claudeStates = new Map<string, { at: number; state: Promise<McpClient["state"]> }>();
export function claudeState(root: string, now = Date.now()): Promise<McpClient["state"]> {
  const hit = claudeStates.get(root);
  if (hit && now - hit.at < 60_000) return hit.state;
  const state = stateOf("claude", root);
  claudeStates.set(root, { at: now, state });
  return state;
}

// Overzicht's MCP card: the tools without asking the clients' CLIs, which takes seconds.
export const readMcpTools = async (root: string): Promise<Pick<McpOverview, "tools">> => mcpTools(await readMcpConfig(root));

export async function readMcpOverview(root: string): Promise<McpOverview> {
  const [config, calls] = await Promise.all([readMcpConfig(root), readCalls()]);
  const { last, others } = callsByClient(calls);
  const [states, signedIn] = await Promise.all([
    Promise.all(IDS.map((id) => stateOf(id, root))),
    claudeSignedIn(root),
  ]);
  return {
    ...mcpTools(config),
    clients: IDS.map((id, i) => ({ id, name: NAMES[id], state: states[i], lastCall: last.get(id), ...(id === "claude" && signedIn !== undefined ? { signedIn } : {}) })),
    others,
    setups: mcpSetups(nightdogCommand(), root, serverName()),
  };
}

// Diensten (plan 0046): GitHub by its CLI; then each host an environment of the project uses (Hosting, by config or
// files). Nightdog keeps no host token (decision 0070): deploys come through GitHub Deployments.
export async function readServices(root: string): Promise<McpService[]> {
  const [github, hosts] = await Promise.all([
    ghRun(["auth", "status"], root).then(() => "ok" as const, (e) => (e instanceof GhMissing ? ("missing" as const) : ("login" as const))),
    readHosts(root).catch((e: Error) => e),
  ]);
  return serviceStates(github, hosts);
}

export function serviceStates(github: "ok" | "missing" | "login", hosts: EnvironmentConfig[] | Error): McpService[] {
  const gh: McpService = github === "ok" ? { id: "github", name: "GitHub", state: "ok" } : { id: "github", name: "GitHub", state: "error", reason: github === "missing" ? "gh not found" : "not signed in to gh" };
  if (hosts instanceof Error) return [gh, { id: "none", name: "Hosting", state: "error", reason: ".nightdog/config.json cannot be read" }];
  const used = [...new Set(hosts.map((e) => e.target))];
  if (!used.length) return [gh, { id: "none", name: "No host", state: "off" }];
  return [
    gh,
    // A homeserver is reached through its address (health route, tunnel check); without one nightdog_hosting cannot check it.
    ...used.map((id): McpService => (id === "homeserver" && !hosts.some((e) => e.target === id && e.url) ? { id, name: targetLabel[id], state: "error", reason: "no address set" } : { id, name: targetLabel[id], state: "ok" })),
  ];
}

// Each client writes its own config through its CLI where it has one (decision 0012); else one entry is merged into its file.
export async function connectClient(id: McpClientId, root: string): Promise<void> {
  claudeStates.delete(root);
  const [command, ...args] = nightdogCommand();
  if (temporary(command)) throw new Error("Move Nightdog to the Applications folder first and open it there; from here an AI tool cannot start it later");
  if (id === "cursor" || id === "freebuff") {
    const file = FILES[id]();
    const { json, servers } = await readServers(file).catch(() => {
      throw new Error(`${file} cannot be read; fix it first`);
    });
    // ${workspaceFolder}: Cursor fills in the open project, so one entry serves every project. Freebuff fills in nothing: its
    // CLI starts us in the project, its desktop app does not, and then the tools ask for a path (projectFolder.ts).
    // Only command and args: with a key it does not know, Freebuff skips the whole file.
    await writeJson(file, { ...json, mcpServers: { ...servers, [serverName()]: { command, args: [...args, "mcp", ...(id === "cursor" ? ["${workspaceFolder}"] : [])] } } });
    return;
  }
  await shellPath();
  if (id === "opencode") return connectOpencode([command, ...args, "mcp"]);
  const bin = findBin(id);
  if (!bin) throw new Error(`${NAMES[id]} was not found`);
  // Claude Code: local scope, per user and per project, never in Git. Codex keeps one global list and starts in the project folder.
  const add = id === "claude" ? ["mcp", "add", "--scope", "local", serverName(), "--", command, ...args, "mcp", root] : ["mcp", "add", serverName(), "--", command, ...args, "mcp"];
  await run(bin, ["mcp", "remove", ...(id === "claude" ? ["--scope", "local"] : []), serverName()], root).catch(() => {}); // an old entry, for example after a move
  await run(bin, add, root);
}

// One entry for every project: opencode starts the server in the folder it was opened in. Adding again replaces the old one.
async function connectOpencode(command: string[]): Promise<void> {
  const bin = opencodeBin();
  if (!bin) throw new Error(`${NAMES.opencode} was not found`);
  const byHand = "Use Another AI tool › Set up instead";
  const version = await run(bin, ["--version"], homedir()).then(({ stdout }) => stdout.trim(), () => "");
  // Version 2 keeps its servers in another shape and may write them into the project; not tried yet (plan 0093).
  if (!/^v?1\./.test(version)) throw new Error(`Connect works with opencode 1; this is ${version || "an unknown version"}. ${byHand}`);
  await run(bin, ["mcp", "add", serverName(), "--", ...command], homedir()).catch(() => {
    throw new Error(`opencode could not add Nightdog. Update opencode and try again. ${byHand}`);
  });
}
