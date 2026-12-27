import { baseRef, GhMissing, ghRun, readGit, type Run } from "@nightdog/adapters";
import { isInside, slugOf } from "@nightdog/core";
import { cacheDir } from "@nightdog/index";
import type { ContentFile, ContentFileCollection, ContentFileRow, ContentFiles, ContentPull } from "@nightdog/protocol";
import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { line, text as clean } from "./blog.ts";
import { humanize } from "./contentFields.ts";
import { editFile, fieldsOf, keepEndings, lf, parseFile, yamlText } from "./contentText.ts";
import { readBlobs } from "./docs.ts";
import { oneLine } from "./taskPrompt.ts";
import { git } from "./verifyTask.ts";

// Content in files (plan 0080, part 2; decision 0123): the Markdown and MDX under content/, read from the base branch or from Nightdog's
// open pull request for a file, and saved as a commit on that pull request. The user's folder is only read, and only when GitHub is
// not possible. File names come from the repository, so a path is used only when it is in the list of files.

const LIST_MAX = 500; // files per collection
const COLLECTIONS_MAX = 100;
const FILE_MAX = 1024 * 1024;
const PAGE = 50;
const HOMES = ["content", "src/content"];

const FILE = /^(?:src\/)?content\/(?:[^/]+\/)*[^/]+\.mdx?$/;
const isContent = (path: string) => FILE.test(path) && !/(?:^|\/)\.|[\\\u0000-\u001f\u007f]/.test(path); // no "..", no hidden folder such as .git in any case
const isMdx = (path: string) => path.endsWith(".mdx");
const hash = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n);
// The collection of a file: the folder under content/, or content/ itself.
const folderOf = (path: string) => /^(?:src\/)?content(?:\/[^/]+(?=\/))?/.exec(path)![0];
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
// A branch belongs to one file: a readable part, the file by its hash, and something new for each pull request.
const stemOf = (full: string) => `nightdog/content-${slugOf(nameOf(full).replace(/\.mdx?$/, "")) || "file"}-${hash(full, 10)}-`;

type Entry = { path: string; id: string; size: number; mode: string };
type Pull = ContentPull & { branch: string; commit: string };
type Online = { prefix: string; base: string; commit: string; pulls: Pull[] };
type Locked = { locked: string };

const bytes = async (cwd: string, args: string[], input?: string): Promise<Buffer> => {
  const run = promisify(execFile)("git", args, { cwd, encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  if (input !== undefined) run.child.stdin?.end(input);
  return (await run).stdout;
};
const say = (e: Error & { stderr?: string }) => `${String(e.stderr ?? "").trim().split("\n").at(-1) || e.message}`.replace(/^(?:fatal|error): /, "").replace(/\/\/[^/@\s]*@/g, "//").slice(0, 300);

// --- Where to read from --------------------------------------------------------------------------------------------------------

const fetched = new Map<string, number>();

// The base branch and Nightdog's open pull requests, as fetched. fresh: ask GitHub now, for a save.
async function online(root: string, gh: Run, fresh: boolean): Promise<Online | Locked> {
  const prefix = await git(root, ["rev-parse", "--show-prefix"]).then((r) => r.stdout.replace(/\r?\n$/, ""), () => undefined);
  if (prefix === undefined) return { locked: "This project is not a Git repository, so Nightdog cannot make a pull request." };
  if (!(await git(root, ["remote", "get-url", "origin"]).catch(() => undefined))) return { locked: "This project is not on GitHub yet, so Nightdog cannot make a pull request." };
  const base = (await readGit(root, 1))?.defaultBranch;
  if (!base) return { locked: "This project has no commits yet, so Nightdog cannot make a pull request." };
  type Row = { number: number; url: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };
  let open: Row[];
  try {
    open = JSON.parse(await gh(["pr", "list", "--state", "open", "--limit", "500", "--json", "number,url,headRefName,headRefOid,isCrossRepository"], root));
  } catch (e) {
    return { locked: e instanceof GhMissing ? "GitHub CLI (gh) is not installed, so Nightdog cannot make a pull request." : /auth|login/i.test(say(e as Error)) ? "You are not signed in to GitHub CLI (gh), so Nightdog cannot make a pull request." : "GitHub did not answer, so Nightdog cannot make a pull request." };
  }
  // Never a branch from a fork: anyone can give one this name.
  const mine = open.filter((p) => p.isCrossRepository === false && /^nightdog\/content-[a-z0-9-]+$/.test(p.headRefName));
  const commitOf = (ref: string) => git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).then((r) => r.stdout.trim(), () => undefined);
  const known = await Promise.all(mine.map(async (p) => /^[0-9a-f]{40,64}$/.test(p.headRefOid) && !!(await commitOf(p.headRefOid)) && !!(await commitOf(`refs/remotes/origin/${p.headRefName}`))));
  const must = fresh || known.includes(false);
  if (must || Date.now() - (fetched.get(root) ?? 0) > 60_000) {
    const refs = [base, ...mine.map((p) => p.headRefName)].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
    const done = await git(root, ["fetch", "-q", "--no-tags", "origin", ...refs], 30_000).then(() => true, () => false);
    if (!done && must) return { locked: "Git on this computer cannot fetch from GitHub, so Nightdog cannot make a pull request." };
    fetched.set(root, Date.now()); // also when it failed: offline, the next look does not wait again
  }
  const commit = await commitOf(await baseRef(root, base));
  if (!commit) return { locked: `Branch ${base} is not on this computer.` };
  const pulls = await Promise.all(mine.map(async (p) => ({ number: Number(p.number), url: String(p.url), branch: p.headRefName, commit: (await commitOf(`refs/remotes/origin/${p.headRefName}`))! })));
  return { prefix, base, commit, pulls: pulls.sort((a, b) => b.number - a.number) };
}

// The content files of a commit. Paths are from the project folder; links are left out.
async function tree(root: string, commit: string): Promise<Entry[]> {
  const { stdout } = await git(root, ["ls-tree", "-r", "-z", "-l", commit, "--", ...HOMES.map((h) => `${h}/`)]);
  return stdout.split("\0").flatMap((row) => {
    const [, mode, id, size, path] = /^(100644|100755) blob ([0-9a-f]+) +(\d+)\t([\s\S]+)$/.exec(row) ?? [];
    return path && isContent(path) ? [{ path, id, size: Number(size), mode }] : [];
  });
}

// The content files of the working folder, without following a link.
async function folder(root: string): Promise<{ path: string; size: number; at: number }[]> {
  const found: { path: string; size: number; at: number }[] = [];
  const walk = async (dir: string) => {
    for (const e of await readdir(join(root, ...dir.split("/")), { withFileTypes: true }).catch(() => [])) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory() && !e.name.startsWith(".")) await walk(path);
      else if (e.isFile() && isContent(path)) await stat(join(root, ...path.split("/"))).then((s) => found.push({ path, size: s.size, at: s.mtimeMs }), () => {});
    }
  };
  for (const h of HOMES) if (await isInside(root, h, true)) await walk(h);
  return found;
}

type Placed = Entry & { commit: string; pull?: Pull };
// Every file on the base, with a file of an open pull request as it is there; also one that only exists there.
async function placed(root: string, on: Online): Promise<Map<string, Placed>> {
  const files = new Map((await tree(root, on.commit)).map((e) => [e.path, { ...e, commit: on.commit } as Placed]));
  const done = new Set<string>(); // the newest pull request of a file counts
  for (const pull of on.pulls) {
    const own = (await tree(root, pull.commit)).find((e) => pull.branch.startsWith(stemOf(on.prefix + e.path)));
    if (own && !done.has(own.path)) files.set(own.path, { ...own, commit: pull.commit, pull });
    if (own) done.add(own.path);
  }
  return files;
}

// --- Reading -------------------------------------------------------------------------------------------------------------------

function titleOf(path: string, text: string, fields: ContentFile["fields"]): string {
  const named = fields.find((f) => f.name.toLowerCase() === "title" && f.type === "text" && f.value)?.value;
  const heading = /^#{1,6}[ \t]+(.+)$/m.exec(text.replace(/^(```|~~~)[\s\S]*?^\1/gm, ""))?.[1].replace(/[ \t]#+[ \t]*$/, "").trim();
  return String(named || heading || (/\/index\.mdx?$/.test(path) ? path.split("/").at(-2)! : nameOf(path).replace(/\.mdx?$/, "")));
}
const dateOf = (fields: ContentFile["fields"]) => {
  const dates = fields.filter((f) => f.type === "date");
  return (dates.find((f) => !/updat|modif/i.test(f.name)) ?? dates[0])?.value as string | undefined;
};

type From = Pick<ContentFile, "from" | "branch" | "pull" | "locked">;
function fileOf(path: string, text: string, base: string, from: From): ContentFile {
  const p = parseFile(text, isMdx(path));
  const fields = p ? fieldsOf(p) : [];
  return { path, title: titleOf(path, text, fields), ...from, base, fields, body: p ? lf(p.view) : "", kept: p?.kept ?? [], ...(p ? {} : { plain: true }), text };
}
const fromOf = (on: Online, pull?: Pull): From => (pull ? { from: "pull", branch: pull.branch, pull: { number: pull.number, url: pull.url } } : { from: "base", branch: on.base });

function decode(raw: Buffer): string {
  if (raw.length > FILE_MAX) throw new Error("This file is larger than 1 MB. Open it in your editor.");
  if (!isUtf8(raw)) throw new Error("This file is not saved as UTF-8. Open it in your editor.");
  return raw.toString("utf8");
}
const gone = (path: string) => new Error(`No content file ${line(path)}.`);

// The time of the last commit per file. A long history stops after a while: older files then have no time.
async function times(root: string, commit: string): Promise<Map<string, string>> {
  const log = await git(root, ["log", "--no-show-signature", "--no-renames", "--relative", "--name-only", "-z", "--format=%x01%ct", "-n", "2000", commit, "--", ...HOMES], 10_000).then((r) => r.stdout, (e) => String(e.stdout ?? ""));
  const found = new Map<string, string>();
  let now = "";
  for (const part of log.split(/[\0\n]/)) {
    if (part.startsWith("\x01")) now = new Date(Number(part.slice(1)) * 1000).toISOString();
    else if (part && !found.has(part)) found.set(part, now);
  }
  return found;
}

type Listed = { path: string; size: number; updatedAt?: string; pull?: ContentPull; read: () => string | undefined };
function collectionsOf(files: Listed[]): ContentFileCollection[] {
  const groups = new Map<string, Listed[]>();
  for (const f of files) groups.set(folderOf(f.path), [...(groups.get(folderOf(f.path)) ?? []), f]);
  const row = (f: Listed): ContentFileRow => {
    const text = f.read();
    const p = text === undefined ? undefined : parseFile(text, isMdx(f.path));
    const fields = p ? fieldsOf(p) : [];
    const date = dateOf(fields);
    return { path: f.path, title: titleOf(f.path, text ?? "", fields), ...(date && { date }), ...(f.updatedAt && { updatedAt: f.updatedAt }), ...(f.pull && { pull: f.pull }) };
  };
  const order = (r: ContentFileRow) => r.date ?? r.updatedAt ?? "";
  return [...groups].map(([path, all]) => ({ path, label: humanize(nameOf(path)), total: all.length, files: all.map(row).sort((a, b) => order(b).localeCompare(order(a)) || a.path.localeCompare(b.path)) }));
}
// Before anything is read: the newest of a large folder, and not more folders than fit a screen.
function newest<T extends { path: string; updatedAt?: string }>(files: T[]): { shown: T[]; totals: Map<string, number> } {
  const totals = new Map<string, number>();
  const shown = [...files]
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.path.localeCompare(b.path))
    .filter((f) => {
      const n = totals.get(folderOf(f.path)) ?? 0;
      if (!n && totals.size >= COLLECTIONS_MAX) return false;
      totals.set(folderOf(f.path), n + 1);
      return n < LIST_MAX;
    });
  return { shown, totals };
}
const counted = (list: ContentFileCollection[], totals: Map<string, number>) => list.map((c) => ({ ...c, total: totals.get(c.path)! })).sort((a, b) => a.path.localeCompare(b.path));

// Every collection in files. fresh: fetch now instead of at most once a minute.
export async function readContentFiles(root: string, gh: Run = ghRun, fresh = false): Promise<ContentFiles> {
  const here = await folder(root);
  // A project without content folders asks GitHub nothing.
  if (!here.length) {
    const base = (await readGit(root, 1).catch(() => undefined))?.defaultBranch;
    if (!base || !(await tree(root, await baseRef(root, base)).catch(() => [])).length) return { from: "folder", collections: [] };
  }
  const on = await online(root, gh, fresh);
  if ("locked" in on) {
    const { shown, totals } = newest(here.map((f) => ({ ...f, updatedAt: new Date(f.at).toISOString() })));
    const texts = new Map(await Promise.all(shown.filter((f) => f.size <= FILE_MAX).map(async (f) => [f.path, await readFile(join(root, ...f.path.split("/")), "utf8").catch(() => undefined)] as const)));
    return { from: "folder", locked: on.locked, collections: counted(collectionsOf(shown.map((f) => ({ ...f, read: () => texts.get(f.path) }))), totals) };
  }
  const [files, at] = [[...(await placed(root, on)).values()], await times(root, on.commit)];
  const dated = await Promise.all(
    files.map(async (f) => ({
      ...f,
      updatedAt: f.pull ? await git(root, ["--literal-pathspecs", "log", "-1", "--no-show-signature", "--format=%ct", f.commit, "--", f.path]).then((r) => new Date(Number(r.stdout) * 1000).toISOString(), () => undefined) : at.get(f.path),
    })),
  );
  const { shown, totals } = newest(dated);
  const texts = await readBlobs(root, shown.filter((f) => f.size <= FILE_MAX).map((f) => f.id));
  const list = shown.map((f) => ({ path: f.path, size: f.size, updatedAt: f.updatedAt, ...(f.pull && { pull: { number: f.pull.number, url: f.pull.url } }), read: () => texts.get(f.id) }));
  return { from: "base", branch: on.base, collections: counted(collectionsOf(list), totals) };
}

async function find(root: string, on: Online, path: string): Promise<{ entry: Entry; pull?: Pull } | undefined> {
  // The newest pull request that has the file, else the base.
  for (const pull of [...on.pulls.filter((p) => p.branch.startsWith(stemOf(on.prefix + path))), undefined]) {
    const entry = (await tree(root, pull?.commit ?? on.commit)).find((e) => e.path === path);
    if (entry) return { entry, pull };
  }
}
async function blob(root: string, e: Entry): Promise<string> {
  if (e.size > FILE_MAX) throw new Error("This file is larger than 1 MB. Open it in your editor.");
  return decode(await bytes(root, ["cat-file", "blob", e.id]));
}

export async function readContentFile(root: string, path: string, gh: Run = ghRun): Promise<ContentFile> {
  if (!isContent(path)) throw gone(path);
  const on = await online(root, gh, false);
  if ("locked" in on) {
    const file = join(root, ...path.split("/"));
    if (!(await isInside(root, path, true)) || !(await stat(file)).isFile()) throw gone(path);
    const raw = await readFile(file);
    return fileOf(path, decode(raw), createHash("sha1").update(`blob ${raw.length}\0`).update(raw).digest("hex"), { from: "folder", locked: on.locked });
  }
  const found = await find(root, on, path);
  if (!found) throw gone(path);
  return fileOf(path, await blob(root, found.entry), found.entry.id, fromOf(on, found.pull));
}

// --- Saving --------------------------------------------------------------------------------------------------------------------

// One save at a time per project, so two clicks never make two pull requests.
const busy = new Map<string, Promise<unknown>>();
function queue<T>(root: string, run: () => Promise<T>): Promise<T> {
  const next = (busy.get(root) ?? Promise.resolve()).catch(() => {}).then(run);
  busy.set(root, next);
  return next;
}

export type ContentFileSave = { path: string; base: string; values?: Record<string, unknown>; body?: string; text?: string };

// Only the values that changed and the text; or, with `text`, the whole file. Refused when the file changed since `base`.
export const saveContentFile = (root: string, input: ContentFileSave, gh: Run = ghRun): Promise<ContentFile> =>
  queue(root, async () => {
    const { path } = input;
    if (!isContent(path)) throw gone(path);
    const on = await online(root, gh, true);
    if ("locked" in on) throw new Error(on.locked);
    const found = await find(root, on, path);
    if (!found) throw new Error(`${path} is not on ${on.base} any more. Nothing was saved.`);
    const { entry, pull } = found;
    if (entry.id !== input.base) throw new Error(`This file changed ${pull ? `in pull request ${pull.number}` : `on ${on.base}`} since you opened it. Nothing was saved. Copy your change and open the file again.`);
    const old = await blob(root, entry);
    const next = input.text === undefined ? edited(path, old, input) : lf(input.text) === lf(old) ? old : keepEndings(old, lf(input.text));
    if (next === old) return fileOf(path, old, entry.id, fromOf(on, pull));
    return commit(root, on, { path, mode: entry.mode, text: next, pull, verb: "Update" }, gh);
  });

function edited(path: string, old: string, input: ContentFileSave): string {
  const p = parseFile(old, isMdx(path));
  if (!p) throw new Error("This file can only be edited as plain text.");
  return editFile(p, isMdx(path), input.values ?? {}, input.body);
}

// A commit on the file's branch, from a worktree of its own, and a draft pull request when there is none. The worktree stays empty
// (only Git's index is used), so no file name of the repository reaches the disk, and it has no branch, so none stays behind here.
async function commit(root: string, on: Online, file: { path: string; mode: string; text: string; pull?: Pull; verb: "Update" | "Add" }, gh: Run): Promise<ContentFile> {
  const full = on.prefix + file.path;
  if (Buffer.byteLength(file.text) > FILE_MAX) throw new Error("This file is larger than 1 MB. Nothing was saved.");
  const branch = file.pull?.branch ?? stemOf(full) + randomUUID().slice(0, 6);
  const at = join(cacheDir(), "worktrees", `${hash(root, 16)}-content-${hash(full, 10)}`);
  const clear = async () => {
    await rm(at, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    await git(root, ["worktree", "prune"]).catch(() => {});
  };
  // The project's hooks expect its files and packages, which are not here; the checks on the pull request do run.
  const own = ["-c", `core.hooksPath=${join(at, ".no-hooks")}`];
  const title = `${file.verb} ${oneLine(nameOf(file.path)).slice(0, 80)}`;
  await clear(); // left by an app that was closed
  try {
    await git(root, ["worktree", "add", "-q", "--detach", "--no-checkout", at, file.pull?.commit ?? on.commit]);
    await git(at, ["read-tree", "HEAD"]);
    const id = (await bytes(at, ["hash-object", "-w", "--stdin"], file.text)).toString().trim();
    await git(at, ["update-index", "--add", "--cacheinfo", `${file.mode},${id},${full}`]);
    await git(at, [...own, "commit", "-q", "-m", title, "-m", "Made on Nightdog's Content screen."], 60_000).catch((e) => {
      throw new Error(`Git could not make the commit: ${say(e)}`);
    });
    await git(at, [...own, "push", "-q", "--no-follow-tags", "origin", `HEAD:refs/heads/${branch}`], 60_000).catch((e) => {
      throw new Error(/\[rejected\]|non-fast-forward|fetch first/.test(String(e.stderr)) ? "The pull request changed just now. Nothing was saved. Copy your change and open the file again." : `GitHub did not accept the change: ${say(e)}`);
    });
    fetched.delete(root); // the next look fetches
    const pull = file.pull ?? { ...(await open(at, on.base, branch, title, full, gh)), branch, commit: "" };
    return fileOf(file.path, file.text, id, fromOf(on, pull));
  } finally {
    await clear();
  }
}

async function open(at: string, base: string, branch: string, title: string, full: string, gh: Run): Promise<ContentPull> {
  const pullOf = (url: string): ContentPull => {
    const [, number] = /^https:\/\/\S+\/pull\/(\d+)$/.exec(url) ?? [];
    if (!number) throw new Error("GitHub gave no pull request");
    return { number: Number(number), url };
  };
  try {
    const body = `Changes \`${oneLine(full).replace(/`/g, "'")}\`. Made on Nightdog's Content screen.`;
    return pullOf((await gh(["pr", "create", "--draft", "--base", base, "--head", branch, "--title", title, "--body", body], at)).trim().split("\n").at(-1)!);
  } catch (e) {
    // The answer can be lost after GitHub made it.
    const made = await gh(["pr", "list", "--state", "open", "--head", branch, "--json", "url", "--jq", ".[0].url"], at).then((u) => pullOf(u.trim())).catch(() => undefined);
    if (made) return made;
    // Without a pull request nobody would find the branch, and the next save would not use it. It is a second old and only Nightdog's.
    await git(at, ["push", "-q", "--no-verify", "origin", "--delete", `refs/heads/${branch}`], 60_000).catch(() => {});
    throw new Error(`GitHub did not make the pull request: ${say(e as Error)}. Nothing was saved.`);
  }
}

// --- A new file ----------------------------------------------------------------------------------------------------------------

// A new file in a collection, with the frontmatter keys its other files share.
export const createContentFile = (root: string, input: { folder: string; title: string }, gh: Run = ghRun): Promise<ContentFile> =>
  queue(root, async () => {
    const title = oneLine(input.title).replace(/\s+/g, " ").trim().slice(0, 200);
    if (!title) throw new Error("Give a title.");
    const on = await online(root, gh, true);
    if ("locked" in on) throw new Error(on.locked);
    const all = await placed(root, on);
    const others = [...all.values()].filter((f) => folderOf(f.path) === input.folder);
    if (!others.length) throw new Error(`No content folder ${line(input.folder)}.`);
    const texts = await readBlobs(root, others.filter((f) => f.size <= FILE_MAX).slice(0, LIST_MAX).map((f) => f.id));
    const read = others.flatMap((f) => {
      const text = texts.get(f.id);
      const p = text === undefined ? undefined : parseFile(text, isMdx(f.path));
      return p ? [{ path: f.path, p, date: dateOf(fieldsOf(p)) ?? "" }] : [];
    });
    const slug = slugOf(title) || "post";
    const safe = /^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(slug) ? `${slug}-post` : slug; // names Windows cannot have
    const taken = new Set([...all.keys()].filter((f) => f.startsWith(`${input.folder}/`)).map((f) => f.slice(input.folder.length + 1).split("/")[0].replace(/\.mdx?$/, "").toLowerCase()));
    let name = safe;
    for (let n = 2; taken.has(name); n++) name = `${safe}-${n}`;
    const ext = others.filter((f) => isMdx(f.path)).length * 2 >= others.length ? ".mdx" : ".md";
    const path = `${input.folder}/${name}${ext}`;
    return commit(root, on, { path, mode: "100644", text: newText(title, read, isMdx(path)), verb: "Add" }, gh);
  });

function newText(title: string, others: { p: NonNullable<ReturnType<typeof parseFile>>; date: string }[], mdx: boolean): string {
  const [model, ...rest] = [...others].sort((a, b) => b.date.localeCompare(a.date)).map((o) => o.p);
  const same = (name: string) => rest.map((o) => o.entries.find((e) => e.field?.name === name));
  const shared = (model?.entries ?? []).filter((e) => e.field && same(e.field.name).every(Boolean));
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const lines = shared.map(({ field, key, quote, raw }) => {
    const f = field!;
    if (f.name.toLowerCase() === "title") return `${key}: ${yamlText(title, quote)}\n`;
    if (f.type === "date") return `${key}: ${quote ? yamlText(f.value.length > 10 ? today.toISOString() : day, quote) : f.value.length > 10 ? today.toISOString() : day}\n`;
    if (f.type === "boolean" && /draft|publi/i.test(f.name)) return `${key}: ${/draft/i.test(f.name)}\n`; // never live by itself
    // An author or a layout that every post has.
    if (rest.length && same(f.name).every((e) => JSON.stringify(e!.field) === JSON.stringify(f))) return lf(raw);
    return `${key}: ${{ text: '""', number: "0", boolean: "false", list: "[]", other: "" }[f.type]}`.trimEnd() + "\n";
  });
  const named = shared.some((e) => e.field!.name.toLowerCase() === "title");
  const heading = named ? "" : `# ${title.replace(mdx ? /[\\*_`[\]<{]/g : /[\\*_`[\]<]/g, "\\$&")}\n`;
  const text = lines.length ? `---\n${lines.join("")}---\n${heading && `\n${heading}`}` : heading;
  return model?.eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
}

// --- MCP -----------------------------------------------------------------------------------------------------------------------

// Short lines; names and text come from the repository, so every value goes through `line` or `clean`.
const whence = (c: Pick<ContentFiles, "from" | "branch" | "locked">) => (c.from === "base" ? `on ${line(c.branch, 80)}` : `in the working folder${c.locked ? ` (${c.locked})` : ""}`);

export function formatContentFiles(c: ContentFiles, collection?: string, page = 1, search?: string): string {
  if (collection === undefined) return [`${c.collections.length} content ${c.collections.length === 1 ? "folder" : "folders"} with Markdown or MDX files ${whence(c)}. Pass its path as collection for the files.`, ...c.collections.map((x) => `${line(x.path)}  ${x.total}`)].join("\n");
  const own = c.collections.find((x) => x.path === collection);
  if (!own) return `No content folder ${line(collection)}. Known: ${c.collections.map((x) => line(x.path)).join(", ") || "none"}.`;
  const word = search?.trim().toLowerCase();
  const files = own.files.filter((f) => !word || f.title.toLowerCase().includes(word));
  const shown = files.slice((page - 1) * PAGE, page * PAGE);
  return [
    `${line(own.path)}: ${own.total} ${own.total === 1 ? "file" : "files"}${word ? `, ${files.length} with "${line(search, 80)}" in the title` : ""} ${whence(c)}, newest first (page ${page} of ${Math.max(1, Math.ceil(files.length / PAGE))}). Pass a path as id for the file.`,
    ...(own.files.length < own.total ? [`Only the ${own.files.length} files changed last are listed.`] : []),
    ...shown.map((f) => [line(f.path, 300), line(f.title, 80), line(f.date ?? f.updatedAt?.slice(0, 10), 30), ...(f.pull ? [`pull request ${f.pull.number}`] : [])].filter(Boolean).join(" · ")),
    ...(page * PAGE < files.length ? [`Next: page ${page + 1}.`] : []),
  ].join("\n");
}

const TEXT_MAX = 4000;
export function formatContentFile(f: ContentFile): string {
  const body = clean(lf(f.plain ? f.text : f.body));
  return [
    `${line(f.path, 300)} ${f.pull ? `in pull request ${f.pull.number} (${line(f.pull.url, 200)})` : whence({ ...f, from: f.from === "folder" ? "folder" : "base" })}, version ${f.base.slice(0, 12)}.`,
    ...f.fields.map((x) => `${line(x.name, 80)}: ${line(typeof x.value === "string" ? x.value : JSON.stringify(x.value), 300)}`),
    ...(f.kept.length ? [`${f.kept.length} ${f.kept.length === 1 ? "piece of MDX or HTML shows" : "pieces of MDX or HTML show"} as <!-- mdx n -->.`] : []),
    "",
    body.length > TEXT_MAX ? `${body.slice(0, TEXT_MAX)}\n… (${body.length} characters; the rest is in the file)` : body,
  ].join("\n");
}
