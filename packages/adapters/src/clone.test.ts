import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { GitHubStatus } from "@nightdog/protocol";
import { accountConfig, accountHelper, CloneFailed, cloneProject, cloneRepo, progressOf, signInCommand, type CloneTools } from "./clone.ts";
import type { Run } from "./gh.ts";

// Git settings of this test only, from before clone.ts reads the environment: they send github.com to a folder on this computer.
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "nightdog-clone2-"));
  process.env.GIT_CONFIG_GLOBAL = path.join(made, "gitconfig");
  return made;
});
writeFileSync(join(dir, "gitconfig"), `[url "${pathToFileURL(dir).href}/"]\n\tinsteadOf = https://github.com/\n`);
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString();
const folder = (...name: string[]) => (mkdirSync(join(dir, ...name), { recursive: true }), join(dir, ...name));

// Two bare repositories with the same name and another owner stand in for GitHub.
const work = folder("work");
git(work, "init", "-q", "-b", "main");
writeFileSync(join(work, "package.json"), '{"name":"website"}');
git(work, "add", ".");
git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first");
for (const owner of ["noor-dev", "Harbour-Studio"]) git(folder(owner), "clone", "-q", "--bare", work, "website.git");
const url = (owner: string) => `https://github.com/${owner}/website.git`;

describe("the folder of a clone", () => {
  it("puts the owner behind the name when another repository has it, and does not clone the same one twice", async () => {
    const parent = folder("same");
    expect(await cloneRepo(url("noor-dev"), parent)).toBe(join(parent, "website"));
    expect(await cloneRepo(url("Harbour-Studio"), parent)).toBe(join(parent, "website-harbour-studio"));
    writeFileSync(join(parent, "website", "mine.txt"), "x");
    expect(await cloneRepo(url("noor-dev"), parent)).toBe(join(parent, "website")); // opens what is there
    expect(await cloneRepo(url("Harbour-Studio"), parent)).toBe(join(parent, "website-harbour-studio"));
    expect(readFileSync(join(parent, "website", "mine.txt"), "utf8")).toBe("x");
  });

  it("uses an empty folder, and touches nothing when both names are taken", async () => {
    const parent = folder("taken");
    mkdirSync(join(parent, "website"));
    expect(await cloneRepo(url("noor-dev"), parent)).toBe(join(parent, "website"));
    const full = folder("full");
    for (const name of ["website", "website-noor-dev"]) writeFileSync(join(folder("full", name), "mine.txt"), "x");
    await expect(cloneRepo(url("noor-dev"), full)).rejects.toThrow("The folder website already exists");
    expect(readdirSync(join(full, "website"))).toEqual(["mine.txt"]);
    await expect(cloneRepo(url("noor-dev"), join(dir, "not there"))).rejects.toThrow("does not exist");
  });
});

describe("progress and cancel", () => {
  it("reads git's own words", () => {
    expect(progressOf("Receiving objects:  50% (5/10), 1.2 MiB | 3 MiB/s")).toBe(45);
    expect(progressOf("remote: Resolving deltas: 100% (3/3)")).toBe(100);
    expect(progressOf("remote: Counting objects:  50% (5/10)")).toBeUndefined();
  });

  it("goes up", async () => {
    const seen: number[] = [];
    await cloneRepo(url("noor-dev"), folder("progress"), { onProgress: (p) => seen.push(p) });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("stops git and removes only what it made", async () => {
    const server = createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1"); // answers nothing; on Windows a stopped git breaks the connection off
    await new Promise((r) => server.once("listening", r));
    const slow = `http://127.0.0.1:${(server.address() as { port: number }).port}/noor-dev/website.git`;
    const parent = folder("cancel");
    writeFileSync(join(folder("cancel", "other"), "mine.txt"), "x");
    mkdirSync(join(parent, "website")); // an empty folder of the user stays
    for (const kept of [true, false]) {
      const stop = new AbortController();
      const running = cloneProject(slow, parent, { signal: stop.signal });
      setTimeout(() => stop.abort(), 400);
      expect(await running).toEqual({ state: "cancelled" });
      expect(existsSync(join(parent, "website"))).toBe(kept);
      if (kept) {
        expect(readdirSync(join(parent, "website"))).toEqual([]);
        rmSync(join(parent, "website"), { recursive: true });
      }
    }
    expect(readdirSync(join(parent, "other"))).toEqual(["mine.txt"]);
    server.close();
  });
});

describe("the account of a clone", () => {
  // A path with a space, as in C:\Program Files. Git runs this in its own sh, also on Windows.
  const bin = folder("git hub's cli");
  const gh = join(bin, process.platform === "win32" ? "gh.exe" : "gh");
  const script = join(bin, "gh-script");
  writeFileSync(script, '#!/bin/sh\n[ "$*" = "auth token --hostname github.com --user noor-work" ] && [ -z "$GH_TOKEN" ] && echo made-up-token\n');
  writeFileSync(gh, "");
  for (const f of [gh, script]) chmodSync(f, 0o755);

  const fill = (host: string) => {
    const config = accountConfig(script, "noor-work").filter((c) => c !== "--config").flatMap((c) => ["-c", c]);
    return execFileSync("git", ["-c", "credential.helper=", ...config, "credential", "fill"], { cwd: dir, input: `protocol=https\nhost=${host}\n\n`, stdio: "pipe", env: { ...process.env, GH_TOKEN: "another", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "" } }).toString();
  };

  it("asks gh for the token of that account, for github.com only", () => {
    expect(fill("github.com")).toMatch(/username=noor-work\r?\npassword=made-up-token/);
    expect(() => fill("gitlab.com")).toThrow();
  });

  it("refuses a name that means something to a shell", () => {
    for (const bad of ["a; touch x", "$(x)", "`x`", "", "-x"]) expect(() => accountHelper(gh, bad), bad).toThrow("Not a GitHub account");
  });

  it("is noted in that clone only, without a token", async () => {
    const path = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${path}`;
    try {
      const dest = await cloneRepo(url("noor-dev"), folder("noted"), { account: "noor-work" });
      const config = readFileSync(join(dest, ".git", "config"), "utf8");
      expect(git(dest, "config", "--local", "nightdog.githubAccount").trim()).toBe("noor-work");
      expect(config).toContain("--user noor-work");
      expect(config).not.toContain("made-up-token");
      expect(git(await cloneRepo(url("noor-dev"), folder("plain")), "config", "--local", "--list")).not.toMatch(/nightdog\.|credential/i);
    } finally {
      process.env.PATH = path;
    }
  });
});

describe("what Clone answers", () => {
  const noAccess = new CloneFailed("No access to this repository.", "access");
  const ready = (...accounts: { login: string; ok?: boolean }[]): GitHubStatus => ({ state: "ready", accounts: accounts.map((a, i) => ({ login: a.login, active: i === 0, ok: a.ok ?? true })) });
  // own: what the access of git itself opens. can: the accounts that can open it.
  const tools = (o: { own?: boolean; can?: string[]; status?: GitHubStatus }) => {
    const calls: string[] = [];
    const t: CloneTools = {
      clone: async (address, _parent, c) => {
        calls.push(`${address} ${c?.account ?? "own"}`);
        if (!c?.account && !o.own) throw noAccess;
        return "/code/x";
      },
      status: async () => (calls.push("status"), o.status ?? ready()),
      as: (who): Run => async () => (o.can?.includes(who) ? "ok" : Promise.reject(new Error("HTTP 404"))),
    };
    return { t, calls };
  };
  const github = "https://github.com/harbour-studio/booking-app";

  it("uses the access git has already, without looking at gh", async () => {
    const { t, calls } = tools({ own: true });
    expect(await cloneProject("git@github.com:harbour-studio/booking-app.git", "/code", {}, t)).toEqual({ state: "done", path: "/code/x" });
    expect(calls).toEqual(["git@github.com:harbour-studio/booking-app.git own"]);
  });

  it("asks to sign in when nobody is", async () => {
    expect(await cloneProject(github, "/code", {}, tools({}).t)).toEqual({ state: "signin" });
    expect(await cloneProject(github, "/code", {}, tools({ status: { state: "missing" } }).t)).toEqual({ state: "signin" });
    expect(await cloneProject(github, "/code", {}, tools({ status: ready({ login: "noor-dev", ok: false }) }).t)).toEqual({ state: "signin" });
    expect(await cloneProject(github, "/code", {}, tools({ status: { state: "offline" } }).t)).toMatchObject({ state: "failed" });
  });

  it("finds the account that can open it, or names the ones that cannot", async () => {
    const two = ready({ login: "noor-dev" }, { login: "noor-work" });
    const found = tools({ status: two, can: ["noor-work"] });
    expect(await cloneProject(github, "/code", {}, found.t)).toEqual({ state: "done", path: "/code/x" });
    expect(found.calls.at(-1)).toBe(`${github}.git noor-work`);
    expect(await cloneProject(github, "/code", {}, tools({ status: two }).t)).toEqual({ state: "account", accounts: ["noor-dev", "noor-work"] });
  });

  it("gives a command for another host, never with a password or something for the shell", async () => {
    expect(await cloneProject("https://noor:secret@gitlab.com/noor/site.git", "/code", {}, tools({}).t)).toEqual({ state: "host", command: "git ls-remote https://gitlab.com/noor/site.git" });
    expect(signInCommand("https://gitlab.com/noor/$(x)")).toBeUndefined();
    expect(await cloneProject("nonsense", "/code", {}, tools({}).t)).toMatchObject({ state: "failed", message: expect.stringContaining("Not a valid") });
  });
});
