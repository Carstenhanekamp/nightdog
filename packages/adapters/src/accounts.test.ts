import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { GitHubStatus, SignInStep } from "@nightdog/protocol";
import { ghAsset, localRepos, readRepos, signInGitHub, type SignInTools } from "./accounts.ts";
import type { Run } from "./gh.ts";
import { installBinary } from "./tools.ts";

const ready = (active: string, ...others: string[]): GitHubStatus => ({ state: "ready", accounts: [active, ...others].map((login, i) => ({ login, active: i === 0, ok: true })) });

// A stand-in for `gh auth login --web`: prints to stderr like the real one, then does `then`.
const child = (print: string, then: string) => () => spawn(process.execPath, ["-e", `process.stderr.write(${JSON.stringify(print)}); ${then}`], { stdio: ["ignore", "pipe", "pipe"] });
const page = (url = "https://github.com/login/device") => `\n! First copy your one-time code: 7F3K-92QD\nOpen this URL to continue in your web browser: ${url}\n`;
const later = (code: string, ms = 50) => `setTimeout(() => { ${code} }, ${ms})`;

function tools(login: SignInTools["login"], states: GitHubStatus[]) {
  const calls: string[] = [];
  const t: SignInTools = {
    login,
    status: async () => (states.length > 1 ? states.shift()! : states[0]),
    install: async () => void calls.push("install"),
    run: async (args) => (calls.push(args.join(" ")), ""),
    copy: async () => true,
  };
  return { t, calls };
}
const go = async (t: SignInTools, signal = new AbortController().signal) => {
  const steps: SignInStep[] = [];
  return { result: await signInGitHub((s) => steps.push(s), signal, t), steps };
};
const code: SignInStep = { state: "code", code: "7F3K-92QD", url: "https://github.com/login/device", copied: true };

describe("signing in to GitHub", () => {
  it("passes on the code and the page, and is done when gh is", async () => {
    const { t, calls } = tools(child(page(), later("process.exit(0)", 300)), [ready("noor-dev")]);
    t.status = (() => {
      let n = 0;
      return async () => (n++ ? ready("noor-dev") : { state: "ready", accounts: [] });
    })();
    expect(await go(t)).toEqual({ result: { state: "done", login: "noor-dev" }, steps: [code] });
    expect(calls).toEqual([]); // nothing to switch back
  });

  it("reads the code of a gh that copies it itself", async () => {
    const { t } = tools(child("! One-time code (7F3K-92QD) copied to clipboard\nOpen this URL to continue in your web browser: https://github.com/login/device\n", later("process.exit(0)", 300)), [ready("noor-dev")]);
    expect((await go(t)).steps).toEqual([code]);
  });

  it("puts the account back that was active", async () => {
    const { t, calls } = tools(child(page(), later("process.exit(0)", 300)), [ready("noor-dev"), ready("noor-work", "noor-dev")]);
    expect((await go(t)).result).toEqual({ state: "done", login: "noor-work" });
    expect(calls).toEqual(["auth switch --hostname github.com --user noor-dev"]);
  });

  it("installs gh first when it is missing, and says so when it is too old", async () => {
    const missing = tools(child(page(), later("process.exit(0)", 300)), [{ state: "missing" }, { state: "ready", accounts: [] }, ready("noor-dev")]);
    expect((await go(missing.t)).steps).toEqual([{ state: "installing" }, code]);
    expect(missing.calls).toEqual(["install"]);
    const old = tools(child(page(), ""), [{ state: "old", version: "2.30.0" }]);
    expect((await go(old.t)).result).toMatchObject({ state: "failed", message: expect.stringContaining("2.40") });
  });

  it("never opens another page than GitHub's", async () => {
    for (const url of ["https://github.com.evil.example/login/device", "http://github.com/login/device", "https://github.com/login/device?next=x"]) {
      const { t } = tools(child(page(url), later("", 10_000)), [ready("noor-dev")]);
      expect(await go(t), url).toMatchObject({ result: { state: "failed" }, steps: [] });
    }
  });

  it("tells expired, refused and no connection apart", async () => {
    const end = (words: string) => later(`process.stderr.write(${JSON.stringify(`\nfailed to authenticate via web browser: ${words}\n`)}, () => process.exit(1))`, 200);
    const run = async (login: SignInTools["login"]) => (await go(tools(login, [ready("noor-dev")]).t)).result;
    expect(await run(child(page(), end("context deadline exceeded")))).toEqual({ state: "expired" });
    expect(await run(child(page(), end("This 'device_code' has expired. (expired_token)")))).toEqual({ state: "expired" });
    expect(await run(child(page(), end("access_denied")))).toEqual({ state: "failed", message: "The request was cancelled on GitHub." });
    expect(await run(child("", end('Post "https://github.com/login/device/code": dial tcp: lookup github.com: no such host')))).toMatchObject({ state: "failed", message: expect.stringContaining("not reachable") });
    expect(await run(child("", end("HTTP 415")))).toEqual({ state: "failed", message: "HTTP 415" });
  });

  it("stops gh when the user cancels", async () => {
    const stop = new AbortController();
    let started: ReturnType<SignInTools["login"]> | undefined;
    const { t } = tools(() => (started = child(page(), later("", 60_000))()), [ready("noor-dev")]);
    const result = signInGitHub(() => stop.abort(), stop.signal, t);
    expect(await result).toEqual({ state: "cancelled" });
    await new Promise<void>((r) => (started!.exitCode !== null || started!.signalCode ? r() : started!.once("exit", () => r())));
    expect(started!.killed).toBe(true);
  });
});

describe("the list", () => {
  const repo = (owner: string, name: string, more: object = {}) => ({ name, owner, private: true, language: "TypeScript", pushed_at: "2026-12-20T10:00:00Z", push: true, admin: false, ...more });
  const as = (answers: Record<string, unknown[]>, seen: string[] = []) => (who: string): Run => async (args) => {
    seen.push(`${who} ${args[1]}`);
    const page = Number(/[?&]page=(\d+)/.exec(args[1])![1]);
    const answer = answers[who]?.[page - 1];
    if (!answer) throw new Error("HTTP 502");
    return JSON.stringify(answer);
  };

  it("reads page after page until one is not full", async () => {
    const full = { count: 100, repos: Array.from({ length: 98 }, (_, i) => repo("noor-dev", `site-${i}`)) }; // two were archived
    const a = as({ "noor-dev": [full, { count: 1, repos: [repo("noor-dev", "last")] }] });
    const status = async () => ready("noor-dev");
    expect(await readRepos(1, new Map(), status, a)).toMatchObject({ more: true, failed: [] });
    const two = await readRepos(2, new Map(), status, a);
    expect(two).toMatchObject({ more: false, repos: [{ owner: "noor-dev", name: "last", account: "noor-dev", rights: 1, private: true, language: "TypeScript", pushedAt: Date.parse("2026-12-20T10:00:00Z") }] });
    expect(await readRepos(1, new Map(), status, as({ "noor-dev": [{ count: 0, repos: [] }] }))).toEqual({ repos: [], more: false, failed: [] });
  });

  it("reads each account, skips one that is signed out and names one that fails", async () => {
    const seen: string[] = [];
    const three: GitHubStatus = { state: "ready", accounts: [{ login: "noor-dev", active: true, ok: true }, { login: "noor-work", active: false, ok: true }, { login: "noor-old", active: false, ok: false }] };
    const one = { count: 1, repos: [repo("noor-dev", "Portfolio", { language: null, admin: true })] };
    const answer = await readRepos(1, new Map([["noor-dev/portfolio", "/code/portfolio"]]), async () => three, as({ "noor-dev": [one] }, seen));
    expect(answer).toEqual({ more: false, failed: ["noor-work"], repos: [expect.objectContaining({ name: "Portfolio", rights: 2, path: "/code/portfolio" })] });
    expect(answer.repos[0]).not.toHaveProperty("language");
    expect(seen.some((s) => s.startsWith("noor-old"))).toBe(false);
    await expect(readRepos(1, new Map(), async () => ready("noor-dev"), as({}))).rejects.toThrow("not reachable");
  });
});

describe("repositories that are already here", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-local-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const make = (path: string, origin: string, complete = true) => {
    mkdirSync(path, { recursive: true });
    execFileSync("git", ["init", "-q", path]);
    execFileSync("git", ["-C", path, "remote", "add", "origin", origin]);
    if (complete) writeFileSync(join(path, ".git", "index"), "");
  };

  it("finds them in the projects folder and in recent projects, an app in a subfolder too", async () => {
    const parent = join(dir, "projects");
    make(join(parent, "bakery-site"), "git@github.com:Noor-Dev/Bakery-Site.git");
    make(join(parent, "elsewhere"), "https://gitlab.com/noor-dev/elsewhere.git");
    make(join(parent, "broken-off"), "https://github.com/noor-dev/broken-off.git", false);
    mkdirSync(join(parent, "no-git"));
    const mono = join(dir, "old place", "shop");
    make(mono, "https://github.com/harbour-studio/shop");
    const app = join(mono, "apps", "web");
    mkdirSync(app, { recursive: true });
    const found = await localRepos(parent, [app, "relative", join(dir, "gone")]);
    expect([...found]).toEqual([["harbour-studio/shop", app], ["noor-dev/bakery-site", join(parent, "bakery-site")]]);
    expect((await localRepos(join(dir, "not there"), [])).size).toBe(0);
  });
});

describe("installing gh", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-tools-"));
  const before = process.env.NIGHTDOG_TOOLS_DIR;
  afterAll(() => {
    if (before === undefined) delete process.env.NIGHTDOG_TOOLS_DIR;
    else process.env.NIGHTDOG_TOOLS_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  });

  it("knows a file for every system, and takes the program out of its folder", async () => {
    for (const p of ["darwin", "linux", "win32"] as const) for (const a of ["arm64", "x64"] as const) expect(ghAsset(p, a)?.sha256, `${p}-${a}`).toMatch(/^[0-9a-f]{64}$/);
    expect(ghAsset("darwin", "arm64")).toMatchObject({ url: expect.stringMatching(/^https:\/\/github\.com\/cli\/cli\/releases\/download\/v[\d.]+\/gh_[\d.]+_macOS_arm64\.zip$/), member: expect.stringMatching(/^gh_[\d.]+_macOS_arm64\/bin\/gh$/) });
    expect(ghAsset("win32", "x64")?.member).toBe("bin/gh.exe");
    expect(ghAsset("freebsd")).toBeUndefined();

    process.env.NIGHTDOG_TOOLS_DIR = join(dir, "tools");
    const name = process.platform === "win32" ? "gh.exe" : "gh";
    const member = `gh_1_test/bin/${name}`;
    const file = join(dir, ...member.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "the program");
    execFileSync(process.platform === "win32" ? join(process.env.SystemRoot!, "System32", "tar.exe") : "tar", ["-czf", join(dir, "gh.tar.gz"), "-C", dir, "gh_1_test"]);
    const bytes = await readFile(join(dir, "gh.tar.gz"));
    const fetch = (async () => new Response(new Uint8Array(bytes))) as typeof globalThis.fetch;
    const asset = { url: "https://example.org/gh.tar.gz", sha256: createHash("sha256").update(bytes).digest("hex"), archive: true, member };
    await expect(installBinary("gh", { ...asset, sha256: "0".repeat(64) }, { fetch })).rejects.toThrow("checksum");
    expect(existsSync(join(dir, "tools", "bin", name))).toBe(false);
    await installBinary("gh", asset, { fetch });
    expect(await readFile(join(dir, "tools", "bin", basename(member)), "utf8")).toBe("the program");
  });
});
