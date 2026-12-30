import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { readPreviews } from "@nightdog/index";
import { closeIndex, handleLine } from "./rpc.ts";

process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-rpc-"));
afterAll(closeIndex);

const fixture = join(import.meta.dirname, "..", "..", "..", "fixtures", "example-shop");

it("answers structure questions with null before a project is open", async () => {
  for (const [method, params] of [["structure.get", {}], ["structure.graph", { route: "/" }], ["structure.paths", { collection: "products" }], ["structure.map", {}], ["content.files", {}]] as const)
    expect(JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })))!).result).toBeNull();
});

it("opens a project and reports the index", async () => {
  const sent: unknown[] = [];
  const ready = new Promise<void>((resolve) =>
    handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "project.open", params: { path: fixture } }), (method, params: any) => {
      sent.push([method, params.state]);
      if (params.state === "ready") resolve();
    }).then((out) => expect(JSON.parse(out!)).toMatchObject({ id: 1, result: { name: "example-shop", framework: "nextjs" } })),
  );
  await ready;
  expect(sent).toEqual([["index.changed", "indexing"], ["index.changed", "ready"]]);
  const status = JSON.parse((await handleLine('{"jsonrpc":"2.0","id":4,"method":"index.status"}'))!);
  expect(status.result).toMatchObject({ state: "ready", summary: { files: 15, routes: 5 } });
  const structure = JSON.parse((await handleLine('{"jsonrpc":"2.0","id":5,"method":"structure.get"}'))!);
  expect(structure.result.routes.find((r: any) => r.path === "/api/orders").collections).toEqual(["orders"]);
  // Plan 0067: the graph's edges, a lit path and where a collection is used.
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method, params })))!).result;
  const graph = await rpc("structure.graph", { route: "/products/[slug]" });
  expect(graph.reaches).toEqual({ apis: ["/api/orders"], collections: ["products"] });
  expect(graph.edges).toContainEqual({ from: "c:components/ProductCard.tsx#ProductCard", to: "api:/api/orders", crosses: true });
  expect(graph.gaps).toEqual([]);
  const paths = await rpc("structure.paths", { route: "/products/[slug]", target: "products" });
  expect(paths.paths[0].hops.map((h: any) => h.name)).toEqual(["getProduct", "products"]);
  expect(paths).toMatchObject({ more: false, gaps: [] });
  expect((await rpc("structure.paths", { collection: "products" })).upstream.map((u: any) => u.route)).toEqual(["/products/[slug]"]);
  // Part B: the map, one section per first URL segment.
  const map = await rpc("structure.map", {});
  expect(map.sections.map((s: any) => s.key)).toContain("sec:/products");
  expect(map.sections.find((s: any) => s.key === "sec:/products").pages).toEqual(["/products/[slug]"]);
  expect(map.edges).toContainEqual({ from: "sec:/products", to: "api:/api/orders", crosses: true });

  // Opnieuw indexeren: the same project, indexed again.
  sent.length = 0;
  await new Promise<void>((resolve) => void handleLine('{"jsonrpc":"2.0","id":7,"method":"index.refresh"}', (method, params: any) => (sent.push([method, params.state]), params.state === "ready" && resolve())));
  expect(sent).toEqual([["index.changed", "indexing"], ["index.changed", "ready"]]);
  const again = JSON.parse((await handleLine('{"jsonrpc":"2.0","id":8,"method":"index.status"}'))!).result.summary;
  expect(again).toMatchObject({ files: 15 });
  expect(again.indexedAt).toBeGreaterThanOrEqual(status.result.summary.indexedAt);
  expect(again.changedAt).toBeGreaterThan(0);
  expect(again.changedAt).toBe(status.result.summary.changedAt); // looking again is not a change
});

it("builds previews only for components in the index", async () => {
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 6, method, params })))!);
  expect((await rpc("preview.build", { file: "package.json", name: "x" })).error.message).toContain("No component");
  // The fixture has no node_modules, so React cannot be found: the card keeps its sketch with the reason.
  const button = (await rpc("preview.build", { file: "components/Button.tsx", name: "Button" })).result;
  expect(button).toMatchObject({ ok: false, code: "build", detail: expect.stringContaining('Could not resolve "react') });
  expect((await rpc("preview.build", { file: "app/page.tsx", name: "Page" })).result).toEqual({ ok: false, code: "screen" });
  // Whatever the frame sends is reduced to a known status with a short, clean detail.
  expect((await rpc("preview.result", { file: "components/Nav.tsx", name: "Nav", status: { ok: false, code: "evil", detail: "boom\u0000\n" + "x".repeat(500) } })).result).toBe(true);
  // written in the background: wait for it rather than a fixed time (Windows may retry the rename)
  await vi.waitFor(() => expect(readPreviews(fixture)["components/Nav.tsx#Nav"]).toMatchObject({ ok: false, code: "render" }));
  const saved = readPreviews(fixture)["components/Nav.tsx#Nav"];
  expect(saved.ok === false && saved.detail).toBe(("boom " + "x".repeat(500)).slice(0, 200));
  await rpc("preview.result", { file: "components/Nav.tsx", name: "Nav", status: { cancel: true } });
  await vi.waitFor(() => expect(readPreviews(fixture)["components/Nav.tsx#Nav"]).toBeUndefined());
});

it("reports unknown methods, bad JSON and failures", async () => {
  const unknown = JSON.parse((await handleLine('{"jsonrpc":"2.0","id":2,"method":"nope"}'))!);
  expect(unknown.error.code).toBe(-32601);
  const bad = JSON.parse((await handleLine("{oops"))!);
  expect(bad.error.code).toBe(-32700);
  const failed = JSON.parse((await handleLine('{"jsonrpc":"2.0","id":3,"method":"project.open","params":{"path":"/nope"}}'))!);
  expect(failed).toMatchObject({ id: 3, error: { code: -32000 } });
});

it("saves memory only over the text the edit started from", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-rpc-mem-"));
  mkdirSync(join(root, ".nightdog", "plans"), { recursive: true });
  const plan = join(root, ".nightdog", "plans", "0001-blog.md");
  writeFileSync(plan, "---\nstep: build\n---\n# Blog\n");
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method, params }), () => {}))!);
  await rpc("project.open", { path: root });
  const id = ".nightdog/plans/0001-blog.md";
  const base = (await rpc("memory.read", { id })).result;
  writeFileSync(plan, "---\nstep: check\n---\n# Blog\n"); // Claude Code moves the plan on meanwhile
  expect((await rpc("memory.save", { id, base, text: base + "\nMine\n" })).error.message).toContain("changed in the meantime");
  expect(readFileSync(plan, "utf8")).toContain("step: check");
  const now = (await rpc("memory.read", { id })).result;
  expect((await rpc("memory.save", { id, base: now, text: now + "Mine\n" })).result.items[0].id).toBe(id);
  expect((await rpc("memory.read", { id: "../../etc/passwd" })).error.message).toContain("No memory item");
});

it("reads and saves the documentation, and nothing outside the list", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-rpc-docs-"));
  mkdirSync(join(root, "docs", "screens"), { recursive: true });
  writeFileSync(join(root, "README.md"), "# Shop\r\n\r\nHello\r\n");
  writeFileSync(join(root, "AGENTS.md"), "# Rules\n");
  writeFileSync(join(root, "docs", "setup.md"), "```sh\n# install\n```\n\n# Set up\n");
  writeFileSync(join(root, "docs", "screens", "cart.md"), "No title\n");
  writeFileSync(join(root, "notes.md"), "mine\n");
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method, params }), () => {}))!);
  await rpc("project.open", { path: root });
  const m = (await rpc("memory.get", {})).result;
  expect(m.items.map((i: any) => [i.kind, i.id, i.title])).toEqual([["agents", "AGENTS.md", "AGENTS.md"], ["doc", "README.md", "README.md"], ["doc", "docs/setup.md", "Set up"], ["doc", "docs/screens/cart.md", "cart.md"]]);
  expect(m.budget).toBe(8); // documentation is not loaded into every session
  // The editor gives \n back; the file keeps its Windows line endings.
  const saved = await rpc("memory.save", { id: "README.md", base: "# Shop\n\nHello\n", text: "# Shop\n\nHello there\n" });
  expect(saved.error).toBeUndefined();
  expect(readFileSync(join(root, "README.md"), "utf8")).toBe("# Shop\r\n\r\nHello there\r\n");
  for (const id of ["notes.md", "../x.md", "docs/../notes.md"]) expect((await rpc("memory.save", { id, base: "mine\n", text: "x" })).error.message).toContain("No memory item");
  expect((await rpc("memory.load", { id: "docs/setup.md", load: "always" })).error.message).toContain("Only a decision or a plan");
});

it("never damages a file it cannot read as UTF-8, nor writes through a link out of the project", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-rpc-safe-"));
  const outside = mkdtempSync(join(tmpdir(), "nightdog-rpc-out-"));
  mkdirSync(join(root, "docs", "sub"), { recursive: true });
  const latin = Buffer.from("# Caf\xe9\n", "latin1");
  writeFileSync(join(root, "docs", "latin.md"), latin);
  writeFileSync(join(root, "docs", "mixed.md"), "a\r\nb\nc\nd\n");
  writeFileSync(join(root, "docs", "sub", "a.md"), "in\n");
  writeFileSync(join(outside, "a.md"), "in\n");
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method, params }), () => {}))!);
  await rpc("project.open", { path: root });
  const change = async (id: string) => {
    const base = (await rpc("memory.read", { id })).result;
    return rpc("memory.save", { id, base, text: `${base}more\n` });
  };
  expect((await rpc("memory.read", { id: "docs/latin.md" })).error.message).toContain("not saved as UTF-8");
  expect((await rpc("memory.save", { id: "docs/latin.md", base: "# Caf\uFFFD\n", text: "x" })).error.message).toContain("not saved as UTF-8");
  expect(readFileSync(join(root, "docs", "latin.md")).equals(latin)).toBe(true);
  await change("docs/mixed.md"); // one Windows line in it does not make them all so
  expect(readFileSync(join(root, "docs", "mixed.md"), "utf8")).toContain("b\nc\nd\nmore\n");
  if (process.platform === "win32") return; // links need rights there
  // The folder becomes a link after Git listed it.
  rmSync(join(root, "docs", "sub"), { recursive: true });
  symlinkSync(outside, join(root, "docs", "sub"));
  expect((await change("docs/sub/a.md")).error.message).toContain("No memory item");
  mkdirSync(join(root, ".nightdog"));
  symlinkSync(outside, join(root, ".nightdog", "memory"));
  expect((await change(".nightdog/memory/a.md")).error.message).toContain("outside the project");
  expect(readFileSync(join(outside, "a.md"), "utf8")).toBe("in\n");
});

it("tests an API key before the UI stores it", async () => {
  const out = JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "keys.test", params: { service: "nope", key: "k" } })))!);
  expect(out.error.message).toBe("Unknown service");
});

it("reads a page's focus keyword, also before the page is crawled", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-rpc-kw-"));
  mkdirSync(join(root, ".nightdog"));
  writeFileSync(join(root, ".nightdog", "config.json"), JSON.stringify({ findability: { sites: ["https://example.com"] } }));
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 10, method, params }), () => {}))!);
  await rpc("project.open", { path: root });
  expect((await rpc("findability.keywordOf", { path: "/blog/a" })).result).toEqual({ site: "https://example.com", keyword: "" });
  await rpc("findability.keyword", { path: "/blog/a", keyword: " facturen  sturen " });
  expect((await rpc("findability.keywordOf", { path: "/blog/a" })).result).toEqual({ site: "https://example.com", keyword: "facturen sturen" });
  expect((await rpc("findability.keywordOf", { path: "/blog/b" })).result.keyword).toBe("");
});

it("opening a project writes nothing into it", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-rpc-profile-"));
  await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "project.open", params: { path: root } }), () => {});
  expect(existsSync(join(root, ".nightdog"))).toBe(false);
  closeIndex();
});

it("waits for the index before it says which recipes the project has", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-llms-"));
  mkdirSync(join(dir, "app", "llms.txt"), { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"name":"llms","dependencies":{"next":"16.0.0"}}');
  writeFileSync(join(dir, "app", "llms.txt", "route.ts"), 'export const GET = () => new Response("# Site");');
  const rpc = async (method: string, params: object = {}) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })))!).result;
  await rpc("project.open", { path: dir });
  const { recipes } = await rpc("packages.get"); // right after opening: the index is still reading
  expect(recipes.find((r: any) => r.id === "llms-txt")).toMatchObject({ installed: true, found: "/llms.txt", changes: [] });
});

it("answers a clone that cannot work, and stops one that runs (plan 0086)", async () => {
  const rpc = async (method: string, params: object = {}) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 9, method, params })))!).result;
  const dir = await rpc("projects.dir");
  expect(dir.path).toBe(join(dir.home, "Nightdog"));
  const parent = mkdtempSync(join(tmpdir(), "nightdog-rpc-clone-"));
  expect(await rpc("project.clone", { id: "1", url: "nonsense", parent })).toMatchObject({ state: "failed" });
  const server = createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1"); // answers nothing; on Windows a stopped git breaks the connection off
  await new Promise((r) => server.once("listening", r));
  const running = rpc("project.clone", { id: "2", url: `http://127.0.0.1:${(server.address() as { port: number }).port}/noor-dev/website.git`, parent });
  await new Promise((r) => setTimeout(r, 300));
  await rpc("project.cancelClone", { id: "2" });
  expect(await running).toEqual({ state: "cancelled" });
  expect(existsSync(join(parent, "website"))).toBe(false);
  expect(await rpc("github.cancel")).toBe(true); // also when nothing runs
  server.close();
  rmSync(parent, { recursive: true, force: true });
});

it("switches the folder to another branch and tells every screen (plan 0089)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-rpc-switch-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "package.json"), "{}");
  git("add", ".");
  git("commit", "-qm", "one");
  git("branch", "other");
  writeFileSync(join(dir, "notes.txt"), "mine");
  const sent: string[] = [];
  const rpc = async (method: string, params: object) => JSON.parse((await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), (m) => sent.push(m)))!);
  await rpc("project.open", { path: dir });
  expect((await rpc("git.switchCheck", { branch: "other" })).result).toEqual({ changed: ["notes.txt"] });
  expect((await rpc("git.switchCheck", { branch: "main" })).result.blocked).toContain("already on main");
  expect((await rpc("git.switch", { branch: "nope" })).error.message).toContain("There is no branch nope");
  expect(sent).not.toContain("git.moved");
  expect((await rpc("git.switch", { branch: "other" })).result).toEqual({});
  expect(git("branch", "--show-current")).toBe("other");
  expect(sent).toEqual(expect.arrayContaining(["git.moved", "security.changed"]));
});
