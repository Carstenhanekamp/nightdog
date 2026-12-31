import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import { createContentFile, formatContentFile, formatContentFiles, readContentFile, readContentFiles, saveContentFile } from "./contentFiles.ts";
import { createMcpServer } from "./index.ts";

// The tests never read the keychain of this computer: macOS would ask the user, and the test would wait for that.
vi.mock("@nightdog/adapters", async (original) => ({ ...(await original<typeof import("@nightdog/adapters")>()), readKeychain: async () => undefined }));
const cache = (process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-files-")));
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString();
const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `nightdog-files-${name}-`)));
const put = (root: string, path: string, text: string) => {
  mkdirSync(dirname(join(root, ...path.split("/"))), { recursive: true });
  writeFileSync(join(root, ...path.split("/")), text);
};
const post = (title: string, date: string, more = "") => `---\ntitle: ${title}\ndescription: "About ${title}"\ndate: ${date}\nauthor: Robin Example\ndraft: false\n${more}---\n\nHello from ${title}.\n`;
const FIRST = "content/blog/first.mdx";
const FILES = { [FIRST]: post("First", "2026-01-01"), "content/blog/second.mdx": post("Second", "2026-02-01", "cover: x.png\n"), "content/docs/setup/index.md": "# Set up\n\nText\n", "content/about.md": "About\n", "content/blog/photo.png": "x" };

// A project with a bare repository as GitHub. sub: the project is a folder inside its repository.
function project(files: Record<string, string> = FILES, sub = "") {
  const origin = temp("origin");
  git(origin, "init", "-q", "--bare", "-b", "main");
  const top = temp("root");
  git(top, "init", "-q", "-b", "main");
  git(top, "config", "core.autocrlf", "false");
  const root = join(top, sub);
  mkdirSync(root, { recursive: true });
  put(root, "package.json", "{}");
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  git(top, "add", ".");
  git(top, "commit", "-q", "-m", "start");
  git(top, "remote", "add", "origin", origin);
  git(top, "push", "-q", "origin", "main");
  return { root, origin };
}
// GitHub as far as this uses it: the open pull requests of the bare repository.
function github(origin: string, o: { create?: () => void } = {}) {
  const calls: string[][] = [];
  const pulls: { number: number; url: string; headRefName: string; isCrossRepository: boolean }[] = [];
  const gh = async (args: string[]) => {
    calls.push(args);
    if (args[1] === "create") {
      o.create?.();
      const number = pulls.length + 7;
      pulls.push({ number, url: `https://github.com/x/y/pull/${number}`, headRefName: args[args.indexOf("--head") + 1], isCrossRepository: false });
      return `${pulls.at(-1)!.url}\n`;
    }
    if (args.includes("--head")) return "";
    return JSON.stringify(pulls.map((p) => ({ ...p, headRefOid: git(origin, "rev-parse", p.isCrossRepository ? "main" : p.headRefName).trim() })));
  };
  return { gh, calls, pulls };
}
const branches = (origin: string) => git(origin, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");
const stateOf = (root: string) => [git(root, "status", "--porcelain"), git(root, "branch", "--show-current"), git(root, "for-each-ref", "refs/heads"), git(root, "ls-files", "-s"), git(root, "worktree", "list")];

it("lists each folder under content/ with its files, newest first", async () => {
  const { root, origin } = project();
  const { gh } = github(origin);
  put(root, "content/blog/local.mdx", post("Only here", "2026-05-01")); // not on the base branch
  const list = await readContentFiles(root, gh);
  expect(list).toMatchObject({ from: "base", branch: "main" });
  expect(list.collections.map((c) => [c.path, c.label, c.total, c.files.map((f) => f.title)])).toEqual([
    ["content", "Content", 1, ["about"]],
    ["content/blog", "Blog", 2, ["Second", "First"]],
    ["content/docs", "Docs", 1, ["Set up"]],
  ]);
  expect(list.collections[1].files[1]).toEqual({ path: FIRST, title: "First", date: "2026-01-01", updatedAt: expect.stringMatching(/^20\d\d-.*Z$/) });
});

it("asks GitHub nothing for a project without content", async () => {
  const { root, origin } = project({ "docs/a.md": "# A\n" });
  const { gh, calls } = github(origin);
  expect(await readContentFiles(root, gh)).toEqual({ from: "folder", collections: [] });
  expect(calls).toEqual([]);
});

it("saves only what changed as a draft pull request, and leaves the user's folder alone", async () => {
  const { root, origin } = project();
  const { gh, calls } = github(origin);
  git(root, "switch", "-q", "-c", "own-work");
  put(root, "content/blog/first.mdx", "half written");
  put(root, "new.txt", "staged");
  git(root, "add", "new.txt");
  const before = stateOf(root);

  const file = await readContentFile(root, FIRST, gh);
  expect(file).toMatchObject({ from: "base", branch: "main", title: "First", body: "Hello from First.", kept: [] });
  const saved = await saveContentFile(root, { path: FIRST, base: file.base, values: { title: "First again" } }, gh);

  expect(saved).toMatchObject({ from: "pull", title: "First again", pull: { number: 7, url: "https://github.com/x/y/pull/7" } });
  expect(saved.branch).toMatch(/^nightdog\/content-first-[0-9a-f]{10}-[0-9a-f]{6}$/);
  expect(git(origin, "show", `${saved.branch}:${FIRST}`)).toBe(FILES[FIRST].replace("title: First\n", "title: First again\n"));
  expect(git(origin, "diff", "--name-only", "main", saved.branch!).trim()).toBe(FIRST);
  expect(calls.find((c) => c[1] === "create")).toEqual(expect.arrayContaining(["--draft", "--base", "main"]));
  expect(stateOf(root)).toEqual(before);
  expect(readFileSync(join(root, "content", "blog", "first.mdx"), "utf8")).toBe("half written");
  expect(readdirSync(join(cache, "worktrees"))).toEqual([]);
});

it("adds the next save of a file to the same pull request, and gives another file its own", async () => {
  const { root, origin } = project();
  const { gh, pulls } = github(origin);
  const first = await saveContentFile(root, { path: FIRST, base: (await readContentFile(root, FIRST, gh)).base, body: "One." }, gh);
  const again = await readContentFile(root, FIRST, gh);
  expect(again).toMatchObject({ from: "pull", body: "One.", base: first.base });
  const second = await saveContentFile(root, { path: FIRST, base: again.base, body: "Two." }, gh);
  expect(second.branch).toBe(first.branch);
  expect(pulls).toHaveLength(1);
  expect(git(origin, "rev-list", "--count", `main..${second.branch}`).trim()).toBe("2");
  expect((await readContentFiles(root, gh)).collections[1].files.find((f) => f.path === FIRST)?.pull).toEqual({ number: 7, url: "https://github.com/x/y/pull/7" });

  const other = "content/blog/second.mdx";
  await saveContentFile(root, { path: other, base: (await readContentFile(root, other, gh)).base, body: "Three." }, gh);
  expect(pulls).toHaveLength(2);
  // Nothing changed: no commit and no pull request.
  const about = await readContentFile(root, "content/about.md", gh);
  expect(await saveContentFile(root, { path: about.path, base: about.base, body: about.body }, gh)).toEqual(about);
  expect(pulls).toHaveLength(2);
});

it("starts from the base again when the pull request was merged, also with a branch that stayed", async () => {
  const { root, origin } = project();
  const { gh, pulls } = github(origin);
  const one = await saveContentFile(root, { path: FIRST, base: (await readContentFile(root, FIRST, gh)).base, body: "One." }, gh);
  // A squash merge: the same file on main, another commit.
  const work = temp("merge");
  git(work, "clone", "-q", origin, ".");
  put(work, FIRST, one.text);
  git(work, "commit", "-q", "-a", "-m", "squash");
  git(work, "push", "-q", "origin", "main");
  pulls.length = 0;
  const two = await saveContentFile(root, { path: FIRST, base: one.base, body: "Two." }, gh);
  expect(two.branch).not.toBe(one.branch);
  expect(git(origin, "rev-list", "--count", `main..${two.branch}`).trim()).toBe("1");
});

it("refuses a save when the file changed on the base in the meantime", async () => {
  const { root, origin } = project();
  const { gh, calls } = github(origin);
  const file = await readContentFile(root, FIRST, gh);
  const work = temp("other");
  git(work, "clone", "-q", origin, ".");
  put(work, FIRST, post("Changed elsewhere", "2026-01-01"));
  git(work, "commit", "-q", "-a", "-m", "other");
  git(work, "push", "-q", "origin", "main");
  await expect(saveContentFile(root, { path: FIRST, base: file.base, body: "Mine" }, gh)).rejects.toThrow(/changed on main since you opened it/);
  await expect(saveContentFile(root, { path: FIRST, base: "", body: "Mine" }, gh)).rejects.toThrow(/since you opened it/);
  expect(calls.some((c) => c[1] === "create")).toBe(false);
  expect(branches(origin)).toEqual(["main"]);
});

it("leaves nothing behind when GitHub refuses", async () => {
  const { root, origin } = project();
  const before = stateOf(root);
  const { gh } = github(origin, { create: () => { throw Object.assign(new Error("Command failed"), { stderr: "error: https://user:secret@github.com says no\n" }); } });
  const { base } = await readContentFile(root, FIRST, gh);
  const failed = await saveContentFile(root, { path: FIRST, base, body: "Mine" }, gh).catch((e: Error) => e.message);
  expect(failed).toBe("GitHub did not make the pull request: https://github.com says no. Nothing was saved.");
  expect(branches(origin)).toEqual(["main"]);
  writeFileSync(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho 'not today' >&2\nexit 1\n", { mode: 0o755 });
  await expect(saveContentFile(root, { path: FIRST, base, body: "Mine" }, gh)).rejects.toThrow(/did not accept the change/);
  expect(stateOf(root)).toEqual(before);
});

it("never reads or pushes to a branch from a fork with a name like Nightdog's", async () => {
  const { root, origin } = project();
  const { gh, pulls } = github(origin);
  const own = await saveContentFile(root, { path: FIRST, base: (await readContentFile(root, FIRST, gh)).base, body: "One." }, gh);
  pulls[0].isCrossRepository = true;
  expect(await readContentFile(root, FIRST, gh)).toMatchObject({ from: "base", body: "Hello from First." });
  pulls[0].isCrossRepository = false;
  expect((await readContentFile(root, FIRST, gh)).branch).toBe(own.branch);
});

it("refuses every path that is not a content file, also through a link", async () => {
  const { root, origin } = project({ ...FILES, "secret.md": "secret", "private/x.md": "secret" });
  symlinkSync(join(root, "secret.md"), join(root, "content", "blog", "link.md"));
  symlinkSync(join(root, "private"), join(root, "content", "linked"), "dir");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "links");
  git(root, "push", "-q", "origin", "main");
  put(root, "content/.Git/config.md", "x"); // not in the commit: Git on Linux refuses this name
  const { gh } = github(origin);
  const paths = ["secret.md", "content/../secret.md", "content/blog/../../secret.md", join(root, FIRST), "/etc/hosts.md", "content/.Git/config.md", "content/blog/link.md", "content/linked/x.md", "content/blog/photo.png", "content\\blog\\first.mdx", "Content/Blog/First.mdx", "--help.md", "content/blog/none.md", ""];
  for (const path of paths) {
    await expect(readContentFile(root, path, gh), path).rejects.toThrow(/No content file/);
    await expect(saveContentFile(root, { path, base: "x", text: "x" }, gh), path).rejects.toThrow();
    // Without GitHub the working folder is read: the same answer there.
    await expect(readContentFile(root, path, async () => Promise.reject(new Error("offline"))).then((f) => f.path.toLowerCase() === FIRST), path).rejects.toThrow();
  }
  const all = (await readContentFiles(root, gh)).collections.flatMap((c) => c.files.map((f) => f.path));
  const here = (await readContentFiles(root, async () => Promise.reject(new Error("offline")))).collections.flatMap((c) => c.files.map((f) => f.path));
  for (const list of [all, here]) expect(list.sort()).toEqual([FIRST, "content/blog/second.mdx", "content/docs/setup/index.md", "content/about.md"].sort());
  await expect(createContentFile(root, { folder: "content/linked", title: "x" }, gh)).rejects.toThrow(/No content folder/);
});

it("reads the working folder and refuses a save without a remote, without Git and without an answer from GitHub", async () => {
  const { root, origin } = project();
  const { gh } = github(origin);
  const offline = async () => Promise.reject(new Error("connect ETIMEDOUT"));
  const alone = temp("alone");
  put(alone, FIRST, FILES[FIRST]);
  const local = project();
  git(local.root, "remote", "remove", "origin");
  for (const [dir, run, why] of [[root, offline, /did not answer/], [local.root, gh, /not on GitHub/], [alone, gh, /not a Git repository/]] as const) {
    const file = await readContentFile(dir, FIRST, run);
    expect(file).toMatchObject({ from: "folder", title: "First", locked: expect.stringMatching(why) });
    expect((await readContentFiles(dir, run)).locked).toMatch(why);
    await expect(saveContentFile(dir, { path: FIRST, base: file.base, body: "x" }, run)).rejects.toThrow(why);
  }
});

it("works in a project that is a folder of its repository", async () => {
  const { root, origin } = project(FILES, "apps/site");
  const { gh } = github(origin);
  const saved = await saveContentFile(root, { path: FIRST, base: (await readContentFile(root, FIRST, gh)).base, body: "Sub." }, gh);
  expect(git(origin, "diff", "--name-only", "main", saved.branch!).trim()).toBe(`apps/site/${FIRST}`);
  const row = (await readContentFiles(root, gh)).collections[1].files.find((f) => f.path === FIRST)!;
  expect([row.pull?.number, !!row.updatedAt]).toEqual([7, true]);
});

it("keeps CRLF and the missing last newline in the commit, and saves a plain file as a whole", async () => {
  const text = post("Win", "2026-01-01").replace(/\n/g, "\r\n").trimEnd();
  const broken = "content/blog/broken.mdx";
  const { root, origin } = project({ [FIRST]: text, [broken]: "<Callout>\r\n\r\nText\r\n", ".gitattributes": "" });
  const { gh } = github(origin);
  const saved = await saveContentFile(root, { path: FIRST, base: (await readContentFile(root, FIRST, gh)).base, values: { draft: true } }, gh);
  expect(git(origin, "show", `${saved.branch}:${FIRST}`)).toBe(text.replace("draft: false", "draft: true"));
  const plain = await readContentFile(root, broken, gh);
  expect(plain).toMatchObject({ plain: true, fields: [], body: "", text: "<Callout>\r\n\r\nText\r\n" });
  await expect(saveContentFile(root, { path: broken, base: plain.base, body: "x" }, gh)).rejects.toThrow(/plain text/);
  const whole = await saveContentFile(root, { path: broken, base: plain.base, text: "<Callout>\n\nText\n</Callout>\n" }, gh);
  expect(whole.text).toBe("<Callout>\r\n\r\nText\r\n</Callout>\r\n");
});

it("makes a new file with the keys the others share", async () => {
  const { root, origin } = project();
  const { gh, pulls } = github(origin);
  const file = await createContentFile(root, { folder: "content/blog", title: "  Café: a \u202e story " }, gh);
  expect(file).toMatchObject({ path: "content/blog/cafe-a-story.mdx", from: "pull", body: "" });
  const today = new Date();
  const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
  expect(file.text).toBe(`---\ntitle: "Café: a story"\ndescription: ""\ndate: ${day}\nauthor: Robin Example\ndraft: true\n---\n`);
  // It is in the list, its name is taken, and a save goes to its own pull request.
  expect((await readContentFiles(root, gh)).collections[1].files[0]).toMatchObject({ path: file.path, pull: { number: 7 } });
  await saveContentFile(root, { path: file.path, base: file.base, body: "Start." }, gh);
  expect(pulls).toHaveLength(1);
  expect((await createContentFile(root, { folder: "content/blog", title: "Cafe a story" }, gh)).path).toBe("content/blog/cafe-a-story-2.mdx");
  expect((await createContentFile(root, { folder: "content", title: "Con" }, gh)).text).toBe("# Con\n");
  await expect(createContentFile(root, { folder: "content/blog", title: " " }, gh)).rejects.toThrow(/title/);
  await expect(createContentFile(root, { folder: "content/../x", title: "a" }, gh)).rejects.toThrow(/No content folder/);
});

it("lists the newest 500 of a large folder and says so", async () => {
  const many = Object.fromEntries(Array.from({ length: 503 }, (_, i) => [`content/notes/n${i}.md`, `# Note ${i}\n`]));
  const { root, origin } = project(many);
  const list = await readContentFiles(root, github(origin).gh);
  expect([list.collections[0].total, list.collections[0].files.length]).toEqual([503, 500]);
  const say = formatContentFiles(list, "content/notes", 2, "note 1").split("\n");
  expect(say[0]).toMatch(/^content\/notes: 503 files, 11\d with "note 1" in the title on main, newest first \(page 2 of 3\)/);
  expect(say[1]).toBe("Only the 500 files changed last are listed.");
  expect(say.at(-1)).toBe("Next: page 3.");
});

it("answers through nightdog_content without Payload, with clean and short text", async () => {
  const root = temp("mcp");
  put(root, "package.json", "{}");
  put(root, FIRST, `---\ntitle: "Hi \\u202e there"\n---\n\n<Box />\n\n\u202eText ${"x".repeat(5000)}\n`);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(root, async () => undefined).connect(b);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(a);
  const say = async (args: Record<string, unknown>) => ((await client.callTool({ name: "nightdog_content", arguments: args })).content as { text: string }[])[0].text;
  expect(await say({})).toBe("1 content folder with Markdown or MDX files in the working folder (This project is not a Git repository, so Nightdog cannot make a pull request.). Pass its path as collection for the files.\ncontent/blog  1");
  expect(await say({ collection: "content/blog" })).toMatch(/^content\/blog: 1 file .*\ncontent\/blog\/first\.mdx · Hi {3}there · \d{4}-\d\d-\d\d$/);
  const one = await say({ id: FIRST });
  expect(one).toContain("title: Hi   there\n1 piece of MDX or HTML shows as <!-- mdx n -->.\n\n<!-- mdx 1 -->\n\nText xxx");
  expect(one).not.toContain("\u202e");
  expect(one.length).toBeLessThan(4500);
  expect(await say({ id: "content/../package.json" })).toMatch(/^No content file/);
  await client.close();
  expect(existsSync(join(root, ".git"))).toBe(false);
  expect(formatContentFile(await readContentFile(root, FIRST))).toBe(one);
});
