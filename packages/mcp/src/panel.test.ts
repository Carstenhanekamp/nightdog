import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createMcpServer } from "./index.ts";
import { NOT_SHOWN } from "./issueText.ts";
import { type IssuePanel, panelOf } from "./panel/data.ts";
import { addTask, readTasks, recordCheck, reportTask } from "./tasks.ts";
import { readPanel } from "./panel.ts";
import { readSecurity, reportFindings } from "./security.ts";
import { activeTools, ADVISED_MAX, PROFILES } from "./tools.ts";

process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-panel-cache-"));
const views = { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } } };
async function connect(root: string, withViews: boolean, active?: Set<string>) {
  const [client, server] = InMemoryTransport.createLinkedPair();
  await createMcpServer(root, async () => undefined, active).connect(server);
  const c = new Client({ name: "test", version: "1" }, withViews ? views : {});
  await c.connect(client);
  return c;
}
const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);

// A Payload project where anyone can change the posts, next to a fixed password.
function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "nightdog-panel-")));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "p", dependencies: { next: "16.0.0", payload: "3.0.0" } }));
  writeFileSync(join(root, "payload.config.ts"), 'import { buildConfig } from "payload";\nimport { Posts } from "./Posts";\nexport default buildConfig({ secret: process.env.S ?? "", collections: [Posts] });\n');
  writeFileSync(join(root, "Posts.ts"), 'import type { CollectionConfig } from "payload";\nexport const Posts: CollectionConfig = {\n  slug: "posts",\n  access: {\n    // password: hunter2\n    update: () => true,\n  },\n  fields: [],\n};\n');
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  return root;
}
const KEY = "payload:open-write:Posts.ts#posts";

it("gives the panel only to a client that can show it", async () => {
  const root = project();
  const [with_, without] = [await connect(root, true), await connect(root, false)];
  const [a, b] = [await names(with_), await names(without)];
  expect(a.filter((n) => !b.includes(n))).toEqual(["nightdog_show_issues", "nightdog_panel"]);
  expect((await with_.listTools()).tools.find((t) => t.name === "nightdog_panel")!._meta).toMatchObject({ ui: { visibility: ["app"] } }); // the agent does not see it
  // One tool on top of the profile's; without nightdog_list_issues there is no panel either.
  for (const p of PROFILES) expect((await names(await connect(root, true, activeTools({ profile: p, overrides: {} })))).filter((n) => n !== "nightdog_panel").length, p).toBeLessThanOrEqual(ADVISED_MAX + 1);
  expect(await names(await connect(root, true, new Set(["nightdog_task"])))).toEqual(["nightdog_task"]);
  expect(getUiCapability(views.capabilities)?.mimeTypes).toContain(RESOURCE_MIME_TYPE);
});

it("sends the page without addresses outside", async () => {
  const c = await connect(project(), true);
  // The address the tools name is the one in the list, and it is new for each version of the page.
  const [{ uri }] = (await c.listResources()).resources;
  expect(uri).toMatch(/^ui:\/\/nightdog\/issues-\w+\.html$/);
  for (const t of (await c.listTools()).tools.filter((t) => t._meta?.ui)) expect(t._meta!.ui).toMatchObject({ resourceUri: uri });
  const read = async (uri: string) => (await c.readResource({ uri })).contents as { uri: string; mimeType: string; text: string }[];
  const [page] = await read(uri);
  expect(await read("ui://nightdog/issues.html")).toMatchObject([{ uri: "ui://nightdog/issues.html", text: page.text }]); // from an older chat
  expect(page.mimeType).toBe(RESOURCE_MIME_TYPE);
  expect(page.text).toContain("Nightdog reads your project");
  expect(page.text).not.toMatch(/(?:src|href)\s*=\s*["']?https?:|@import|url\(\s*["']?https?:/i);
  expect(page.text.match(/<\/script/gi)).toHaveLength(1); // nothing in the code ends it early
});

it("shows the issues to the user and a line to the agent, never a line with a password", async () => {
  const c = await connect(project(), true);
  const r = await c.callTool({ name: "nightdog_show_issues", arguments: {} });
  const data = r.structuredContent as unknown as IssuePanel;
  const mine = data.issues.find((i) => i.key === KEY)!;
  expect(mine.lines!.map((l) => l.text)).toEqual([NOT_SHOWN, "    update: () => true,"].slice(-mine.lines!.length));
  expect(JSON.stringify(r)).not.toContain("hunter2");
  const body = (r.content as { text: string }[])[0].text;
  expect(body).toMatch(/^The panel shows \d+ open issues?\./);
  expect(body).not.toContain(KEY);
  // A folder that is no project has its own answer.
  const empty = realpathSync(mkdtempSync(join(tmpdir(), "nightdog-empty-")));
  expect(((await c.callTool({ name: "nightdog_show_issues", arguments: { path: empty } })).structuredContent as unknown as IssuePanel).folder).toBe(empty);
});

it("keeps a key in a name, an address or a sentence off the screen", async () => {
  const root = project();
  const token = "ghp_" + "example0".repeat(4);
  const issue = (key: string, title: string, file?: string) => ({ key, title, source: "docs", severity: "warning", place: { file, line: file ? 1 : undefined }, area: "documentation", fix: "" }) as never;
  const issues = [issue(`docs:link:README.md:./admin.md?token=${token}`, `./admin.md?token=${token} does not exist`), issue("docs:link:a:b", "b does not exist", `src/${token}.ts`), issue(`docs:link:${"deep/".repeat(130)}`, "Deep"), issue("payload:secret:payload.config.ts", "Payload secret is in the code")];
  const list = await readPanel(root, { list: true }, async () => ({ issues, checks: [], tasks: [] }));
  expect(JSON.stringify(list)).not.toContain(token);
  expect(list.issues.map((i) => i.block?.why)).toEqual(["name", undefined, "name", undefined]);
  expect(list.issues[3].title).toBe("Payload secret is in the code"); // the word alone is no secret
  const { id } = await addTask(root, "Mine", "Mine.", [KEY]);
  await reportTask(root, id, { start: true, steps: ["Posts"], step: 1 }, "test");
  await reportTask(root, id, { done: true, pr: `https://me:${token}@github.com/x/y/pull/1`, deploy: ["Set DATABASE_PASSWORD in Vercel to:", "correcthorse9", "The admin password is hunter2"] }, "test");
  const nothing = async () => ({ issues: [], checks: [], tasks: [] });
  const task = (await readPanel(root, { task: id }, nothing)).task!;
  expect([task.pr, task.deploy]).toEqual([NOT_SHOWN, [NOT_SHOWN, NOT_SHOWN, NOT_SHOWN]]);
  // Done in the seconds before the click on Stop: it stays done.
  const before = (await readTasks(root)).find((t) => t.id === id)!.state;
  expect((await readPanel(root, { task: id, stop: true }, nothing)).task!.state).toBe(before);
  expect(before).not.toBe("run");
  await reportFindings(root, "security-review", [{ title: "Hardcoded password hunter2secret in a", severity: "high", file: "Posts.ts" }, { title: "B", severity: "high", rule: "password-hunter2" }]);
  expect(JSON.stringify((await readSecurity(root)).runs.flatMap((r) => r.findings.map((f) => f.key)))).not.toContain("hunter2");
});

it("finds the task the agent opened after Start, follows it and stops it", async () => {
  const root = project();
  const c = await connect(root, true);
  const ask = async (args: object) => {
    const r = await c.callTool({ name: "nightdog_panel", arguments: { path: root, ...args } });
    if (r.isError) throw new Error((r.content as { text: string }[])[0].text);
    // As the Code tab of Claude passes it on: only the text.
    const data = panelOf({ content: r.content })!;
    expect(data).toEqual(r.structuredContent);
    return data;
  };
  await addTask(root, "Before", "Before.", [KEY]);
  await new Promise((r) => setTimeout(r, 5));
  const since = Date.now();
  expect((await ask({ keys: [KEY], since })).task).toBeUndefined(); // that one was there before Start
  await addTask(root, "Other", "Other.", ["payload:secret:x"]);
  const { id } = await addTask(root, "Mine", "Mine.", [KEY], undefined, [{ key: KEY, keys: [KEY], title: "Anyone can change posts", severity: "error", file: "Posts.ts", line: 5 }]);
  await reportTask(root, id, { start: true, steps: ["Posts"], step: 0 }, "test");
  const found = await ask({ keys: [KEY], since });
  expect(found).toMatchObject({ list: false, issues: [], task: { id, state: "run", steps: 1, done: 0, rows: [{ title: "Anyone can change posts" }] } });
  // An issue the task names but had no title of does not fall out of the proof.
  const two = await addTask(root, "Two", "Two.", ["git:ci-failed:main:abcdef1", KEY], undefined, [{ key: KEY, keys: [KEY], title: "Posts", severity: "error" }]);
  expect((await ask({ task: two.id })).task!.rows.map((r) => r.key)).toEqual(["git:ci-failed:main:abcdef1", KEY]); // in the order of the steps
  // What is later is not gone, and an error with a password stays away.
  await recordCheck(root, id, { open: ["login failed: password=hunter2"], checks: [{ name: "build", ok: true }], problems: [{ key: KEY, state: "later" }] });
  const checked = (await ask({ task: id })).task!;
  expect([checked.rows[0].state, checked.note]).toEqual(["later", NOT_SHOWN]);
  expect((await ask({ task: id, stop: true })).task!.state).toBe("stopped");
  expect((await readTasks(root)).filter((t) => t.state === "stopped")).toHaveLength(1);
  await expect(ask({ task: "tnone" })).rejects.toThrow("No task tnone");
  // Nightdog's own run is stopped in the app, which also ends its process.
  const own = await addTask(root, "Own", "Own.", [KEY]);
  await reportTask(root, own.id, { start: true, branch: `nightdog/${own.id}` }, "test");
  mkdirSync(join(root, "sub"));
  if ((await ask({ task: own.id })).task!.own) await expect(ask({ task: own.id, stop: true })).rejects.toThrow("in the app");
});
