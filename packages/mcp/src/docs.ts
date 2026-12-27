import { checkDocs, docsIssue, isDoc, readTools, type DocsFinding, type DocsInput } from "@nightdog/checks";
import { isInside, readDocs, writeJson } from "@nightdog/core";
import { cacheDir } from "@nightdog/index";
import type { Issue } from "@nightdog/protocol";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

// The documentation check (plan 0074): what the rules in @nightdog/checks need, from Git or from the folder. Only reads; no network.

// partly: why some deleted files are not known. error: the check did not run.
export type DocsReport = { issues: Issue[]; docs: number; at: number; partly?: string; error?: string };

// A partial clone fetches what it misses by itself; this check asks no network, so Git may not.
const env = () => ({ ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" });
const git = (cwd: string, args: string[]) => promisify(execFile)("git", args, { cwd, maxBuffer: 64 * 1024 * 1024, env: env() });
const out = (cwd: string, args: string[]) => git(cwd, args).then((r) => r.stdout, () => undefined);
const names = (z: string | undefined) => (z ?? "").split("\0").map((f) => f.trim() && f).filter(Boolean);
const isLink = (path: string) => lstat(path).then((s) => s.isSymbolicLink(), () => false);

// A link that came after the commit is not in Git's list yet, so each file is looked at once more.
const readOwn = (top: string) => async (file: string) => {
  if (!(await isInside(top, file, true))) throw new Error("Not a file of this project");
  return readFile(join(top, ...file.split("/")), "utf8");
};

// top: the folder Git's paths start from; without Git the project folder itself.
type Source = Omit<DocsInput, "removed"> & { top: string; git: boolean };

// Git's own list, not the disk: macOS and Windows ignore capitals and Linux does not, and this gives one answer everywhere.
async function fromFolder(root: string): Promise<Source> {
  const top = (await out(root, ["rev-parse", "--show-toplevel"]))?.replace(/\r?\n$/, "");
  if (!top) return fromDisk(root);
  const called = await namesOf(root, top);
  const prefix = ((await out(root, ["rev-parse", "--show-prefix"])) ?? "").replace(/\r?\n$/, "");
  const [tracked, other, deleted] = await Promise.all([["-s"], ["--others", "--exclude-standard"], ["--deleted"]].map((a) => git(top, ["ls-files", "-z", ...a]).then((r) => names(r.stdout))));
  const gone = new Set(deleted);
  const entries = tracked.map((e) => ({ mode: e.slice(0, 6), file: e.slice(e.indexOf("\t") + 1) })).filter((e) => !gone.has(e.file));
  const loose = other.map((f) => f.replace(/\/$/, "")); // a nested repository ends with "/"
  // The whole project is in an ignored folder of another repository, so Git says nothing about it.
  if (prefix && ![...entries.map((e) => e.file), ...loose].some((f) => f.startsWith(prefix))) return fromDisk(root);
  const looseLinks = await Promise.all(loose.map(async (f) => /\.mdx?$|(^|\/)package\.json$/i.test(f) && (await isLink(join(top, ...f.split("/"))))));
  return {
    top,
    git: true,
    prefix,
    names: called,
    bins: await binsOf(root, top),
    files: [...new Set([...entries.map((e) => e.file), ...loose])],
    links: [...entries.filter((e) => e.mode === "120000").map((e) => e.file), ...loose.filter((_, i) => looseLinks[i])],
    read: readOwn(top),
  };
}

// A worktree has a folder name of its own, so the main folder's name counts too.
const namesOf = async (root: string, top: string) => {
  const common = (await out(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))?.trim();
  return [basename(resolve(root)), basename(top), ...(common ? [basename(dirname(common))] : [])];
};

// The commands of every installed package, also of those another one brought.
const binsOf = async (...dirs: string[]) => (await Promise.all([...new Set(dirs)].map((d) => readdir(join(d, "node_modules", ".bin")).catch(() => [] as string[])))).flat().map((b) => b.replace(/\.(cmd|ps1|exe|bunx)$/i, ""));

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
  return { top: root, git: false, prefix: "", names: [basename(root)], bins: await binsOf(root), files, links, read: readOwn(root) };
}

// The project at a commit, without a copy of it.
async function fromCommit(root: string, commit: string): Promise<Source> {
  const top = ((await git(root, ["rev-parse", "--show-toplevel"])).stdout).replace(/\r?\n$/, "");
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).stdout.replace(/\r?\n$/, "");
  const entries = names((await git(top, ["ls-tree", "-r", "-z", "--full-tree", commit])).stdout).map((e) => ({ mode: e.slice(0, 6), id: e.slice(e.indexOf(" ", 7) + 1, e.indexOf("\t")), file: e.slice(e.indexOf("\t") + 1) }));
  const ids = new Map(entries.filter((e) => /^100/.test(e.mode)).map((e) => [e.file, e.id]));
  // All it will ask for in one go: a process per file takes long with many pages.
  const first = [...ids.keys()].filter((f) => /(^|\/)package\.json$/.test(f) || (f.startsWith(prefix) && isDoc(f.slice(prefix.length))));
  const texts = await readBlobs(top, first.map((f) => ids.get(f)!));
  const read = async (f: string) => {
    const id = ids.get(f);
    const text = id && (texts.get(id) ?? (await readBlobs(top, [id])).get(id));
    if (text === undefined || !id) throw new Error("Not a file of this commit");
    return text;
  };
  return { top, git: true, prefix, names: await namesOf(root, top), bins: await binsOf(root, top), files: entries.map((e) => e.file), links: entries.filter((e) => e.mode === "120000").map((e) => e.file), read };
}

// By their id, so a file name never reaches Git here.
export async function readBlobs(top: string, ids: string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  if (!ids.length) return texts;
  const all = await new Promise<Buffer>((done, fail) => {
    const child = execFile("git", ["cat-file", "--batch"], { cwd: top, env: env(), encoding: "buffer", maxBuffer: 512 * 1024 * 1024 }, (e, stdout) => (e ? fail(e) : done(stdout)));
    child.stdin?.on("error", () => {});
    child.stdin?.end([...new Set(ids)].join("\n") + "\n");
  });
  for (let at = 0; at < all.length; ) {
    const end = all.indexOf(10, at);
    const [id, , size] = all.toString("latin1", at, end).split(" ");
    at = end + 1;
    if (size === undefined) continue; // "<id> missing": a partial clone without network
    texts.set(id, all.toString("utf8", at, at + Number(size)));
    at += Number(size) + 1;
  }
  return texts;
}

// Every path Git saw deleted. Read once per commit: a long history takes seconds, and Issues asks often.
// The last few, so a check in a worktree does not throw away what the project itself just read.
type Deleted = { head: string; paths: string[]; stopped?: number };
const RETRY = 3600_000; // a history that took too long is tried again after an hour
async function deletedIn(top: string): Promise<{ paths: string[]; partly?: string }> {
  const head = (await out(top, ["rev-parse", "HEAD"]))?.trim();
  if (!head) return { paths: [] }; // no commit yet
  const why = (reason: string) => `older deleted files are not known: ${reason}`;
  const answer = (d: Deleted) => ({ paths: d.paths, ...(d.stopped && { partly: why("the history could not be read in full") }) });
  // One file per repository, shared by its worktrees.
  const home = (await out(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]))?.trim() ?? top;
  const file = join(cacheDir(), `docs-deleted-${createHash("sha256").update(home).digest("hex").slice(0, 16)}.json`);
  // A part of a history is short, and grows without a new commit: always read.
  const shallow = (await out(top, ["rev-parse", "--is-shallow-repository"]))?.trim() === "true";
  const isOne = (d: unknown): d is Deleted => typeof d === "object" && d !== null && Array.isArray((d as Deleted).paths) && (d as Deleted).paths.every((p) => typeof p === "string");
  const kept = await readFile(file, "utf8").then((t) => JSON.parse(t) as unknown).then((k) => (Array.isArray(k) ? k.filter(isOne) : [])).catch(() => []);
  const known = kept.find((k) => k.head === head && !(k.stopped && Date.now() - k.stopped > RETRY));
  if (known && !shallow) return answer(known);
  // Newest first, so what came before it was stopped is the part that matters most.
  const log = await new Promise<{ text: string; stopped: boolean }>((done) => execFile("git", ["log", "-z", "--no-show-signature", "--no-renames", "--diff-filter=D", "--name-only", "--format="], { cwd: top, env: env(), timeout: 10_000, maxBuffer: 64 * 1024 * 1024 }, (e, stdout) => done({ text: e ? stdout.slice(0, stdout.lastIndexOf("\0") + 1) : stdout, stopped: !!e })));
  const found: Deleted = { head, paths: [...new Set(names(log.text))], ...(log.stopped && { stopped: Date.now() }) };
  if (shallow) return { paths: found.paths, partly: why("this clone has only a part of the history") };
  await writeJson(file, [found, ...kept.filter((k) => k.head !== head)].slice(0, 4)).catch(() => {});
  return answer(found);
}

// What .gitignore covers is not in Git on purpose (a build folder, .env.local), so it is no error.
async function withoutIgnored(source: Source, found: DocsFinding[]): Promise<DocsFinding[]> {
  const paths = [...new Set(found.flatMap((f) => (f.path && !f.path.includes("\0") ? [f.path] : [])))];
  if (!source.git || !paths.length) return found;
  const ignored = new Set<string>();
  // Over stdin, so names need no quoting and no limit. No match gives code 1, a path Git refuses 128: then in halves, until that
  // path is alone. It lies behind a link that is itself ignored, mostly, so it says nothing sure.
  const ask = async (list: string[]): Promise<void> => {
    const r = await new Promise<string | undefined>((done) => {
      const child = execFile("git", ["check-ignore", "-z", "--stdin", "--no-index"], { cwd: source.top, env: env(), maxBuffer: 16 * 1024 * 1024 }, (e, stdout) => done(!e || e.code === 1 ? stdout : undefined));
      child.stdin?.on("error", () => {}); // Git stopped before it read everything
      child.stdin?.end(list.flatMap((p) => [`./${p}`, `./${p}/`]).join("\0")); // "./": a name that starts with ":" means something to Git; with "/" too: "dist/" in .gitignore says nothing about a "dist" that is not on the disk
    });
    if (r === undefined && list.length === 1) ignored.add(list[0]);
    else if (r === undefined) for (const half of [list.slice(0, list.length >> 1), list.slice(list.length >> 1)]) await ask(half);
    for (const p of names(r)) ignored.add(p.replace(/^\.\//, "").replace(/\/$/, ""));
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
export const readDocumentation = async (root: string) => readDocs(root, docsOf(await fromFolder(resolve(root)).catch(() => fromDisk(resolve(root)))).filter((f) => f !== "AGENTS.md"));

// What is wrong now and was not at `from` (plan 0074, part 2): the branch took something away that the docs still name, or wrote a
// wrong line itself. What it deleted comes from comparing the two commits, so a shallow clone does not matter.
export async function newDocsIssues(root: string, from: string, commit = "HEAD"): Promise<Issue[]> {
  const [now, before] = [await fromCommit(root, commit), await fromCommit(root, from)];
  const there = new Set(now.files);
  const found = await look(now, before.files.filter((f) => !there.has(f)));
  if (!found.length) return [];
  // A page that was renamed keeps its old mistakes: they are not of this branch.
  const renames = new Map<string, string>();
  const moved = names(await out(now.top, ["diff", "-M", "-z", "--name-status", "--diff-filter=R", from, commit]));
  for (let i = 0; i + 2 < moved.length; i += 3) renames.set(moved[i + 2], moved[i + 1]);
  const oldName = (f: string) => renames.get(f) ?? f;
  const keyOf = (f: DocsFinding, file: string) => `${f.rule}\0${file}\0${f.target}`;
  const old = new Set((await look(before, [])).map((f) => keyOf(f, f.file)));
  const hadScripts = await readTools(before);
  const was = new Set(before.files);
  const lines = new Map<string, Promise<Set<string>>>(); // the lines of a page as it was
  const linesOf = (f: string) => lines.get(f) ?? lines.set(f, before.read(f).then((t) => new Set(t.split(/\r?\n/)), () => new Set<string>())).get(f)!;
  // A list that is only now mostly right, or a package.json that is new, shows an old mistake: new only when the line is, or what it names went away.
  const ofBranch = async (f: DocsFinding) => {
    if (old.has(keyOf(f, oldName(f.file)))) return false;
    if (f.rule === "layout" ? was.has(f.path!) || before.files.some((x) => x.startsWith(`${f.path}/`)) : f.rule !== "command" || hadScripts) return true;
    const line = (await now.read(f.file).catch(() => "")).split(/\r?\n/)[f.line - 1];
    return !(await linesOf(oldName(f.file))).has(line);
  };
  const mine = await Promise.all(found.map(ofBranch));
  return found.filter((_, i) => mine[i]).map((f) => docsIssue(f, now.prefix));
}
