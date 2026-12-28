import type { GitHubStatus, Repo, RepoPage, SignInResult, SignInStep } from "@nightdog/protocol";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { forgetAccounts, ghAs, ghPath, githubRepo, ghStored, isAccount, readGitHubStatus, storedEnv, type Run } from "./gh.ts";
import { installBinary, tooLong, type Asset } from "./tools.ts";

// *Continue with GitHub* and the list of repositories (plan 0086, decision 0129).

// A fixed version with the SHA-256 from the release's checksum file (decision 0034). MIT.
const GH = "2.108.0";
const GH_ASSETS: Record<string, [string, string]> = {
  "darwin-arm64": ["macOS_arm64.zip", "1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509"],
  "darwin-x64": ["macOS_amd64.zip", "6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4"],
  "linux-arm64": ["linux_arm64.tar.gz", "46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02"],
  "linux-x64": ["linux_amd64.tar.gz", "09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e"],
  "win32-arm64": ["windows_arm64.zip", "b5c83ab9c836e89ebbe779902495565903b9eddf98688c7bf4af8898693c087e"],
  "win32-x64": ["windows_amd64.zip", "fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7"],
};
export function ghAsset(platform = process.platform, arch = process.arch): Asset | undefined {
  const a = GH_ASSETS[`${platform}-${arch}`];
  if (!a) return undefined;
  const folder = `gh_${GH}_${a[0].replace(/\.(zip|tar\.gz)$/, "")}`;
  return { url: `https://github.com/cli/cli/releases/download/v${GH}/gh_${GH}_${a[0]}`, sha256: a[1], archive: true, member: platform === "win32" ? "bin/gh.exe" : `${folder}/bin/gh` };
}

const installGh = async (signal: AbortSignal) => {
  const asset = ghAsset();
  if (!asset) throw new Error(`GitHub CLI is not available for ${process.platform} on ${process.arch}`);
  await installBinary("gh", asset, { signal });
};

const DEVICE = "https://github.com/login/device";
const CODE = /one-time code[: (]+([A-Z0-9]{4}-[A-Z0-9]{4})\b/i; // in brackets when the user let gh copy the code itself
const OPEN = /Open this URL to continue in your web browser: (\S+)/;
const ANSI = /\x1b\[[0-9;]*m/g;

// Children that must not outlive the sidecar: a sign-in waits up to 15 minutes for the browser.
const children = new Set<ChildProcess>();
process.on("exit", () => children.forEach((c) => c.kill()));

// The code on the clipboard, with the tool the system has for it. The app's own webview may only copy right after a click.
const COPY: Partial<Record<NodeJS.Platform, [string, string[]][]>> = {
  darwin: [["/usr/bin/pbcopy", []]],
  win32: [[join(process.env.SystemRoot ?? "C:\\Windows", "System32", "clip.exe"), []]],
  linux: [["wl-copy", []], ["xclip", ["-selection", "clipboard"]]],
};
async function copyText(text: string): Promise<boolean> {
  for (const [bin, args] of COPY[process.platform] ?? []) {
    const done = await new Promise<boolean>((resolve) => {
      const child = spawn(bin, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, timeout: 3000 });
      child.on("error", () => resolve(false));
      child.on("exit", (code) => resolve(code === 0));
      child.stdin.on("error", () => {});
      child.stdin.end(text);
    });
    if (done) return true;
  }
  return false;
}

export interface SignInTools {
  status: () => Promise<GitHubStatus>;
  install: (signal: AbortSignal) => Promise<void>;
  login: () => ChildProcess;
  run: Run;
  copy: (text: string) => Promise<boolean>;
}
const live: SignInTools = {
  status: readGitHubStatus,
  install: installGh,
  login: () => spawn(ghPath()!, ["auth", "login", "--hostname", "github.com", "--web"], { cwd: homedir(), env: { ...storedEnv(), NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }),
  run: ghStored,
  copy: copyText,
};

// Runs gh's own sign-in in the background and passes on its one-time code. gh keeps the token; Nightdog never sees it here.
// Without --git-protocol: that would change the user's setting for every account.
export async function signInGitHub(on: (step: SignInStep) => void, signal: AbortSignal, tools: SignInTools = live): Promise<SignInResult> {
  try {
    let before = await tools.status();
    if (before.state === "missing") {
      on({ state: "installing" });
      await tools.install(signal);
      before = await tools.status();
    }
    if (signal.aborted) return { state: "cancelled" };
    if (before.state === "old") return { state: "failed", message: `GitHub CLI ${before.version} on this computer is too old. Update it to 2.40 or newer, then try again.` };
    const result = await login(on, signal, tools);
    if (result.state !== "done") return result;
    forgetAccounts();
    const after = await tools.status();
    if (after.state !== "ready") return result;
    const now = after.accounts.find((a) => a.active)?.login;
    // gh makes the new account the active one. The user's terminal should not change because of a click here.
    const was = before.state === "ready" ? before.accounts.find((a) => a.active)?.login : undefined;
    if (was && now && was !== now && isAccount(was)) await tools.run(["auth", "switch", "--hostname", "github.com", "--user", was], homedir()).catch(() => {});
    return { state: "done", login: now };
  } catch (error) {
    if (signal.aborted) return { state: "cancelled" };
    return { state: "failed", message: tooLong((error as Error).message, 200) };
  }
}

const login = (on: (step: SignInStep) => void, signal: AbortSignal, tools: SignInTools) =>
  new Promise<SignInResult>((resolve) => {
    const child = tools.login();
    children.add(child);
    let text = "";
    let shown = false;
    const end = (result: SignInResult) => {
      children.delete(child);
      signal.removeEventListener("abort", stop);
      child.kill();
      resolve(result);
    };
    const stop = () => end({ state: "cancelled" });
    signal.addEventListener("abort", stop, { once: true });
    const read = (chunk: Buffer) => {
      text = (text + String(chunk)).slice(-20_000);
      if (shown) return;
      const plain = text.replace(ANSI, "");
      const [code, url] = [CODE.exec(plain)?.[1], OPEN.exec(plain)?.[1]];
      if (!code || !url || !/\n/.test(plain.slice(plain.indexOf(url)))) return; // not until the whole address is there
      shown = true;
      // Only GitHub's own page is ever opened, whatever gh prints.
      if (url !== DEVICE) return end({ state: "failed", message: "GitHub CLI asked for another page than github.com/login/device. Nothing was opened." });
      void tools.copy(code).then((copied) => children.has(child) && on({ state: "code", code, url, copied }));
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("error", (e) => end({ state: "failed", message: tooLong(e.message, 200) }));
    child.on("close", (exit) => {
      if (exit === 0) return end({ state: "done" });
      const said = text.replace(ANSI, "").trim().split("\n").pop() ?? "";
      if (shown && /expired|deadline|timed out/i.test(said)) return end({ state: "expired" });
      if (/access_denied/i.test(said)) return end({ state: "failed", message: "The request was cancelled on GitHub." });
      if (/dial tcp|no such host|lookup |connect: |timeout|deadline/i.test(said)) return end({ state: "failed", message: "GitHub is not reachable. Check your internet connection." });
      end({ state: "failed", message: tooLong(said.replace(/^failed to authenticate via web browser: /, "") || "Signing in did not work.", 200) });
    });
  });

const PER_PAGE = 100;
export const MAX_REPO_PAGES = 10;
// jq in gh keeps the answer small; count comes before archived ones are left out, so a full page still means there is more.
const FIELDS = "{count: length, repos: [.[] | select(.archived | not) | {name, owner: .owner.login, private, language, pushed_at, push: .permissions.push, admin: .permissions.admin}]}";
type Row = { name: string; owner: string; private: boolean; language?: string | null; pushed_at?: string | null; push?: boolean; admin?: boolean };

// One page of what every signed-in account can open, newest work first. The screen merges the pages.
export async function readRepos(page: number, where: Map<string, string>, status: () => Promise<GitHubStatus> = readGitHubStatus, as: (account: string) => Run = ghAs): Promise<RepoPage> {
  const s = await status();
  if (s.state !== "ready") throw new Error(s.state === "offline" ? "GitHub is not reachable" : "Not signed in to GitHub");
  const accounts = s.accounts.filter((a) => a.ok).map((a) => a.login);
  const failed: string[] = [];
  let more = false;
  const lists = await Promise.all(
    accounts.map(async (account): Promise<Repo[]> => {
      try {
        const out = JSON.parse(await as(account)(["api", `user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=${PER_PAGE}&page=${page}`, "--jq", FIELDS], homedir())) as { count: number; repos: Row[] };
        if (out.count === PER_PAGE && page < MAX_REPO_PAGES) more = true;
        return out.repos.map((r) => ({
          owner: r.owner,
          name: r.name,
          private: r.private,
          ...(r.language && { language: r.language }),
          ...(r.pushed_at && { pushedAt: Date.parse(r.pushed_at) }),
          account,
          rights: r.admin ? 2 : r.push ? 1 : 0,
          ...(where.has(`${r.owner}/${r.name}`.toLowerCase()) && { path: where.get(`${r.owner}/${r.name}`.toLowerCase()) }),
        }));
      } catch {
        failed.push(account);
        return [];
      }
    }),
  );
  if (accounts.length && failed.length === accounts.length) throw new Error("GitHub is not reachable");
  return { repos: lists.flat(), more, failed };
}

// The address of origin, read from .git/config itself: starting git for every folder in a projects folder takes seconds on Windows.
// A clone that was broken off has no index yet, and does not count.
export async function originOf(folder: string): Promise<string | undefined> {
  if (!existsSync(join(folder, ".git", "index"))) return undefined;
  const text = await readFile(join(folder, ".git", "config"), "utf8").catch(() => "");
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inside = /^\s*\[remote "origin"\]/.test(line);
    const m = inside && /^\s*url\s*=\s*(.+?)\s*$/.exec(line);
    if (m) return m[1];
  }
}

// Repositories that are already on this computer: "owner/name" in lower case, to the folder that opens. Recent projects first; a recent
// project can be an app inside its repository, and then that app is what opens.
export async function localRepos(parent: string, recent: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const add = (url: string | undefined, path: string) => {
    const repo = githubRepo(url)?.toLowerCase();
    if (repo && !found.has(repo)) found.set(repo, path);
  };
  for (const path of recent.filter((p) => isAbsolute(p))) {
    for (let at = path; ; at = dirname(at)) {
      const url = await originOf(at);
      if (url) add(url, path);
      if (url || dirname(at) === at) break;
    }
  }
  const folders = await readdir(parent, { withFileTypes: true }).catch(() => []);
  const urls = await Promise.all(folders.filter((f) => f.isDirectory()).map(async (f) => [await originOf(join(parent, f.name)), join(parent, f.name)] as const));
  for (const [url, path] of urls) add(url, path);
  return found;
}
