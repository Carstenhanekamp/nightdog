import { checkDocs, docsIssue, isDoc, type DocsFinding, type DocsInput } from "@rigora/checks";
import { readDocs, writeJson } from "@rigora/core";
import { cacheDir } from "@rigora/index";
import type { Issue } from "@rigora/protocol";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { git } from "./verifyTask.ts";

// The documentation check (plan 0074): what the rules in @rigora/checks need, from Git or from the folder. Only reads; no network.

// partly: why some deleted files are not known. error: the check did not run.
export type DocsReport = { issues: Issue[]; docs: number; at: number; partly?: string; error?: string };

const out = (cwd: string, args: string[]) => git(cwd, args).then((r) => r.stdout, () => undefined);
const names = (z: string | undefined) => (z ?? "").split("\0").map((f) => f.trim() && f).filter(Boolean);
const isLink = (path: string) => lstat(path).then((s) => s.isSymbolicLink(), () => false);

// top: the folder Git's paths start from; without Git the project folder itself.
type Source = Omit<DocsInput, "removed"> & { top: string; git: boolean };

// Git's own list, not the disk: macOS and Windows ignore capitals and Linux does not, and this gives one answer everywhere.
async function fromFolder(root: string): Promise<Source> {
  const top = (await out(root, ["rev-parse", "--show-toplevel"]))?.replace(/\r?\n$/, "");
  if (!top) return fromDisk(root);
  const prefix = ((await out(root, ["rev-parse", "--show-prefix"])) ?? "").replace(/\r?\n$/, "");
  const [tracked, other, deleted] = await Promise.all([["-s"], ["--others", "--exclude-standard"], ["--deleted"]].map((a) => git(top, ["ls-files", "-z", ...a]).then((r) => names(r.stdout))));
  const gone = new Set(deleted);
  const entries = tracked.map((e) => ({ mode: e.slice(0, 6), file: e.slice(e.indexOf("\t") + 1) })).filter((e) => !gone.has(e.file));
  const loose = other.map((f) => f.replace(/\/$/, "")); // a nested repository ends with "/"
  const looseLinks = await Promise.all(loose.map(async (f) => /\.mdx?$|(^|\/)package\.json$/i.test(f) && (await isLink(join(top, ...f.split("/"))))));
  return {
    top,
    git: true,
    prefix,
    files: [...new Set([...entries.map((e) => e.file), ...loose])],
    links: [...entries.filter((e) => e.mode === "120000").map((e) => e.file), ...loose.filter((_, i) => looseLinks[i])],
    read: (f) => readFile(join(top, ...f.split("/")), "utf8"),
  };
}

async function fromDisk(root: string): Promise<Source> {
  const files: string[] = [];
  const links: string[] = [];
  const walk = async (dir: string, at: string) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = at + e.name;
      if (e.isDirectory() && !["node_modules", ".git", "dist", "build", "target", ".next"].includes(e.name)) await walk(join(dir, e.name), `${path}/`);
      else files.push(path); // a folder that is skipped counts as one thing that is there
      if (e.isSymbolicLink()) links.push(path);
    }
  };
  await walk(root, "");
  return { top: root, git: false, prefix: "", files, links, read: (f) => readFile(join(root, ...f.split("/")), "utf8") };
}

// The project at a commit, without a copy of it.
async function fromCommit(root: string, commit: string): Promise<Source> {
  const top = ((await git(root, ["rev-parse", "--show-toplevel"])).stdout).replace(/\r?\n$/, "");
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).stdout.replace(/\r?\n$/, "");
  const entries = names((await git(top, ["ls-tree", "-r", "-z", "--full-tree", commit])).stdout).map((e) => ({ mode: e.slice(0, 6), file: e.slice(e.indexOf("\t") + 1) }));
  return { top, git: true, prefix, files: entries.map((e) => e.file), links: entries.filter((e) => e.mode === "120000").map((e) => e.file), read: async (f) => (await git(top, ["show", `${commit}:${f}`])).stdout };
}

// Every path Git saw deleted. Read once per commit: a long history takes seconds, and Issues asks often.
// The last few, so a check in a worktree does not throw away what the project itself just read.
type Deleted = { head: string; shallow: boolean; paths: string[]; partly?: string };
async function deletedIn(top: string): Promise<Pick<Deleted, "paths" | "partly">> {
  const head = (await out(top, ["rev-parse", "HEAD"]))?.trim();
  if (!head) return { paths: [] }; // no commit yet
  // One file per repository, shared by its worktrees.
  const home = (await out(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))?.trim() ?? top;
  const file = join(cacheDir(), `docs-deleted-${createHash("sha256").update(home).digest("hex").slice(0, 16)}.json`);
  const shallow = (await out(top, ["rev-parse", "--is-shallow-repository"]))?.trim() === "true";
  const kept = await readFile(file, "utf8").then((t) => JSON.parse(t) as Deleted[]).then((k) => (Array.isArray(k) ? k : [])).catch(() => []);
  const known = kept.find((k) => k.head === head && k.shallow === shallow);
  if (known) return known;
  const log = await new Promise<string | undefined>((done) => execFile("git", ["log", "-z", "--no-renames", "--diff-filter=D", "--name-only", "--format="], { cwd: top, timeout: 10_000, maxBuffer: 64 * 1024 * 1024 }, (e, stdout) => done(e ? undefined : stdout)));
  const partly = log === undefined ? "the history is too long to read" : shallow ? "this clone has only a part of the history" : undefined;
  const found: Deleted = { head, shallow, paths: [...new Set(names(log))], ...(partly && { partly: `older deleted files are not known: ${partly}` }) };
  await writeJson(file, [found, ...kept].slice(0, 4)).catch(() => {});
  return found;
}

// What .gitignore covers is not in Git on purpose (a build folder, .env.local), so it is no error.
async function withoutIgnored(source: Source, found: DocsFinding[]): Promise<DocsFinding[]> {
  const paths = [...new Set(found.flatMap((f) => (f.path && !f.path.includes("\0") ? [f.path] : [])))];
  if (!source.git || !paths.length) return found;
  const ignored = new Set<string>();
  // Over stdin, so names need no quoting and no limit. No match gives code 1, a path Git refuses 128: then each on its own.
  const ask = async (list: string[]): Promise<void> => {
    const r = await new Promise<string | undefined>((done) => {
      const child = execFile("git", ["check-ignore", "-z", "--stdin", "--no-index"], { cwd: source.top, maxBuffer: 16 * 1024 * 1024 }, (e, stdout) => done(!e || e.code === 1 ? stdout : undefined));
      child.stdin?.on("error", () => {}); // Git stopped before it read everything
      child.stdin?.end(list.flatMap((p) => [p, `${p}/`]).join("\0")); // with "/" too: "dist/" in .gitignore says nothing about a "dist" that is not on the disk
    });
    if (r === undefined && list.length > 1) for (const p of list) await ask([p]);
    for (const p of names(r)) ignored.add(p.replace(/\/$/, ""));
  };
  await ask(paths);
  return found.filter((f) => !f.path || !ignored.has(f.path));
}

const look = async (source: Source, removed: string[]) => withoutIgnored(source, await checkDocs({ ...source, removed }));

export async function readDocsReport(root: string): Promise<DocsReport> {
  const at = Date.now();
  try {
    const source = await fromFolder(resolve(root));
    const docs = docsOf(source).length;
    if (!docs) return { issues: [], docs, at };
    const { paths, partly } = source.git ? await deletedIn(source.top) : { paths: [], partly: undefined };
    return { issues: (await look(source, paths)).map((f) => docsIssue(f, source.prefix)), docs, at, ...(partly && { partly }) };
  } catch (error) {
    return { issues: [], docs: 0, at, error: (error as Error).message.split("\n")[0].slice(0, 200) };
  }
}

const docsOf = (s: Source) => s.files.filter((f) => f.startsWith(s.prefix) && isDoc(f.slice(s.prefix.length)) && !s.links?.includes(f)).map((f) => f.slice(s.prefix.length));

// The same files for the Documentation view of Memory (plan 0075), without AGENTS.md, which Memory has already.
export const readDocumentation = async (root: string) => readDocs(root, docsOf(await fromFolder(resolve(root))).filter((f) => f.toLowerCase() !== "agents.md"));

// What is wrong now and was not at `from` (plan 0074, part 2): the branch took something away that the docs still name, or wrote a
// wrong line itself. What it deleted comes from comparing the two commits, so a shallow clone does not matter.
export async function newDocsIssues(root: string, from: string, commit = "HEAD"): Promise<Issue[]> {
  const [now, before] = [await fromCommit(root, commit), await fromCommit(root, from)];
  const there = new Set(now.files);
  const found = (await look(now, before.files.filter((f) => !there.has(f)))).map((f) => docsIssue(f, now.prefix));
  if (!found.length) return [];
  const old = new Set((await look(before, [])).map((f) => docsIssue(f, before.prefix).key));
  return found.filter((i) => !old.has(i.key));
}
