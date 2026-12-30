import type { GitBranch, GitCommit, GitFile, Who } from "@nightdog/protocol";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
// Never wait for a password or host-key prompt: there is no terminal to answer it.
export const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" };
const git = async (cwd: string, args: string[], timeout = 20_000) => (await exec("git", args, { cwd, env: gitEnv, timeout, maxBuffer: 64 * 1024 * 1024 })).stdout;
const ok = async (cwd: string, args: string[]) => git(cwd, args).then((out) => out.trim(), () => undefined);

export const GIT_PERIODS = [14, 90, 0]; // days of commits in the graph; 0 is all
const MAX_BRANCHES = 30;
const MAX_COMMITS = 2000; // "all" on a long history: the graph shows the newest ones
const FS = "\x1f"; // between fields
const RS = "\x1e"; // between records

// Claude Code adds a co-author trailer or a footer; that marks the commit as Claude's.
export function whoOf(email: string, message: string, me?: string): Who {
  if (/co-authored-by:\s*claude/i.test(message) || /generated with \[?claude code/i.test(message)) return "claude";
  return me && email.toLowerCase() === me.toLowerCase() ? "you" : "other";
}

// The branch work starts from (plan 0070). The local origin/HEAD is set at clone time and stays when the default on GitHub
// changes, so the remote is asked, at most every 10 minutes. A project can name it in .nightdog/config.json: "base".
const heads = new Map<string, { at: number; name: Promise<string | undefined> }>();
export function remoteDefault(root: string): Promise<string | undefined> {
  const hit = heads.get(root);
  if (hit && Date.now() - hit.at < 600_000) return hit.name;
  const name = git(root, ["ls-remote", "--symref", "origin", "HEAD"], 10_000).then((out) => /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(out)?.[1], () => undefined);
  heads.set(root, { at: Date.now(), name });
  return name;
}
// GitHub's copy of a branch when there is one: the local one is often behind after a merge there, or missing.
export const baseRef = async (root: string, name: string) => ((await ok(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`])) ? `origin/${name}` : name);
const configuredBase = (root: string) =>
  readFile(join(root, ".nightdog", "config.json"), "utf8").then((t) => {
    const base = JSON.parse(t).base;
    return typeof base === "string" ? base : undefined;
  }, () => undefined);

export interface GitLocal {
  defaultBranch: string;
  remoteUrl?: string;
  branches: GitBranch[];
  commits: GitCommit[];
  before?: number; // commits in the `days` days before the window
}

// Branches, and the commits of the last `days` days (0: all), each on the lane of the first branch that has it:
// see below for how lanes are chosen. Branches only on origin (GitHub) count too.
export async function readGit(root: string, days = 14): Promise<GitLocal | undefined> {
  if ((await ok(root, ["rev-parse", "--is-inside-work-tree"])) !== "true") return undefined;
  const me = await ok(root, ["config", "user.email"]);
  const current = await ok(root, ["branch", "--show-current"]);
  const remoteUrl = await ok(root, ["remote", "get-url", "origin"]);

  const read = async (prefix: string) =>
    (await git(root, ["for-each-ref", prefix, "--sort=-committerdate", `--format=%(refname:lstrip=${prefix === "refs/heads" ? 2 : 3})${FS}%(objectname)${FS}%(committerdate:unix)${FS}%(authorname)${FS}%(authoremail)${FS}%(contents)${RS}`]))
      .split(RS)
      .map((r) => r.replace(/^\n/, ""))
      .filter(Boolean)
      .map((r) => {
        const [name, head, date, author, email, message = ""] = r.split(FS);
        return { name, head, date: Number(date) * 1000, author, email: email.replace(/^<|>$/g, ""), message } as { name: string; head: string; date: number; author: string; email: string; message: string; remote?: "only" | "newer" }; // :trim needs git 2.33
      });
  const refs = await read("refs/heads");
  if (refs.length === 0) return undefined; // no commits yet
  const remoteHead = (await ok(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]))?.replace(/^origin\//, "");
  const names = refs.map((r) => r.name);
  const remotes = (await read("refs/remotes/origin")).filter((r) => r.name !== "HEAD");
  const known = (n?: string): n is string => !!n && (names.includes(n) || remotes.some((r) => r.name === n));
  const defaultBranch = [await configuredBase(root), await remoteDefault(root), remoteHead, "main", "master", current].find(known) ?? names[0];
  // Branches on origin: new ones join as "only", and a local branch that is behind its origin copy shows that copy.
  // The default branch is compared with origin's copy below, as before; it joins here only when it is not local.
  for (const r of remotes.filter((r) => r.name !== defaultBranch || !names.includes(r.name))) {
    const mine = refs.find((l) => l.name === r.name);
    if (!mine) refs.push({ ...r, remote: "only" });
    // The checked-out branch stays local: checks run on the working tree and are stored under this head.
    else if (mine.head !== r.head && mine.name !== current && (await git(root, ["merge-base", "--is-ancestor", mine.head, r.head]).then(() => true, () => false))) Object.assign(mine, { ...r, remote: "newer" });
  }
  refs.sort((a, b) => b.date - a.date);
  // The current branch and local branches go before branches only on GitHub, so the slice never drops them.
  const order = (r: (typeof refs)[number]) => (r.name === defaultBranch ? 0 : r.name === "staging" ? 1 : r.name === current ? 2 : r.remote === "only" ? 4 : 3);
  // Compare with what the remote has: a local default branch is often behind after merging on GitHub.
  const base = (await ok(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${defaultBranch}`])) ? `origin/${defaultBranch}` : defaultBranch;
  const picked = refs.sort((a, b) => order(a) - order(b)).slice(0, MAX_BRANCHES); // sort is stable: recency stays within a group

  // The default branch row shows what the remote has, for the same reason, unless it has commits of its own
  // that are not pushed yet: then it stays local, and says how far it is ahead.
  let mainCounts = "0\t0";
  const local = picked.find((r) => r.name === defaultBranch)!;
  if (base !== defaultBranch) mainCounts = (await ok(root, ["rev-list", "--left-right", "--count", `${base}...${local.head}`])) ?? mainCounts;
  if (base !== defaultBranch && mainCounts.split(/\s+/)[1] === "0") {
    const out = await ok(root, ["log", "-1", `--format=%H${FS}%ct${FS}%an${FS}%ae${FS}%B`, base]);
    const row = picked.find((r) => r.name === defaultBranch);
    if (out && row) {
      const [head, date, author, email, message = ""] = out.split(FS);
      Object.assign(row, { head, date: Number(date) * 1000, author, email, message });
      mainCounts = "0\t0"; // the row is the remote now, so it is not behind itself
    }
  }

  const branches: GitBranch[] = await Promise.all(
    picked.map(async (r) => {
      const counts = r.name === defaultBranch ? mainCounts : await ok(root, ["rev-list", "--left-right", "--count", `${base}...${r.head}`]);
      const [behind, ahead] = (counts ?? "0\t0").split(/\s+/).map(Number);
      return {
        name: r.name,
        head: r.head,
        subject: r.message.split("\n")[0],
        author: r.author,
        who: whoOf(r.email, r.message, me),
        date: r.date,
        current: r.name === current && r.remote !== "only",
        ahead,
        behind,
        ...(r.remote ? { remote: r.remote } : {}),
      };
    }),
  );

  // All commits of the window, once, by committer date (a rebase keeps the author date but not this one).
  // Each lane takes its branch's first-parent chain until it meets a commit already on a lane, or the head of
  // another branch: the default branch first, then staging, then the longest chains. So a branch cut halfway
  // from another keeps only its own commits, and one stacked on another stops at the other's head.
  const window = days > 0 ? [`--since=${days}.days`] : [`--max-count=${MAX_COMMITS}`];
  const out = await git(root, ["log", "--topo-order", ...window, `--format=%H${FS}%P${FS}%an${FS}%ae${FS}%ct${FS}%B${RS}`, base, ...branches.map((b) => b.head), "--"]);
  const records = new Map<string, GitCommit>();
  for (const r of out.split(RS)) {
    const rec = r.replace(/^\n/, "");
    if (!rec) continue;
    const [hash, parents, author, email, at, message = ""] = rec.split(FS);
    const [subject, ...rest] = message.trim().split("\n");
    records.set(hash, { hash, parents: parents.split(" ").filter(Boolean), subject, body: rest.join("\n").trim(), author, who: whoOf(email, message, me), date: Number(at) * 1000, lane: "" });
  }
  const headOf = new Map(branches.map((b) => [b.head, b.name]));
  const chain = (b: GitBranch) => {
    const mainLine = b.name === defaultBranch || b.name === "staging";
    const list: GitCommit[] = [];
    for (let c = records.get(b.head); c && !c.lane; c = records.get(c.parents[0])) {
      // A leftover branch on main's history (fast-forwarded, never deleted) must not take main's older commits.
      if (list.length && !mainLine && headOf.has(c.hash) && headOf.get(c.hash) !== b.name) break;
      list.push(c);
    }
    return list;
  };
  const claim = (b: GitBranch) => chain(b).forEach((c) => (c.lane = b.name));
  const [first, ...rest] = branches; // the default branch is first
  claim(first);
  // A local default branch with unpushed commits that is also behind: the remote's own commits are main's too.
  const baseHead = base !== defaultBranch ? (await ok(root, ["rev-parse", base]))?.trim() : undefined;
  if (baseHead) claim({ ...first, head: baseHead });
  // Equal chains: the older branch was there first.
  for (const [b] of rest.map((b) => [b, b.name === "staging" ? Infinity : chain(b).length] as const).sort((x, y) => y[1] - x[1] || x[0].date - y[0].date)) claim(b);
  const hashes = [...records.keys()]; // topological: children before parents
  const commits = [...records.values()].filter((c) => c.lane);
  // Newest first; rev-list's order (children before parents) breaks ties, as after a rebase.
  const rank = new Map(hashes.map((h, i) => [h, i]));
  commits.sort((a, b) => b.date - a.date || rank.get(a.hash)! - rank.get(b.hash)!);
  const scope = [base, ...branches.map((b) => b.head)];
  const before = days > 0 ? Number(await ok(root, ["rev-list", "--count", `--since=${2 * days}.days`, `--until=${days}.days`, ...scope, "--"])) || 0 : undefined;
  return { defaultBranch, remoteUrl, branches, commits, ...(before !== undefined ? { before } : {}) };
}

// Changed files of one commit with line counts, against its first parent.
export async function readCommitFiles(root: string, hash: string): Promise<GitFile[]> {
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error(`Not a commit: ${hash}`);
  const out = await git(root, ["show", "--numstat", "--format=", "--first-parent", hash]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [added, removed, ...path] = line.split("\t");
      return { path: path.join("\t"), added: added === "-" ? -1 : Number(added), removed: removed === "-" ? -1 : Number(removed) };
    });
}

// What a branch changes since it left `base` (plan 0068): its files, and the diff as the Fix page shows it.
export async function readBranchDiff(root: string, base: string, head: string): Promise<{ files: GitFile[]; text: string; cut: number }> {
  const commit = async (ref: string) => {
    const hash = ref.startsWith("-") ? undefined : await ok(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (!hash) throw new Error("The branch of this work is not on this computer any more. See the pull request on GitHub.");
    return hash;
  };
  const [from, to] = [await commit(base), await commit(head)];
  const fork = (await ok(root, ["merge-base", from, to])) ?? from;
  const diff = (...args: string[]) => git(root, ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-renames", ...args, fork, to]);
  const files = (await diff("--numstat")).split("\n").filter(Boolean).map((line) => {
    const [added, removed, ...path] = line.split("\t");
    return { path: path.join("\t"), added: added === "-" ? -1 : Number(added), removed: removed === "-" ? -1 : Number(removed) };
  });
  const raw = await diff("--patch").catch((e: Error & { code?: string }) => {
    throw e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? new Error("Diff too large to show") : e;
  });
  return { files, ...cutDiff(raw) };
}

// Bekijk diff: one commit as `git show` prints it, the stat and then the patch against its first parent.
export async function readCommitDiff(root: string, hash: string): Promise<{ text: string; cut: number }> {
  if (!/^[0-9a-f]{7,40}$/i.test(hash)) throw new Error(`Not a commit: ${hash}`);
  const raw = await git(root, ["-c", "core.quotePath=false", "show", "--stat", "--patch", "--format=", "--first-parent", "--no-color", "--no-ext-diff", hash]).catch((e: Error & { code?: string }) => {
    throw e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? new Error("Diff too large to show") : e;
  });
  return cutDiff(raw);
}

// The first `max` lines, each at most 500 characters (one minified line must not flood the view); cut: lines left out.
export function cutDiff(raw: string, max = 1500): { text: string; cut: number } {
  const lines = raw.replace(/^\n+|\n+$/g, "").split("\n");
  return { text: lines.slice(0, max).map((l) => (l.length > 500 ? `${l.slice(0, 500)}…` : l)).join("\n"), cut: Math.max(0, lines.length - max) };
}

// Nieuwe branch (decision 0033): made from `from` and checked out; local only, never pushed.
export async function createBranch(root: string, name: string, from: string): Promise<void> {
  const valid = await ok(root, ["check-ref-format", "--branch", name]);
  if (!valid || valid !== name || from.startsWith("-")) throw new Error(`Not a valid branch name: ${name}`);
  const loose = await looseCommits(root);
  if (loose) throw new Error(loose);
  // from may be origin/main (Nieuwe feature): the new branch is local only, without an upstream.
  await git(root, ["switch", "--no-overwrite-ignore", "--no-track", "-c", name, from], CHECKOUT).catch(refused);
}

// A checkout that is killed halfway leaves a half changed folder, so it gets far longer than a read.
const CHECKOUT = 600_000;
// Git names the files in the way on lines of their own that start with a tab, in every language.
const refused = (e: Error & { stderr?: string }): never => {
  const files = [...String(e.stderr ?? "").matchAll(/^\t(.+)$/gm)].map((m) => m[1]);
  throw new Error(files.length ? `Files of your own are in the way: ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}. Nothing changed. Commit or move them first.` : `Git refused: ${String(e.stderr || e.message).trim().split("\n")[0].replace(/^(fatal|error): /, "")}`);
};

// On no branch, with commits no branch has: Git leaves them behind with only a warning.
async function looseCommits(root: string): Promise<string | undefined> {
  if (await ok(root, ["branch", "--show-current"])) return undefined;
  const n = Number(await ok(root, ["rev-list", "--count", "HEAD", "--not", "--branches", "--remotes", "--tags"])) || 0;
  return n ? `This folder has ${n} ${n === 1 ? "commit that is" : "commits that are"} on no branch. Keep ${n === 1 ? "it" : "them"} first, in a terminal: git switch -c my-work` : undefined;
}

const currentBranch = (root: string) => ok(root, ["branch", "--show-current"]); // "" on a single commit, undefined without Git
// Where the folder is now, and whether an earlier commit is part of it: for scans that are compared with the one before.
export const headOf = async (root: string) => ({ branch: await currentBranch(root), commit: await ok(root, ["rev-parse", "--verify", "--quiet", "HEAD"]) });
export const hasCommit = (root: string, commit: string) => ok(root, ["merge-base", "--is-ancestor", commit, "HEAD"]).then((out) => out !== undefined);
const LOCKFILES: Record<string, string> = { "package-lock.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lock": "bun", "bun.lockb": "bun" };

// What a switch to `name` means for this folder (plan 0089). Changes nothing. `blocked`: why it cannot be done; `install`: the command
// for a branch with another lockfile.
export async function readSwitch(root: string, name: string): Promise<{ target: string; changed: string[]; install?: string; blocked?: string }> {
  const has = (ref: string) => ok(root, ["show-ref", "--verify", "--quiet", ref]).then((out) => out !== undefined); // the exact name, so "main@{1}" is none
  const target = (await has(`refs/heads/${name}`)) ? `refs/heads/${name}` : `refs/remotes/origin/${name}`;
  if (!name || name.startsWith("-") || !(await has(target))) throw new Error(`There is no branch ${name}. Get the latest and try again.`);
  const locks = Object.keys(LOCKFILES).flatMap((f) => [f, `:(top)${f}`]); // the project's own, or the one of the workspace around it
  const [status, lock, blocked] = await Promise.all([
    git(root, ["status", "--porcelain", "-z", "--no-renames"], 60_000),
    ok(root, ["diff", "--name-only", "--no-renames", "--diff-filter=AM", "HEAD", target, "--", ...locks]),
    whyNot(root, name, target),
  ]);
  return { target, changed: status.split("\0").filter(Boolean).map((l) => l.slice(3)), ...(lock ? { install: `${LOCKFILES[basename(lock.split("\n")[0])]} install` } : {}), ...(blocked ? { blocked } : {}) };
}

async function whyNot(root: string, name: string, target: string): Promise<string | undefined> {
  if ((await currentBranch(root)) === name) return `Your folder is already on ${name}.`;
  for (const f of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) {
    const path = await ok(root, ["rev-parse", "--git-path", f]);
    if (path && existsSync(resolve(root, path))) return "A merge or rebase is half done in this folder. Finish it first.";
  }
  const loose = await looseCommits(root);
  if (loose) return loose;
  // A folder that is gone ("prunable") does not count: switchBranch clears it first.
  const other = ((await ok(root, ["worktree", "list", "--porcelain"])) ?? "").split("\n\n").find((w) => w.split("\n").includes(`branch refs/heads/${name}`) && !/^prunable/m.test(w));
  if (other) return `This branch is already open in ${other.split("\n")[0].replace(/^worktree /, "")}. Git allows a branch in one folder at a time.`;
  // Git removes the project's own folder when the other branch does not have it, while Nightdog has it open.
  const folder = (await ok(root, ["rev-parse", "--show-prefix"]))?.replace(/\/$/, "");
  const inTree = (ref: string) => ok(root, ["cat-file", "-e", `${ref}:${folder}`]).then((out) => out !== undefined);
  if (folder && (await inTree("HEAD")) && !(await inTree(target))) return `This branch does not have the folder ${folder}.`;
}

// Switch branch (plan 0089, decision 0134): the user's own changes come along or Git refuses; nothing is thrown away or put aside.
// `kept`: the switch worked, but the newest commits of GitHub could not be added, and why.
export async function switchBranch(root: string, name: string): Promise<{ install?: string; kept?: string }> {
  const before = await readSwitch(root, name); // also refuses a name that is no branch, before it reaches the fetch
  if (before.blocked) throw new Error(before.blocked);
  // Without a connection: what was fetched last.
  await git(root, ["fetch", "origin", `refs/heads/${name}`]).catch(() => {});
  const { target, install, blocked } = await readSwitch(root, name);
  if (blocked) throw new Error(blocked);
  const local = target.startsWith("refs/heads/");
  await ok(root, ["worktree", "prune"]);
  await git(root, ["switch", "--no-overwrite-ignore", ...(local ? [name] : ["-c", name, "--track", `origin/${name}`])], CHECKOUT).catch(refused);
  const done = install ? { install } : {};
  if (!local) return done;
  const remote = `refs/remotes/origin/${name}`;
  const [ahead = 0, behind = 0] = ((await ok(root, ["rev-list", "--left-right", "--count", `HEAD...${remote}`])) ?? "").split(/\s+/).map(Number);
  if (!behind) return done;
  const newer = `${behind} newer ${behind === 1 ? "commit" : "commits"} on GitHub ${behind === 1 ? "is" : "are"} not in your folder`;
  if (ahead) return { ...done, kept: `${newer}: ${name} also has commits of its own here.` };
  return forward(root, remote).then(() => done, (e: Error) => ({ ...done, kept: `${newer}. ${e.message.replace("Nothing changed. ", "")}` }));
}

// Only adds commits (decision 0100). --no-autostash: a setting of the user could put their changes away and bring them back with a
// conflict. --no-overwrite-ignore: by default Git writes over an ignored file, such as .env.local, without a word.
const forward = (root: string, remote: string) => git(root, ["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", remote], CHECKOUT).catch(refused);

// Alleen gewijzigd (Structuur): files changed on this branch since it left `base`, plus uncommitted and new files, relative to root.
export async function changedFiles(root: string, base: string): Promise<string[]> {
  const lines = (out?: string) => (out ? out.split("\n").filter(Boolean) : []);
  const fork = base.startsWith("-") ? undefined : await ok(root, ["merge-base", base, "HEAD"]);
  const [branch, work, fresh] = await Promise.all([
    fork ? ok(root, ["diff", "--name-only", "--relative", fork, "HEAD"]) : undefined,
    ok(root, ["diff", "--name-only", "--relative", "HEAD"]),
    ok(root, ["ls-files", "--others", "--exclude-standard"]),
  ]);
  return [...new Set([...lines(branch), ...lines(work), ...lines(fresh)])].sort();
}

export async function fetchRemote(root: string, timeout = 60_000): Promise<void> {
  await git(root, ["fetch", "--prune"], timeout).catch((e) => {
    throw e?.killed ? new Error("Fetching took too long") : e; // execFile's timeout kills git and says only "Command failed"
  });
}

// How far the user's folder is from the default branch on GitHub, as last fetched.
export async function readFolder(root: string, base: string): Promise<{ branch?: string; head: string; behind: number } | undefined> {
  const head = await ok(root, ["rev-parse", "HEAD"]);
  if (!head) return undefined;
  const branch = (await ok(root, ["branch", "--show-current"])) || undefined;
  return { branch, head, behind: Number(await ok(root, ["rev-list", "--count", `HEAD..refs/remotes/origin/${base}`])) || 0 };
}

// Update folder (decision 0100): only adds the commits from GitHub. Anything of the user's own in the way: it stops, says what, and
// changes nothing. Gives how many commits came in.
export async function updateFolder(root: string, base: string, fetch = fetchRemote): Promise<number> {
  const branch = await ok(root, ["branch", "--show-current"]);
  if (branch !== base) throw new Error(`Your folder is on ${branch ? `branch ${branch}` : "a single commit"}, not on ${base}. Nothing changed. Switch to ${base} first.`);
  await fetch(root);
  const remote = `refs/remotes/origin/${base}`;
  const [ahead, behind] = (await git(root, ["rev-list", "--left-right", "--count", `HEAD...${remote}`])).trim().split(/\s+/).map(Number);
  if (!behind) return 0;
  if (ahead) throw new Error(`Your folder has ${ahead} ${ahead === 1 ? "commit" : "commits"} of its own that ${ahead === 1 ? "is" : "are"} not on GitHub. Nothing changed. Put your own work in a pull request first.`);
  // The user's own changes are left to Git: it refuses when the update touches one of those files, and names it.
  await forward(root, remote);
  return behind;
}

// Get latest (decision 0130): fetches, and brings the new commits into the folder when it is on the default branch. `kept` says why it could not;
// the fetch itself did work then. On another branch the folder is left alone without a word: that is someone at work.
export async function getLatest(root: string, base: string): Promise<{ came: number; kept?: string }> {
  await fetchRemote(root);
  const folder = await readFolder(root, base);
  if (folder?.branch !== base || !folder.behind) return { came: 0 };
  return updateFolder(root, base, async () => {}).then(
    (came) => ({ came }),
    (e: Error) => ({ came: 0, kept: e.message }),
  );
}

// When the last fetch reached the remote: the time of .git/FETCH_HEAD (also right in a worktree).
export async function fetchedAt(root: string): Promise<number | undefined> {
  const path = await ok(root, ["rev-parse", "--git-path", "FETCH_HEAD"]);
  return path ? stat(resolve(root, path)).then((s) => s.mtimeMs, () => undefined) : undefined;
}

// "git@github.com:owner/repo.git" or "https://github.com/owner/repo" → "github.com/owner/repo"
export function remoteName(url?: string): string | undefined {
  const m = url?.match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/]+@)([^/:]+)[/:](.+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : undefined;
}

// Repository clonen (plan 0039): what the user typed, as a URL git accepts. "github.com/owner/repo" becomes https.
export function repoUrl(input: string): string {
  const url = input.trim().replace(/[?#].*$/, ""); // a URL copied from the browser can carry ?tab=… or #readme
  if (!url) throw new Error("Enter the URL of a repository.");
  if (/\s/.test(url) || url.startsWith("-")) throw new Error(`Not a valid repository URL: ${url}`);
  if (/^(https?|ssh|git|file):\/\/[^/]*\/./.test(url) || /^[\w.-]+@[\w.-]+:./.test(url)) return url;
  if (/^[\w-]+(\.[\w-]+)+\/[^/]+\/./.test(url)) return `https://${url}`;
  throw new Error(`Not a valid repository URL: ${url}`);
}

// The folder a clone goes into: the last part of the URL without ".git".
export function repoName(url: string): string {
  const name = url.replace(/[\\/]+$/, "").split(/[\\/:]/).pop()!.replace(/\.git$/, "");
  // Never a path: on Windows a backslash or ".." in the name would leave the chosen folder.
  if (!name || name === "." || name === ".." || /[<>:"|?*\\\x00-\x1f]|[. ]$/.test(name)) throw new Error(`No folder name found in ${url}`);
  return name;
}

// git's own words, as one line the user can act on.
export function cloneError(stderr: string, name: string): string {
  if (/spawn git ENOENT/.test(stderr)) return "Git is not installed on this computer. Install it from git-scm.com, then try again.";
  if (/already exists and is not an empty directory/.test(stderr)) return `The folder ${name} already exists and is not empty. Choose another folder.`;
  if (/Host key verification failed/.test(stderr)) return "This server is not yet known on this computer. Clone once in your terminal to trust it, then try again.";
  if (/Could not resolve host|Connection timed out|Network is unreachable|Connection refused/i.test(stderr)) return "The server is not reachable. Check the URL and your internet connection.";
  if (/Permission denied|Authentication failed|could not read Username|terminal prompts disabled|Repository not found|could not be found|does not appear to be a git repository|access denied|403/i.test(stderr))
    return "No access to this repository. Check the URL, and whether git on this computer can reach it with your SSH key or credentials.";
  return stderr.trim().split("\n").pop()?.replace(/^(fatal|error): /, "") || "Clone failed.";
}

// Where Prisma schemas live: schema.prisma in the root, or prisma/ (also prisma/schema/ for multi-file schemas).
export const prismaPath = /^(schema\.prisma|prisma\/([^/]+|schema\/[^/]+)\.prisma)$/;

// The migrations the Supabase CLI runs: a version, then a name (plan 0072).
export const supabasePath = /^supabase\/migrations\/\d+_[^/]*\.sql$/;

// The files the data model comes from, as they are on another branch: Payload configs found with git grep, Prisma schemas and Supabase migrations.
export async function schemaFilesAt(root: string, ref: string): Promise<{ path: string; text: string }[]> {
  if (ref.startsWith("-") || !(await git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).catch(() => ""))) throw new Error(`Unknown branch: ${ref}`);
  const found = await git(root, ["-c", "core.quotePath=false", "grep", "-l", "-I", "-E", "CollectionConfig|GlobalConfig", ref, "--", "*.ts", "*.tsx", "*.js", "*.mjs"]).catch((e) => (e.code === 1 ? "" : Promise.reject(e)));
  const payload = found.split("\n").filter(Boolean).map((l) => l.slice(ref.length + 1));
  const schemas = (await git(root, ["-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", ref])).split("\n").filter((p) => prismaPath.test(p) || supabasePath.test(p));
  const paths = [...payload, ...schemas].filter((p) => !p.split("/").some((part) => part === "node_modules" || part.startsWith(".")));
  return Promise.all(paths.map(async (path) => ({ path, text: await git(root, ["show", `${ref}:./${path}`]) }))); // ./: from root, which can be a subfolder of the repository
}
