import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { formatJudged, judge, mainFolder } from "./judge.ts";
import { addTask, readTasks, recordCheck, reportTask } from "./tasks.ts";
import type { Pkg } from "./verifyTask.ts";

process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-judge-"));

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd }).toString().trim();
const commit = (cwd: string, file: string, text = "x") => (writeFileSync(join(cwd, file), text), git(cwd, "add", "."), git(cwd, "commit", "-q", "-m", file));

// A project on main with a lint script, and the agent's branch "fix" with one small commit.
function project() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nightdog-judge-root-")));
  git(root, "init", "-q", "-b", "main");
  commit(root, "package.json", JSON.stringify({ scripts: { lint: "eslint" } }));
  git(root, "switch", "-q", "-c", "fix");
  commit(root, "fix.txt");
  return root;
}
const ran: string[] = [];
const pkg: Pkg = async (_pm, args) => (ran.push(args.join(" ")), { code: 0, output: "" });
const noPull = { gh: () => Promise.reject(new Error("no pull requests found")), pkg };

it("checks a small branch and says what to do next", async () => {
  const root = project();
  const j = await judge(root, noPull);
  expect(j).toMatchObject({ branch: "fix", base: "main", open: [], checks: [{ name: "lint", ok: true }] });
  expect(j.stop).toBeUndefined();
  expect(ran).toContain("run lint");
  expect(formatJudged(j)).toMatch(/^Nightdog checked fix at \w{7}, compared with main: ready\.\n- lint passes\nOpen a draft pull request into main\.$/);
});

it("warns about documentation the branch made untrue, and stays ready", async () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nightdog-judge-root-")));
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { lint: "eslint" } }));
  writeFileSync(join(root, "AGENTS.md"), "Orders are in `orders.ts`, carts in `cart.ts`. [Older](gone.md)\n");
  writeFileSync(join(root, "cart.ts"), "");
  commit(root, "orders.ts");
  git(root, "switch", "-q", "-c", "fix");
  git(root, "rm", "-q", "orders.ts");
  git(root, "commit", "-q", "-m", "rename");
  const j = await judge(root, noPull);
  expect(j.open).toEqual([]);
  const said = formatJudged(j);
  expect(said).toMatch(/: ready\.\n- lint passes\n- documentation \(a warning\): "AGENTS\.md names orders\.ts, which was deleted", line 1\nCorrect the documentation on this branch too; it does not hold the work back\.\nOpen a draft pull request into main\.$/);
  expect(said).not.toContain("gone.md"); // was wrong before the branch: on Issues, not here

  // A task for that issue is not ready while it is still found.
  const key = "docs:link:AGENTS.md:gone.md";
  expect(await judge(root, { ...noPull, issues: [key] })).toMatchObject({ open: ["the problem is still found"], problems: [{ key, state: "open" }] });
  commit(root, "AGENTS.md", "Carts are in `cart.ts`.\n");
  expect(await judge(root, { ...noPull, issues: [key] })).toMatchObject({ open: [], docs: [], problems: [{ key, state: "gone" }] });

  const many = Array.from({ length: 7 }, (_, i) => ({ ...j.docs![0], key: `docs:removed:AGENTS.md:${i}` }));
  expect(formatJudged({ ...j, docs: many }).split("\n").filter((l) => l.startsWith("- doc") || l.startsWith("- and"))).toHaveLength(6);
  expect(formatJudged({ ...j, docs: null })).toContain("- the documentation could not be checked");
});

it("stops before checking what cannot be judged", async () => {
  const root = project();
  writeFileSync(join(root, "loose.txt"), "x");
  expect((await judge(root, noPull)).stop).toMatch(/^not committed: loose\.txt/);

  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "loose");
  git(root, "switch", "-q", "main");
  expect((await judge(root, noPull)).stop).toMatch(/^this is main itself/);

  // The pull request on GitHub has another commit than the folder.
  git(root, "switch", "-q", "fix");
  const pull = JSON.stringify({ url: "https://github.com/x/y/pull/4", state: "OPEN", baseRefName: "main", headRefOid: "0".repeat(40) });
  expect(await judge(root, { pkg, gh: async () => pull })).toMatchObject({ pr: "https://github.com/x/y/pull/4", stop: expect.stringMatching(/^the pull request on GitHub has another commit/) });
});

it("stops on a branch that copied its base instead of starting from it", async () => {
  // main moved on; the agent's branch started from an old point and copied main's files in one commit (plan 0070).
  const root = project();
  git(root, "switch", "-q", "main");
  commit(root, "new.txt");
  git(root, "switch", "-q", "-c", "copy", "HEAD~1");
  commit(root, "old.txt");
  git(root, "rm", "-q", "old.txt");
  git(root, "checkout", "main", "--", ".");
  git(root, "commit", "-q", "-m", "bring tree level");
  commit(root, "real.txt");
  const j = await judge(root, noPull);
  expect(j.stop).toMatch(/^commit \w+ has exactly the files of a commit on main: it copies main/);
  expect(formatJudged(j)).toMatch(/^Nightdog stopped copy at \w{7}, compared with main: commit/);

  // An empty commit has its parent's files, and is no copy.
  git(root, "switch", "-q", "-c", "empty", "main");
  git(root, "commit", "-q", "--allow-empty", "-m", "nothing");
  commit(root, "more.txt");
  expect((await judge(root, noPull)).stop).toBeUndefined();
});

it("knows the project from a worktree, and shows the result on the task", async () => {
  const root = project();
  const tree = join(realpathSync.native(mkdtempSync(join(tmpdir(), "nightdog-judge-wt-"))), "w");
  git(root, "worktree", "add", "-q", "-b", "agent", tree, "main");
  commit(tree, "agent.txt");
  expect(await mainFolder(tree)).toBe(root);

  const { id } = await addTask(root, "Fix it", "Fix it.");
  await reportTask(await mainFolder(tree), id, { start: true }, "agent"); // what nightdog_task does from the worktree
  const j = await judge(tree, noPull);
  expect((await recordCheck(root, id, j)).commit).toBe(j.commit);
  expect(await recordCheck(root, id, { ...j, stop: "not committed: a.txt" })).toMatchObject({ state: "run", note: "not committed: a.txt" });
  expect((await readTasks(root))[0].commit).toBeUndefined(); // only a checked commit can be merged
});

it("leaves Nightdog's own tasks alone, keeps a running task running, and never guesses the base", async () => {
  const root = project();
  const j = await judge(root, noPull);
  const own = await addTask(root, "Own", "Own.");
  await expect(recordCheck(root, own.id, j)).rejects.toThrow(/checked by Nightdog itself/); // still waiting

  const { id } = await addTask(root, "Agent", "Agent.");
  await reportTask(root, id, { start: true, steps: ["fix"] }, "agent");
  const open = { ...j, open: ["lint fails"] };
  expect(await recordCheck(root, id, open)).toMatchObject({ state: "run", note: "lint fails" });
  expect((await readTasks(root)).find((t) => t.id === id)?.commit).toBeUndefined();
  expect((await reportTask(root, id, { done: true, pr: "#4" }, "agent")).task.state).toBe("draft"); // done while the check says no

  const offline = Object.assign(new Error("gh: could not connect"), { stderr: "error connecting to api.github.com" });
  expect((await judge(root, { pkg, gh: () => Promise.reject(offline) })).stop).toMatch(/^GitHub did not answer/);
});

// The checks themselves (plan 0048, now behind nightdog_check): a project with lint, typecheck and build, and a branch with fix.txt.
function full(at = "") {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nightdog-judge-full-")));
  git(root, "init", "-q", "-b", "main");
  mkdirSync(join(root, at), { recursive: true });
  commit(root, join(at, "package.json"), JSON.stringify({ scripts: { lint: "eslint", typecheck: "tsc", build: "next build", "test:e2e": "playwright test" } }));
  git(root, "switch", "-q", "-c", "fix");
  commit(root, join(at, "fix.txt"));
  return join(root, at);
}
const fails = (now: string[], before: string[] = []): Pkg => async (_pm, args, cwd) => {
  const name = args.includes("run") ? args.at(-1)! : "install";
  return { code: (existsSync(join(cwd, "fix.txt")) ? now : before).includes(name) ? 1 : 0, output: "Error: x\n  at src/a.ts:12" };
};

it("names a check that failed before this branch too, and does not count it against it", async () => {
  const j = await judge(full(), { ...noPull, pkg: fails(["build"], ["build"]) });
  expect(j.open).toEqual([]);
  expect(j.checks).toEqual(expect.arrayContaining([expect.objectContaining({ name: "build", ok: false, before: true })]));
  expect(j.checks.map((c) => c.name)).not.toContain("test:e2e"); // no end-to-end tests: they need browsers
});

it("is not ready when nothing can be proven", async () => {
  expect((await judge(full(), { ...noPull, pkg: fails(["install"]) })).open[0]).toMatch(/^installing did not work/);
  expect((await judge(full(), { ...noPull, pkg: fails(["typecheck"]) })).open).toEqual(["typecheck fails (src/a.ts:12)"]); // with the place from the output
  const bare = project();
  commit(bare, "package.json", "{}");
  expect((await judge(bare, noPull)).open[0]).toMatch(/^no lint/);
});

it("runs the scripts of a project inside a monorepo, and installs where the lockfile is", async () => {
  const web = full(join("apps", "web"));
  const top = dirname(dirname(web));
  git(top, "switch", "-q", "main");
  commit(top, "pnpm-lock.yaml", "");
  git(top, "switch", "-q", "fix");
  git(top, "merge", "-q", "--no-edit", "main");
  const calls: string[] = [];
  await judge(web, { ...noPull, pkg: async (pm, args, cwd) => (calls.push(`${pm} ${args.at(-1)} in ${basename(cwd)}`), { code: 0, output: "" }) });
  expect(calls[0]).toMatch(/^pnpm --frozen-lockfile in \w+$/);
  expect(calls[1]).toBe("pnpm lint in web");
});

it("compares with the old commit without the build output of the new one", async () => {
  // build leaves a file Git does not track; typecheck fails on it, whatever the commit
  const pkg: Pkg = async (_pm, args, cwd) => {
    if (args.at(-1) === "build") writeFileSync(join(cwd, "types.gen"), "x");
    const wrong = existsSync(join(cwd, "fix.txt")) || existsSync(join(cwd, "types.gen"));
    return { code: args.at(-1) === "typecheck" && wrong ? 1 : 0, output: "" };
  };
  expect((await judge(full(), { ...noPull, pkg })).open).toEqual(["typecheck fails"]);
});
