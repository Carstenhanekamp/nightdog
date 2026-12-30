import { proofLine } from "@nightdog/adapters";
import type { Finding, LiveTargets } from "@nightdog/protocol";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { liveSetupOf, liveSites, readLiveState, runLiveCheck, writeProof } from "./liveCheck.ts";
import { readSecurity } from "./security.ts";

const CODE = "a".repeat(64);
const OTHER = "b".repeat(64);
const targets: LiveTargets = { routes: [], logins: [], pages: [], tables: [], collections: [] };
const finding = (rule: string, host = "shop.example"): Finding => ({ key: `live:${rule}:${host}:/`, source: "live", rule, title: rule, severity: "high", url: `https://${host}/` });
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nightdog-live-"));
  process.env.NIGHTDOG_CACHE_DIR = join(root, "cache");
  await mkdir(join(root, ".nightdog"));
  await writeFile(join(root, ".nightdog", "config.json"), JSON.stringify({ domains: ["shop.example"], environments: [{ kind: "production", target: "other", url: "https://www.shop.example/" }, { kind: "staging", target: "other", url: "https://staging.shop.example" }] }));
});
afterEach(async () => {
  delete process.env.NIGHTDOG_CACHE_DIR;
  await rm(root, { recursive: true, force: true });
});

test("only production and the domains can be checked, over https", async () => {
  expect(await liveSites(root)).toEqual(["https://www.shop.example", "https://shop.example"]);
  await writeFile(join(root, ".nightdog", "config.json"), JSON.stringify({ environments: [{ kind: "production", target: "vps", url: "http://203.0.113.7" }] }));
  expect(await liveSites(root)).toEqual([]);
});

test("another address, or no code, never reaches the network", async () => {
  const check = vi.fn();
  await expect(runLiveCheck(root, { site: "https://someone-else.example", code: CODE, targets }, check)).rejects.toThrow("not one of the project's own sites");
  await expect(runLiveCheck(root, { site: "https://shop.example/path", code: CODE, targets }, check)).rejects.toThrow("not one of");
  await expect(runLiveCheck(root, { site: "https://shop.example", code: undefined, targets }, check)).rejects.toThrow("proof file");
  expect(check).not.toHaveBeenCalled();
});

test("the proof file holds the hash, never the code, and keeps a colleague's line", async () => {
  expect((await readLiveState(root, CODE)).proven).toBe(false);
  expect(await writeProof(root, OTHER)).toMatchObject({ proven: true, proofFile: "public/.well-known/nightdog.txt" });
  expect((await readLiveState(root, CODE)).proven).toBe(false); // a clone has the hash of someone else
  await writeProof(root, CODE);
  await writeProof(root, CODE);
  const text = await readFile(join(root, "public", ".well-known", "nightdog.txt"), "utf8");
  expect(text).toBe(`${[OTHER, CODE].flatMap((c) => ["https://www.shop.example", "https://shop.example"].map((s) => proofLine(c, s))).join("\n")}\n`);
  expect(text).not.toContain(CODE);
  await writeFile(join(root, ".nightdog", "config.json"), JSON.stringify({ domains: ["shop.example", "new.example"] }));
  expect((await readLiveState(root, CODE)).proven).toBe(false); // a new address needs its own line
  await expect(writeProof(root, "short")).rejects.toThrow("Not a proof code");
});

test("what was not looked at stays, also of the other site; a failed check keeps everything and says why", async () => {
  const run = (site: string, r: object) => runLiveCheck(root, { site, code: CODE, targets }, (async () => ({ site, ...r })) as never);
  const live = (o: Awaited<ReturnType<typeof run>>) => o.runs.find((r) => r.source === "live")!;
  const looked = (...rules: string[]) => (f: Finding) => f.url === "https://shop.example/" && rules.includes(f.rule);
  await run("https://www.shop.example", { findings: [finding("no-csp", "www.shop.example"), finding("open-env", "old.example")], looked: () => false });
  const first = live(await run("https://shop.example", { findings: [finding("open-env"), finding("no-csp")], looked: looked() }));
  expect(first.resolved).toEqual([]);
  expect(first.findings.map((f) => f.url)).toEqual(["https://shop.example/", "https://shop.example/", "https://www.shop.example/"]); // old.example is not in the project
  const second = live(await run("https://shop.example", { findings: [], looked: looked("no-csp"), partial: "stopped early" }));
  expect(second.findings.map((f) => f.key)).toEqual(["live:open-env:shop.example:/", "live:no-csp:www.shop.example:/"]);
  expect(second.resolved.map((f) => f.key)).toEqual(["live:no-csp:shop.example:/"]);
  expect(second).toMatchObject({ partial: "stopped early 1 earlier problem could not be tried again, so it stays open.", site: "https://shop.example" });
  const failing = (async () => Promise.reject(new Error("no proof on the site"))) as never;
  await expect(runLiveCheck(root, { site: "https://shop.example", code: CODE, targets }, failing)).rejects.toThrow("no proof");
  expect((await readSecurity(root)).runs.find((r) => r.source === "live")).toMatchObject({ error: "no proof on the site", findings: second.findings });
});

test.skipIf(process.platform === "win32")("a link in the repo never leads the proof line out of the project", async () => {
  const outside = await mkdtemp(join(tmpdir(), "nightdog-out-"));
  await writeFile(join(outside, "notes.txt"), "mine");
  await mkdir(join(root, "public", ".well-known"), { recursive: true });
  await symlink(join(outside, "notes.txt"), join(root, "public", ".well-known", "nightdog.txt"));
  await expect(writeProof(root, CODE)).rejects.toThrow("not an ordinary file");
  await rm(join(root, "public"), { recursive: true });
  await symlink(outside, join(root, "public"));
  await expect(writeProof(root, CODE)).rejects.toThrow("outside the project");
  expect(await readFile(join(outside, "notes.txt"), "utf8")).toBe("mine");
  await rm(outside, { recursive: true });
});

test("an agent gets the steps, only after the user's own ones, and never the code", async () => {
  const config = join(root, ".nightdog", "config.json");
  const before = await readFile(config, "utf8");
  await writeFile(config, "{}");
  expect(await liveSetupOf(root)).toMatch(/add the address of the site.*and then to click Add proof file/);
  await writeFile(config, before);
  expect(await liveSetupOf(root)).toMatch(/^Not ready.*Ask me to click Add proof file/);
  await writeProof(root, CODE);
  const plain = await liveSetupOf(root);
  expect(plain).toContain("https://shop.example/.well-known/nightdog.txt");
  expect(plain).toContain("You cannot start the check");
  expect(plain).not.toMatch(/supabase/i);
  await writeFile(join(root, "package.json"), JSON.stringify({ dependencies: { "@supabase/ssr": "1.0.0" } }));
  expect((await readLiveState(root, CODE)).supabase).toBe(true);
  const both = await liveSetupOf(root);
  expect(both).toMatch(/wait for my yes[^]*bucket named nightdog[^]*--remote=<ref>[^]*Make no other bucket public/);
  expect(both).not.toContain(CODE);
});
