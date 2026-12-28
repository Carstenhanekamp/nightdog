import type { GitHubAccount, GitHubStatus } from "@nightdog/protocol";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { remoteName } from "./git.ts";
import { toolsDir } from "./tools.ts";

// Starting GitHub's own CLI, as the right account (plan 0086, decision 0129).

export type Run = (args: string[], cwd: string) => Promise<string>;

// A GUI app on macOS does not get the shell's PATH, so also look where Homebrew and the installers put tools.
// shortcut: on Windows only .exe is found; npm's .cmd shims need a shell, add that when Codex via npm must work there.
export const findBin = (name: string, extra: string[] = []) =>
  [...(process.env.PATH ?? "").split(delimiter), ...extra, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/snap/bin", join(homedir(), ".local", "bin")]
    .filter(Boolean) // an empty entry would mean the current folder
    .map((dir) => join(dir, process.platform === "win32" ? `${name}.exe` : name))
    .find((p) => existsSync(p));

// The user's own install, else the one *Continue with GitHub* puts in Nightdog's tools folder (plan 0086).
export const ghPath = () => {
  const own = join(toolsDir(), "bin", process.platform === "win32" ? "gh.exe" : "gh");
  return findBin("gh", [join(process.env.ProgramFiles ?? "C:\\Program Files", "GitHub CLI")]) ?? (existsSync(own) ? own : undefined);
};

// gh sends usage data unless it is told not to; Nightdog's own calls never do.
const quiet = { GH_TELEMETRY: "false", GH_NO_UPDATE_NOTIFIER: "1", GH_PROMPT_DISABLED: "1" };
// For the accounts gh keeps itself: a token in the environment would hide them.
export const storedEnv = (): NodeJS.ProcessEnv => {
  const { GH_TOKEN: _, GITHUB_TOKEN: __, ...env } = process.env;
  return { ...env, ...quiet };
};

const exec = promisify(execFile);
const start = async (args: string[], cwd: string, env: NodeJS.ProcessEnv, timeout = 20_000) => {
  const gh = ghPath();
  if (!gh) throw new GhMissing();
  return (await exec(gh, args, { cwd, env, maxBuffer: 16 * 1024 * 1024, timeout, windowsHide: true })).stdout;
};

// gh as it is in the user's terminal: with the active account.
const ghActive: Run = (args, cwd) => start(args, cwd, { ...process.env, ...quiet });
export const ghStored: Run = (args, cwd) => start(args, cwd, storedEnv());

export const isAccount = (name: string) => /^[A-Za-z0-9][\w-]*$/.test(name);

// gh as one account, also when another one is active. The token is asked for each call: it can expire, and gh renews it.
// No short timeout there: ending gh while it renews a token can lose the sign-in.
export const ghAs = (account: string): Run => async (args, cwd) => {
  if (!isAccount(account)) throw new SignedOut(account);
  const token = await start(["auth", "token", "--hostname", "github.com", "--user", account], homedir(), storedEnv(), 0).catch((e) => {
    throw e instanceof GhMissing ? e : new SignedOut(account);
  });
  return start(args, cwd, { ...storedEnv(), GH_TOKEN: token.trim() });
};

// Which account a project belongs to (plan 0086): noted by the clone in its own .git/config, which never leaves this computer.
export const ACCOUNT_KEY = "nightdog.githubAccount";
const noted = new Map<string, { at: number; name: Promise<string | undefined> }>();
function notedAccount(cwd: string): Promise<string | undefined> {
  const hit = noted.get(cwd);
  if (hit && Date.now() - hit.at < 60_000) return hit.name;
  const name = exec("git", ["config", "--local", "--get", ACCOUNT_KEY], { cwd, windowsHide: true }).then((r) => r.stdout.trim() || undefined, () => undefined);
  noted.set(cwd, { at: Date.now(), name });
  return name;
}

const NO_ACCESS = /HTTP 40[134]|could not resolve to a repository|not found|must have (push|admin)|not accessible|permission/i;

// Every call to GitHub for a project. Without a noted account (the project was opened as a folder) the active one goes first. Only when that
// one has no access is another looked for: a call that was refused changed nothing, so doing it again is safe.
export const projectRun = (o: { noted: (cwd: string) => Promise<string | undefined>; active: Run; as: (account: string) => Run; other: (cwd: string) => Promise<string | undefined> }): Run => {
  const worked = new Map<string, { at: number; account: string }>(); // the account that was found, so the active one is not asked in vain each time
  return async (args, cwd) => {
    const account = await o.noted(cwd);
    if (account) return o.as(account)(args, cwd);
    const known = worked.get(cwd);
    if (known && Date.now() - known.at < 10 * 60_000)
      try {
        return await o.as(known.account)(args, cwd);
      } catch (error) {
        if (!(error instanceof SignedOut)) throw error;
        worked.delete(cwd);
      }
    try {
      return await o.active(args, cwd);
    } catch (error) {
      if (error instanceof GhMissing || !NO_ACCESS.test(String((error as { stderr?: string }).stderr ?? (error as Error).message))) throw error;
      const other = await o.other(cwd).catch(() => undefined);
      if (!other) throw error;
      const out = await o.as(other)(args, cwd);
      worked.set(cwd, { at: Date.now(), account: other });
      return out;
    }
  };
};

export const ghRun: Run = projectRun({ noted: notedAccount, active: ghActive, as: ghAs, other: (cwd) => accountFor(cwd) });

// The words "auth" and "login" are what the screens look for to say "Not signed in to gh".
export class SignedOut extends Error {
  stderr: string;
  constructor(account: string) {
    super(`gh auth: ${account} is signed out, login again`);
    this.stderr = this.message;
  }
}

export class GhMissing extends Error {
  constructor() {
    super("GitHub CLI (gh) is not installed");
  }
}

// The accounts gh knows on github.com. gh 2.81 and newer answer in JSON; before that the same facts are in its text.
type Entry = { login: string; active: boolean; state: "ok" | "out" | "unknown"; plain: boolean };
const signedOut = (error: string) => /HTTP 401|bad credentials|refresh_expired|token .*(expired|revoked)/i.test(error);

export function accountsOf(raw: string): Entry[] {
  if (raw.trimStart().startsWith("{")) {
    type Row = { state?: string; error?: string; active?: boolean; login?: string; tokenSource?: string };
    const rows: Row[] = JSON.parse(raw).hosts?.["github.com"] ?? [];
    return rows.flatMap((r) =>
      r.login && isAccount(r.login)
        ? [{ login: r.login, active: r.active === true, state: r.state === "success" ? "ok" : r.state === "refresh_expired" || signedOut(r.error ?? "") ? "out" : "unknown", plain: !!r.tokenSource && r.tokenSource !== "keyring" }]
        : [],
    );
  }
  const list: Entry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = /(Logged in|Failed to log in|Timeout trying to log in) to github\.com account (\S+) \((.+)\)/.exec(line);
    if (m && isAccount(m[2])) list.push({ login: m[2], active: false, state: m[1] === "Logged in" ? "ok" : "unknown", plain: m[3] !== "keyring" });
    else if (list.length && /Active account: true/.test(line)) list.at(-1)!.active = true;
    else if (list.length && /- Error: /.test(line) && signedOut(line)) list.at(-1)!.state = "out";
  }
  return list;
}

// Several accounts at once came with gh 2.40.
export const isOld = (version: string) => {
  const [major, minor] = version.split(".").map(Number);
  return major < 2 || (major === 2 && minor < 40);
};

// Looks only at what is on this computer and whether GitHub still accepts it. No answer from GitHub is "offline", never "signed out".
export async function readGitHubStatus(run: Run = ghStored, as: (account: string) => Run = ghAs): Promise<GitHubStatus> {
  let version: string | undefined;
  try {
    version = /gh version (\d+\.\d+[\d.]*)/.exec(await run(["--version"], homedir()))?.[1];
  } catch (error) {
    if (error instanceof GhMissing) return { state: "missing" };
    throw error;
  }
  if (version && isOld(version)) return { state: "old", version };
  const status = (extra: string[]) => run(["auth", "status", "--hostname", "github.com", ...extra], homedir());
  // In text, gh ends with an error when one of the accounts fails, and nobody signed in is an error too.
  const said = (e: { stdout?: string; stderr?: string }) => `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
  const raw = await status(["--json", "hosts"]).catch((e) => (/unknown flag/.test(said(e)) ? status([]).catch(said) : said(e)));
  const entries = await Promise.all(
    accountsOf(raw).map(async (e): Promise<Entry> => {
      if (e.state !== "unknown") return e;
      const state = await as(e.login)(["api", "user", "--jq", ".login"], homedir()).then(() => "ok" as const, (x) => (x instanceof SignedOut || signedOut(said(x)) ? ("out" as const) : ("unknown" as const)));
      return { ...e, state };
    }),
  );
  if (entries.length && entries.every((e) => e.state === "unknown")) return { state: "offline" };
  return { state: "ready", accounts: entries.map((e): GitHubAccount => ({ login: e.login, active: e.active, ok: e.state !== "out", ...(e.plain && { plain: true }) })) };
}

// For a project without a noted account that the active account cannot read or write: the first account that can write, else one that can read.
// Kept in memory; undefined when the active one is the best there is.
const others = new Map<string, { at: number; account: Promise<string | undefined> }>();
export const forgetAccounts = () => others.clear();
export function accountFor(cwd: string, status = readGitHubStatus, as: (account: string) => Run = ghAs): Promise<string | undefined> {
  const hit = others.get(cwd);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.account;
  const account = (async () => {
    const url = await exec("git", ["remote", "get-url", "origin"], { cwd, windowsHide: true }).then((r) => r.stdout.trim(), () => undefined);
    const repo = githubRepo(url);
    const found = repo && (await status());
    if (!repo || !found || found.state !== "ready" || found.accounts.length < 2) return undefined;
    const accounts = found.accounts.filter((a) => a.ok).sort((a, b) => Number(b.active) - Number(a.active));
    const can = await Promise.all(accounts.map((a) => as(a.login)(["api", `repos/${repo}`, "--jq", ".permissions.push"], homedir()).then((out) => (out.trim() === "true" ? 2 : 1), () => 0)));
    const best = Math.max(...can);
    const pick = best ? accounts[can.indexOf(best as 0 | 1 | 2)] : undefined;
    return pick && !pick.active ? pick.login : undefined;
  })();
  others.set(cwd, { at: Date.now(), account });
  account.catch(() => others.delete(cwd));
  return account;
}

// "owner/name" of a repository on github.com.
export function githubRepo(url?: string): string | undefined {
  const m = /^(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)$/i.exec(remoteName(url) ?? "");
  return m?.[1];
}
