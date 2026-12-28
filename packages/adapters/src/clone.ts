import type { CloneResult, GitHubStatus } from "@nightdog/protocol";
import { execFile, spawn } from "node:child_process";
import { mkdir, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { originOf } from "./accounts.ts";
import { ACCOUNT_KEY, ghAs, ghPath, githubRepo, isAccount, readGitHubStatus, type Run } from "./gh.ts";
import { cloneError, gitEnv, remoteName, repoName, repoUrl } from "./git.ts";
import { killTree } from "./scripts.ts";

// Cloning a repository (plans 0039 and 0086).

const exec = promisify(execFile);

// Where clones go when Settings names no projects folder.
export const defaultProjectsDir = () => join(homedir(), "Nightdog");

// access: no rights or a wrong address, which a host answers in the same way.
type Kind = "access" | "cancelled" | "other";
export class CloneFailed extends Error {
  kind: Kind;
  constructor(message: string, kind: Kind) {
    super(message);
    this.kind = kind;
  }
}

export interface CloneOptions {
  account?: string; // a GitHub account in gh, instead of the user's own Git access
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

// "Receiving objects: 64%" is most of the work; "Resolving deltas" the end of it.
export function progressOf(line: string): number | undefined {
  const m = /^(?:remote: )?(Receiving objects|Resolving deltas):\s+(\d+)%/.exec(line.trim());
  return m ? (m[1] === "Receiving objects" ? Math.round(Number(m[2]) * 0.9) : 90 + Math.round(Number(m[2]) * 0.1)) : undefined;
}

// A credential helper for this clone only: it asks gh for the token of one account, each time, so no token is written to a file.
// gh's own helper gives only the active account (decision 0129). Git runs the line in sh, also on Windows.
export function accountHelper(gh: string, account: string): string {
  if (!isAccount(account)) throw new Error(`Not a GitHub account: ${account}`);
  const path = (process.platform === "win32" ? gh.replaceAll("\\", "/") : gh).replace(/[\\"$`]/g, "\\$&");
  return `!f() { test "$1" = get || return 0; t=$(GH_TOKEN= GITHUB_TOKEN= GH_TELEMETRY=false "${path}" auth token --hostname github.com --user ${account}) && echo username=${account} && echo "password=$t"; }; f`;
}
export const accountConfig = (gh: string, account: string): string[] =>
  // The empty one first: it drops the helpers of the user's own settings, which may know another account.
  ["credential.https://github.com.helper=", `credential.https://github.com.helper=${accountHelper(gh, account)}`, `${ACCOUNT_KEY}=${account}`].flatMap((c) => ["--config", c]);

// The folder of a clone. Another repository can have the same name: then the owner goes behind it (site-acme). The same repository again
// is not cloned twice: its folder is the answer. mine: made here, so it may be removed when the clone does not finish.
const busy = new Set<string>();
async function place(parent: string, name: string, remote?: string): Promise<{ dest: string; mine: boolean } | { existing: string }> {
  const owner = remote?.split("/").at(-2)?.toLowerCase();
  for (const folder of [name, ...(owner && /^[\w-][\w.-]*$/.test(owner) ? [`${name}-${owner}`] : [])]) {
    const dest = join(parent, folder);
    if (busy.has(dest)) throw new CloneFailed(`${folder} is being cloned right now.`, "other");
    const mine = await mkdir(dest).then(() => true, (e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw new CloneFailed(e.code === "ENOENT" ? `The folder ${parent} does not exist. Choose another folder.` : `The folder ${dest} cannot be made: ${e.message}`, "other");
      return false;
    });
    if (mine) return { dest, mine };
    const inside = await readdir(dest).catch(() => ["not a folder"]);
    if (!inside.length) return { dest, mine };
    if (remote && remoteName(await originOf(dest))?.toLowerCase() === remote.toLowerCase()) return { existing: dest };
  }
  throw new CloneFailed(cloneError("already exists and is not an empty directory", name), "other");
}

const PROGRESS = /^(remote: )?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating|Filtering|Total|Cloning into)\b/;

// Runs git clone in its own process group, so *Cancel* also ends the helpers it started.
const gitClone = (args: string[], cwd: string, env: NodeJS.ProcessEnv, o: CloneOptions) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn("git", args, { cwd, env, stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    const said: string[] = [];
    let rest = "";
    let last = -1;
    const read = (line: string) => {
      const percent = progressOf(line);
      if (percent !== undefined && percent > last) o.onProgress?.((last = percent));
      else if (percent === undefined && line.trim() && !PROGRESS.test(line)) said.push(line);
    };
    child.stderr.on("data", (chunk: Buffer) => {
      const lines = (rest + String(chunk)).split(/[\r\n]+/);
      rest = lines.pop()!.slice(-2000);
      lines.forEach(read);
    });
    const kill = () => killTree(child.pid);
    const timer = setTimeout(kill, 60 * 60_000);
    process.on("exit", kill); // the app closes
    o.signal?.addEventListener("abort", kill, { once: true });
    if (o.signal?.aborted) kill();
    const end = (error?: Error) => {
      clearTimeout(timer);
      process.off("exit", kill);
      o.signal?.removeEventListener("abort", kill);
      if (error) reject(error);
      else resolve();
    };
    child.on("error", end);
    child.on("close", (code) => {
      read(rest);
      end(code === 0 ? undefined : new Error(said.slice(-20).join("\n") || "Clone failed."));
    });
  });

// Clones into parent/<name> with the user's own Git access, or as one GitHub account.
export async function cloneRepo(input: string, parent: string, o: CloneOptions = {}): Promise<string> {
  const url = repoUrl(input);
  const name = repoName(url);
  if (!isAbsolute(parent)) throw new Error(`Not a full folder path: ${parent}`);
  if (parent === defaultProjectsDir()) await mkdir(parent, { recursive: true }); // a folder the user chose is never made up
  const gh = o.account ? ghPath() : undefined;
  if (o.account && !gh) throw new CloneFailed("GitHub CLI (gh) is not installed", "other");
  const config = o.account ? accountConfig(gh!, o.account) : [];
  const spot = await place(parent, name, remoteName(url));
  if ("existing" in spot) return spot.existing;
  const { dest, mine } = spot;
  busy.add(dest);
  try {
    // Decision 0062, no prompts: also not Git Credential Manager's window on Windows. A user's own core.sshCommand stays.
    const own = await exec("git", ["config", "core.sshCommand"], { cwd: parent }).then((r) => r.stdout.trim(), () => "");
    // LC_ALL: git's words are read below, so they must be English.
    const env: NodeJS.ProcessEnv = { ...gitEnv, GCM_INTERACTIVE: "never", GIT_ASKPASS: "", LC_ALL: "C" };
    if (own && !process.env.GIT_SSH_COMMAND) delete env.GIT_SSH_COMMAND;
    await gitClone(["clone", "--progress", ...config, "--", url, dest], parent, env, o);
    if (o.signal?.aborted) throw new Error("cancelled");
    return dest;
  } catch (error) {
    // Only what this clone made: its own folder, or what it put in a folder that was empty.
    const left = mine ? [dest] : (await readdir(dest).catch(() => [])).map((f) => join(dest, f));
    for (const path of left) await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    if (o.signal?.aborted) throw new CloneFailed("Cancelled", "cancelled");
    const message = cloneError((error as Error).message, name);
    throw new CloneFailed(message, /^No access|^This server is not yet known/.test(message) ? "access" : "other");
  } finally {
    busy.delete(dest);
  }
}

// The command that lets Git ask for a sign-in, for the user's own terminal. Only for an address that means nothing special to a shell.
export const signInCommand = (url: string): string | undefined => {
  const plain = url.replace(/^(https?:\/\/)[^/@]*@/, "$1"); // never a password on the screen
  return /^[\w.:/@~+-]+$/.test(plain) ? `git ls-remote ${plain}` : undefined;
};

export interface CloneTools {
  clone: typeof cloneRepo;
  status: () => Promise<GitHubStatus>;
  as: (account: string) => Run;
}

// What *Clone* does: with the account of a repository from the list, or with a URL. A URL first goes with the access Git already has;
// when that fails on github.com, with each account that can open it. The answer says which step is left for the user.
export async function cloneProject(input: string, parent: string, o: CloneOptions = {}, tools: CloneTools = { clone: cloneRepo, status: readGitHubStatus, as: ghAs }): Promise<CloneResult> {
  try {
    const url = repoUrl(input);
    try {
      return { state: "done", path: await tools.clone(url, parent, o) };
    } catch (error) {
      if (!(error instanceof CloneFailed) || error.kind !== "access") throw error;
      const repo = githubRepo(url);
      if (!repo) return error.message.startsWith("No access") ? { state: "host", command: signInCommand(url) } : { state: "failed", message: error.message };
      if (o.account) return { state: "account", accounts: [o.account] };
      const status = await tools.status();
      if (status.state === "offline") return { state: "failed", message: "GitHub is not reachable. Check your internet connection." };
      const owner = repo.split("/")[0].toLowerCase();
      const accounts = status.state === "ready" ? status.accounts.filter((a) => a.ok).sort((a, b) => Number(b.login.toLowerCase() === owner) - Number(a.login.toLowerCase() === owner) || Number(b.active) - Number(a.active)) : [];
      if (!accounts.length) return { state: "signin" };
      for (const { login } of accounts) {
        if (o.signal?.aborted) return { state: "cancelled" };
        const opens = await tools.as(login)(["api", `repos/${repo}`, "--jq", ".full_name"], homedir()).then(() => true, () => false);
        if (opens) return { state: "done", path: await tools.clone(`https://github.com/${repo}.git`, parent, { ...o, account: login }) };
      }
      return { state: "account", accounts: accounts.map((a) => a.login) };
    }
  } catch (error) {
    if (o.signal?.aborted || (error instanceof CloneFailed && error.kind === "cancelled")) return { state: "cancelled" };
    return { state: "failed", message: (error as Error).message };
  }
}
