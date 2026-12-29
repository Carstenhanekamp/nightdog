import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { COMMANDS } from "./commands.ts";
import { createMcpServer } from "./index.ts";
import { activeTools, TOOLS } from "./tools.ts";

const open = async (cwd?: string, active?: Set<string>) => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(cwd, async () => undefined, active).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return { client, say: async (name: string) => ((await client.getPrompt({ name })).messages[0].content as { text: string }).text };
};

it("lists every command, and only names tools that exist", async () => {
  const { client, say } = await open();
  expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(COMMANDS.map((c) => c.name));
  const known = new Set([...TOOLS.map((t) => t.name), "nightdog_show_issues"]); // the last one only for clients with views
  for (const c of COMMANDS) for (const t of [...c.tools, ...(c.text.match(/nightdog_\w+/g) ?? [])]) expect(known, `${c.name}: ${t}`).toContain(t);
  expect(await say("fix")).toMatch(/what I typed after this command[^]*Commit, then call nightdog_check/);
});

it("runs every command on a new project, and says which tool to turn on when one is off", async () => {
  const all = activeTools({ tools: {} });
  for (const off of [undefined, "nightdog_hosting", "nightdog_task"]) {
    const { say } = await open(undefined, new Set([...all].filter((t) => t !== off)));
    for (const c of COMMANDS.filter((c) => c.name !== "workflow-setup")) expect(await say(c.name), `${off}: ${c.name}`).toContain(off && c.tools.includes(off) ? `needs ${off}, which is off in this project` : c.text);
  }
  // no nightdog_check: the way of working must not ask for it
  expect(await (await open(undefined, new Set(["nightdog_blog"]))).say("blog")).not.toContain("nightdog_check");
});

it("gives the workflow template of the project, without the steps that are there", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-cmd-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "shop", scripts: { lint: "eslint", test: "vitest", build: "next build" }, dependencies: { next: "16.0.0" } }));
  mkdirSync(join(root, ".claude", "skills", "bouwen"), { recursive: true }); // the Dutch name of Build
  writeFileSync(join(root, ".claude", "skills", "bouwen", "SKILL.md"), "---\nname: bouwen\ndescription: x\n---\n\n# Bouwen\n");
  const { say } = await open(root);
  const text = await say("workflow-setup");
  expect(text).toContain('template "Frontend only"');
  expect(text).toMatch(/leave them as they are: \.claude\/skills\/bouwen\/SKILL\.md/);
  expect(text.match(/^--- \.claude.*$/gm)).toEqual(["design", "check", "test", "ship"].map((f) => `--- .claude/skills/${f}/SKILL.md`));
  expect(text).toMatch(/- Lint: `\w+ run lint`/);
  for (const f of ["design", "check", "test", "ship"]) {
    mkdirSync(join(root, ".claude", "skills", f));
    writeFileSync(join(root, ".claude", "skills", f, "SKILL.md"), `---\nname: ${f}\ndescription: x\n---\n\n# ${f}\n`);
  }
  expect(await say("workflow-setup")).toMatch(/^This project already has all five workflow steps/);
});
