import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createMcpServer, memoryInstructions, readCalls, startMcpServer } from "./index.ts";
import { callsByClient, connectClient, mcpSetups, nightdogCommand, opencodeCommand, parseAuthStatus, readMcpOverview } from "./clients.ts";
import { activeTools, readMcpConfig, setTool, TOOLS, updateMcpConfig } from "./tools.ts";

process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-mcp-"));

const withConfig = (config: object) => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-tools-"));
  mkdirSync(join(root, ".nightdog"));
  writeFileSync(join(root, ".nightdog", "config.json"), JSON.stringify(config));
  return { root, file: () => JSON.parse(readFileSync(join(root, ".nightdog", "config.json"), "utf8")) };
};

describe("tools", () => {
  it("has every tool on except the two that write drafts, and keeps only real choices", async () => {
    const config = await readMcpConfig(mkdtempSync(join(tmpdir(), "nightdog-tools-")));
    expect(config).toEqual({ tools: {} });
    expect(TOOLS.map((t) => t.name).filter((n) => !activeTools(config).has(n))).toEqual(["nightdog_blog_draft", "nightdog_content_draft"]);
    expect(activeTools(setTool(config, "nightdog_blog_draft", true)).has("nightdog_blog_draft")).toBe(true);

    const off = setTool(config, "nightdog_git", false);
    expect(off).toEqual({ tools: { nightdog_git: false } });
    expect(activeTools(off).has("nightdog_git")).toBe(false);
    expect(setTool(off, "nightdog_git", true)).toEqual({ tools: {} }); // back to the default
    expect(() => setTool(config, "nope", true)).toThrow("Unknown tool");
  });

  it("keeps the switches of the chosen profile of 0.1.0, and writes the new form on the first change", async () => {
    const old = { other: 1, mcp: { profile: "ship", overrides: { ship: { nightdog_git: false, nightdog_blog_draft: true, nightdog_blog: true }, build: { nightdog_task: false } } } };
    const { root, file } = withConfig(old);
    expect(await readMcpConfig(root)).toEqual({ tools: { nightdog_git: false, nightdog_blog_draft: true } });
    expect(file()).toEqual(old); // reading writes nothing
    await updateMcpConfig(root, (c) => setTool(c, "nightdog_hosting", false));
    expect(file()).toEqual({ other: 1, mcp: { tools: { nightdog_git: false, nightdog_blog_draft: true, nightdog_hosting: false } } });
    // no profile chosen was Build
    expect(await readMcpConfig(withConfig({ mcp: { overrides: { build: { nightdog_task: false } } } }).root)).toEqual({ tools: { nightdog_task: false } });
    // a file edited by hand
    expect(await readMcpConfig(withConfig({ mcp: { tools: { nightdog_git: "no", nope: false } } }).root)).toEqual({ tools: {} });
  });

  it("keeps quick switches and leaves a broken config.json alone", async () => {
    const root = mkdtempSync(join(tmpdir(), "nightdog-tools-"));
    await Promise.all(["nightdog_git", "nightdog_list_issues"].map((t) => updateMcpConfig(root, (c) => setTool(c, t, false))));
    expect(await readMcpConfig(root)).toEqual({ tools: { nightdog_git: false, nightdog_list_issues: false } });

    writeFileSync(join(root, ".nightdog", "config.json"), '{ "other": 1, }');
    expect(await readMcpConfig(root)).toEqual({ tools: {} }); // reading: defaults
    await expect(updateMcpConfig(root, (c) => c)).rejects.toThrow("cannot be read");
    expect(readFileSync(join(root, ".nightdog", "config.json"), "utf8")).toBe('{ "other": 1, }');
    await expect(startMcpServer(join(root, "${workspaceFolder}"))).rejects.toThrow("folder not found");
  });

  it("registers only the active tools and notes each call", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(join(import.meta.dirname, "..", "..", "..", "fixtures"), async () => undefined, new Set(["nightdog_project_info"])).connect(serverSide);
    const client = new Client({ name: "test-client", version: "0.0.0" });
    await client.connect(clientSide);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["nightdog_project_info"]);
    await client.callTool({ name: "nightdog_project_info", arguments: { path: "example-shop" } });
    await client.close();
    // the note is written in the background
    await vi.waitFor(async () => expect((await readCalls())["test-client"]).toMatchObject({ tool: "nightdog_project_info" }));
  });

  it("logs a decision and reads the memory back", async () => {
    const root = mkdtempSync(join(tmpdir(), "nightdog-mem-"));
    writeFileSync(join(root, "AGENTS.md"), "# Rules\n");
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(root, async () => undefined).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    const say = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0].text;
    expect(await say("nightdog_log_decision", { title: "Use Payload", context: "A CMS was needed.", decision: "Payload, it runs inside Next.js." })).toBe("Saved .nightdog/memory/0001-use-payload.md");
    expect((await say("nightdog_read_memory", {})).split("\n")).toEqual([
      "1 decisions · 0 plans · always loaded 0.0 KB of 8.0 KB",
      "agents   always   AGENTS.md  AGENTS.md",
      "decision request  .nightdog/memory/0001-use-payload.md  0001: Use Payload",
    ]);
    expect(await say("nightdog_read_memory", { id: ".nightdog/memory/0001-use-payload.md" })).toContain("**Decision.** Payload, it runs inside Next.js.");
    expect(await say("nightdog_read_memory", { id: "../secret" })).toContain("No memory item");
    await client.close();
    expect(await memoryInstructions(root)).not.toContain("0001"); // on request: not in the instructions
    expect(await memoryInstructions(root)).toMatch(/nightdog_task, open[\s\S]*nightdog_check[\s\S]*Never merge or deploy/); // the agent's workflow, plan 0070
  });

  it("adds Nightdog to Cursor's own config and leaves a broken one alone", async () => {
    const home = mkdtempSync(join(tmpdir(), "nightdog-home-"));
    const saved = [process.env.HOME, process.env.USERPROFILE];
    process.env.HOME = process.env.USERPROFILE = home;
    try {
      mkdirSync(join(home, ".cursor"));
      const file = join(home, ".cursor", "mcp.json");
      writeFileSync(file, JSON.stringify({ mcpServers: { other: { url: "https://example.com" } } }));
      await connectClient("cursor", home);
      const json = JSON.parse(readFileSync(file, "utf8"));
      expect(Object.keys(json.mcpServers)).toEqual(["other", "nightdog-dev"]); // tests run from the source
      expect(json.mcpServers["nightdog-dev"].args.slice(-2)).toEqual(["mcp", "${workspaceFolder}"]);

      writeFileSync(file, "{ broken");
      await expect(connectClient("cursor", home)).rejects.toThrow("cannot be read");
      expect(readFileSync(file, "utf8")).toBe("{ broken");
    } finally {
      [process.env.HOME, process.env.USERPROFILE] = saved;
    }
  });
});

// A home folder of its own, so no test touches the settings of whoever runs it.
async function withHome(use: (home: string) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "nightdog-home-"));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PATH: process.env.PATH };
  process.env.HOME = process.env.USERPROFILE = home;
  try {
    await use(home);
  } finally {
    Object.assign(process.env, saved);
  }
}

it("adds Nightdog to Freebuff's file, next to other servers and with nothing Freebuff refuses", () =>
  withHome(async (home) => {
    const file = join(home, ".agents", "mcp.json");
    mkdirSync(join(home, ".agents"));
    writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: "x", env: { KEY: "secret" } } } }), { mode: 0o600 });
    const stateNow = async () => (await readMcpOverview(home)).clients.find((c) => c.id === "freebuff")!.state;
    expect(await stateNow()).toBe("missing"); // ~/.agents alone can be from another tool
    mkdirSync(join(home, ".config", "manicode"), { recursive: true });
    expect(await stateNow()).toBe("off");

    await connectClient("freebuff", home);
    const { mcpServers } = JSON.parse(readFileSync(file, "utf8"));
    expect(mcpServers.other).toEqual({ command: "x", env: { KEY: "secret" } });
    expect(Object.keys(mcpServers["nightdog-dev"])).toEqual(["command", "args"]); // one other key and Freebuff skips the whole file
    expect(mcpServers["nightdog-dev"].args.at(-1)).toBe("mcp"); // no project folder: the entry counts for every project
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600); // it can hold keys
    expect(await stateNow()).toBe("connected");

    writeFileSync(file, "{ broken");
    await expect(connectClient("freebuff", home)).rejects.toThrow("cannot be read");
    expect(readFileSync(file, "utf8")).toBe("{ broken");
  }), 30_000);

it.skipIf(process.platform === "win32")("connects opencode 1 through its own command, outside the project", () =>
  withHome(async (home) => {
    const bin = join(home, ".opencode", "bin");
    mkdirSync(bin, { recursive: true });
    const fake = (version: string) => writeFileSync(join(bin, "opencode"), `#!/bin/sh\nif [ "$1" = --version ]; then echo ${version}; else pwd > "$HOME/ran"; echo "$@" >> "$HOME/ran"; fi\n`, { mode: 0o755 });
    fake("1.19.6");
    process.env.PATH = `${bin}:${process.env.PATH}`; // before an opencode of whoever runs this
    const project = mkdtempSync(join(tmpdir(), "nightdog-project-"));
    await connectClient("opencode", project);
    const [folder, command] = readFileSync(join(home, "ran"), "utf8").trim().split("\n");
    expect(folder).toBe(realpathSync(home));
    expect(command).toBe(["mcp", "add", "nightdog-dev", "--", ...nightdogCommand(), "mcp"].join(" "));
    fake("2.0.1");
    await expect(connectClient("opencode", project)).rejects.toThrow("this is 2.0.1");
  }), 30_000);

it("reads only Nightdog's own entry from opencode's settings", () => {
  expect(opencodeCommand(JSON.stringify({ mcp: { nightdog: { type: "local", command: ["/app/nightdog", "mcp"] } } }), "nightdog")).toBe("/app/nightdog");
  expect(opencodeCommand(JSON.stringify({ mcp: { nightdog: { type: "local", command: ["/app/nightdog", "mcp"], enabled: false } } }), "nightdog")).toBeUndefined();
  expect(opencodeCommand(JSON.stringify({ mcp: { other: {} } }), "nightdog")).toBeUndefined();
  expect(opencodeCommand("no JSON", "nightdog")).toBeUndefined();
});

it("gives each tool the server in its own shape, with a project folder only where the tool has none", () => {
  const setups = Object.fromEntries(mcpSetups(["/app/nightdog"], "/work/shop", "nightdog").map((s) => [s.id, { json: JSON.parse(s.text), pinned: s.pinned }]));
  expect(setups.zed).toEqual({ json: { context_servers: { nightdog: { command: "/app/nightdog", args: ["mcp"] } } } });
  expect(setups.vscode.json).toEqual({ servers: { nightdog: { type: "stdio", command: "/app/nightdog", args: ["mcp", "${workspaceFolder}"] } } });
  expect(setups.opencode.json).toEqual({ mcp: { nightdog: { type: "local", command: ["/app/nightdog", "mcp"] } } });
  expect(setups.freebuff.json).toEqual({ mcpServers: { nightdog: { command: "/app/nightdog", args: ["mcp"] } } });
  expect(setups["claude-desktop"]).toEqual({ json: { mcpServers: { nightdog: { command: "/app/nightdog", args: ["mcp", "/work/shop"] } } }, pinned: true });
  expect(setups.other).toEqual(setups["claude-desktop"]);
});

it("shows tools without a row of their own once they called, and keeps Claude Desktop apart from Claude Code", () => {
  const now = 100 * 86_400_000;
  const call = (days: number) => ({ tool: "nightdog_git", at: now - days * 86_400_000 });
  const { last, others } = callsByClient({ "claude-code": call(3), "claude-ai": call(1), codebuff: call(2), opencode: call(4), Zed: call(0), unknown: call(0), old: call(31) }, now);
  expect(Object.fromEntries(last)).toEqual({ claude: call(3).at, freebuff: call(2).at, opencode: call(4).at });
  expect(others.map((o) => o.name)).toEqual(["Zed", "Claude Desktop"]);
});

it("reads nothing when it is started outside a project, until it gets the folder", () =>
  withHome(async (home) => {
    const shop = join(home, "shop");
    mkdirSync(join(shop, "app"), { recursive: true });
    writeFileSync(join(shop, "package.json"), JSON.stringify({ name: "shop", dependencies: { next: "15.0.0" } }));
    writeFileSync(join(shop, "app", "page.tsx"), "export default function Page() { return null; }");
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(home, async () => undefined).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    const say = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0].text;
    const { tools } = await client.listTools();
    for (const t of tools) {
      expect(t.inputSchema.properties, t.name).toHaveProperty("path"); // else it could never say which project
      if (!t.inputSchema.required?.length) expect(await say(t.name, {}), t.name).toMatch(/^Which project\?/);
    }
    expect(await say("nightdog_project_info", { path: shop })).toContain("shop · Next.js");
    expect(await say("nightdog_project_info", { path: "shop" })).toContain("shop · Next.js");
    const prompt = async (name: string) => ((await client.getPrompt({ name })).messages[0].content as { text: string }).text;
    expect(await prompt("issues")).toMatch(/^Which project\?/);
    expect(await prompt("workflow-setup")).toContain("opened in the project's folder");
    await client.close();
  }), 30_000);

it("reads Claude Code's login from auth status", () => {
  expect(parseAuthStatus('{"loggedIn": false, "authMethod": "none"}')).toBe(false);
  expect(parseAuthStatus('{"loggedIn": true}')).toBe(true);
  expect(parseAuthStatus("Not logged in")).toBeUndefined(); // an older Claude Code without JSON: unknown, no button
});
