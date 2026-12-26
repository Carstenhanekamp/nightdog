import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { detectProblems } from "./detect.ts";
import { newDocsIssues, readDocsReport, readDocumentation } from "./docs.ts";
import { isIssueKey } from "./taskPrompt.ts";

process.env.RIGORA_CACHE_DIR = mkdtempSync(join(tmpdir(), "rigora-docs-cache-"));
const fixture = join(import.meta.dirname, "..", "..", "..", "fixtures", "docs-check");

function repo(write?: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "rigora-docs-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  git("init", "-qb", "main"), git("config", "user.email", "a@example.com"), git("config", "user.name", "a"), git("config", "commit.gpgsign", "false");
  const put = (file: string, text: string) => (mkdirSync(join(root, file, ".."), { recursive: true }), writeFileSync(join(root, file), text));
  const commit = (m = "x") => (git("add", "-A"), git("commit", "-qm", m, "--allow-empty"), git("rev-parse", "HEAD"));
  write?.(root);
  return { root, git, put, commit };
}
const keys = async (root: string) => (await readDocsReport(root)).issues.map((i) => i.key.slice(5)).sort();

it("finds the example project's mistakes with its Git history", async () => {
  const { root, put, commit } = repo((r) => cpSync(fixture, r, { recursive: true }));
  put("lib/legacy.ts", ""), commit();
  rmSync(join(root, "lib/legacy.ts")), commit();
  const wrong = ["anchor:README.md:docs/setup.md#second-step", "command:README.md:pnpm seed", "layout:AGENTS.md:worker", "link:README.md:docs/install.md", "removed:AGENTS.md:lib/legacy.ts", "removed:docs/setup.md:lib/legacy.ts"];
  expect(await keys(root)).toEqual(wrong);
  expect(await readDocsReport(root)).toMatchObject({ docs: 5 }); // not the changelog
  expect(wrong.every((k) => isIssueKey(`docs:${k}`))).toBe(true);

  // Solved in the folder, before a commit: it leaves.
  put("worker/run.ts", ""), put("docs/install.md", "# Install\n");
  put("docs/setup.md", readFileSync(join(root, "docs/setup.md"), "utf8").replace("Copy `lib/legacy.ts:12` first.", ""));
  expect(await keys(root)).toEqual(["anchor:README.md:docs/setup.md#second-step", "command:README.md:pnpm seed", "removed:AGENTS.md:lib/legacy.ts"]);
  // Deleted in the folder counts at once for a link.
  rmSync(join(root, "docs/guides"), { recursive: true });
  expect(await keys(root)).toContain("link:README.md:docs/guides/");
});

it("works without Git, but knows no deleted files", async () => {
  const root = mkdtempSync(join(tmpdir(), "rigora-docs-"));
  cpSync(fixture, root, { recursive: true });
  expect((await keys(root)).filter((k) => !k.includes("dist-site"))).toEqual(["anchor:README.md:docs/setup.md#second-step", "command:README.md:pnpm seed", "layout:AGENTS.md:worker", "link:README.md:docs/install.md"]);
  expect(await readDocsReport(mkdtempSync(join(tmpdir(), "rigora-docs-")))).toMatchObject({ issues: [], docs: 0 });
});

it("says so when a clone has only a part of the history", async () => {
  const { root, put, commit, git } = repo();
  put("README.md", "See `src/old.ts`.\n"), put("src/old.ts", ""), put("src/new.ts", ""), commit();
  rmSync(join(root, "src/old.ts")), commit(), commit("later");
  expect(await keys(root)).toEqual(["removed:README.md:src/old.ts"]);
  const copy = join(mkdtempSync(join(tmpdir(), "rigora-docs-")), "copy");
  git("clone", "-q", "--depth", "1", `file://${root.replaceAll("\\", "/").replace(/^(?=[A-Za-z]:)/, "/")}`, copy);
  expect(await readDocsReport(copy)).toMatchObject({ issues: [], docs: 1, partly: expect.stringContaining("only a part of the history") });
});

it("reads names Git would quote, and keeps to the project's folder", async () => {
  const { root, put, commit } = repo();
  put("apps/shop/README.md", "[a](docs/caf%C3%A9.md) [b](docs/thé.md) [c](../../LICENSE)\n"), put("apps/shop/docs/café.md", "# x\n"), put("LICENSE", ""), put("README.md", "[no](no.md)\n"), commit();
  expect(await keys(join(root, "apps", "shop"))).toEqual(["link:README.md:docs/thé.md"]);
});

it.skipIf(process.platform === "win32")("never reads a file through a symbolic link", async () => {
  const outside = join(mkdtempSync(join(tmpdir(), "rigora-out-")), "secret.md");
  writeFileSync(outside, "# secret\n\n[a](nowhere.md)\n");
  const { root, put, commit } = repo();
  put("README.md", "# x\n"), put("docs/a.md", "# a\n");
  symlinkSync(outside, join(root, "docs", "b.md"));
  expect((await readDocumentation(root)).items.map((i) => i.id)).toEqual(["README.md", "docs/a.md"]); // before the commit
  commit();
  expect(await keys(root)).toEqual([]);
  expect((await readDocumentation(root)).items.map((i) => i.id)).toEqual(["README.md", "docs/a.md"]);
});

it("knows a solved documentation issue is gone, for rigora_check", async () => {
  const { root, put, commit } = repo();
  put("README.md", "[a](a.md) [b](b.md)\n");
  const before = commit();
  put("README.md", "[b](b.md)\n"), commit();
  const seen = await detectProblems(root, ["docs:link:README.md:a.md", "docs:link:README.md:b.md", "docs:link:README.md:c.md"], before);
  expect(seen.map((p) => p.state)).toEqual(["gone", "open", "later"]);
});

it("compares a branch with where it started", async () => {
  const { root, put, commit } = repo();
  put("README.md", "Uses `src/a.ts`. [was wrong](old.md)\n"), put("src/a.ts", ""), put("src/b.ts", "");
  const from = commit();
  expect(await newDocsIssues(root, from)).toEqual([]);
  rmSync(join(root, "src/a.ts")), put("docs/new.md", "[x](nowhere.md)\n"), commit();
  expect((await newDocsIssues(root, from)).map((i) => i.key)).toEqual(["docs:removed:README.md:src/a.ts", "docs:link:docs/new.md:nowhere.md"]);
  put("README.md", "Uses `src/b.ts`. [was wrong](old.md)\n"), rmSync(join(root, "docs"), { recursive: true }), commit();
  expect(await newDocsIssues(root, from)).toEqual([]);
});
