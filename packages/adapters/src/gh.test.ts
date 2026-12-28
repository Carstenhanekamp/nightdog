import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { accountFor, accountsOf, forgetAccounts, GhMissing, githubRepo, isAccount, isOld, projectRun, readGitHubStatus, SignedOut, type Run } from "./gh.ts";

// As gh 2.108 prints them, with made-up names.
const row = (login: string, active: boolean, more: object = {}) => ({ state: "success", active, host: "github.com", login, tokenSource: "keyring", gitProtocol: "https", ...more });
const json = (...rows: object[]) => JSON.stringify({ hosts: rows.length ? { "github.com": rows } : {} });
const offline = { state: "error", error: 'Get "https://api.github.com/": dial tcp: lookup api.github.com: no such host' };
const badToken = { state: "error", error: "HTTP 401: Bad credentials (https://api.github.com/)" };

const failure = (stderr: string) => Object.assign(new Error("Command failed"), { stderr });
const fake = (status: string, version = "2.108.0"): Run => async (args) => (args[0] === "--version" ? `gh version ${version} (2026-12-16)\n` : status);
const nobody = (): Run => async () => Promise.reject(failure("dial tcp: no such host"));

describe("the accounts gh knows", () => {
  it("reads one, two and none", async () => {
    expect(await readGitHubStatus(fake(json(row("noor-dev", true))))).toEqual({ state: "ready", accounts: [{ login: "noor-dev", active: true, ok: true }] });
    expect(await readGitHubStatus(fake(json(row("noor-dev", true), row("noor-work", false, { tokenSource: "/home/noor/.config/gh/hosts.yml" }))))).toEqual({
      state: "ready",
      accounts: [{ login: "noor-dev", active: true, ok: true }, { login: "noor-work", active: false, ok: true, plain: true }],
    });
    expect(await readGitHubStatus(fake(json()))).toEqual({ state: "ready", accounts: [] });
  });

  it("tells signed out from no connection", async () => {
    expect(await readGitHubStatus(fake(json(row("noor-dev", true), row("noor-work", false, badToken))), nobody)).toMatchObject({ state: "ready", accounts: [{ ok: true }, { login: "noor-work", ok: false }] });
    expect(await readGitHubStatus(fake(json(row("noor-dev", true, { state: "refresh_expired" }))), nobody)).toMatchObject({ accounts: [{ ok: false }] });
    expect(await readGitHubStatus(fake(json(row("noor-dev", true, offline), row("noor-work", false, offline))), nobody)).toEqual({ state: "offline" });
    // One unclear answer is asked again, and that answer counts.
    expect(await readGitHubStatus(fake(json(row("noor-dev", true, offline))), () => async () => "noor-dev\n")).toMatchObject({ state: "ready", accounts: [{ ok: true }] });
  });

  it("reads the text of a gh without --json, and names one that is missing or too old", async () => {
    const text = [
      "github.com",
      "  ✓ Logged in to github.com account noor-dev (keyring)",
      "  - Active account: true",
      "  - Git operations protocol: https",
      "",
      "  X Failed to log in to github.com account noor-work (keyring)",
      "  - Active account: false",
      "  - The token in keyring is invalid.",
    ].join("\n");
    expect(accountsOf(text)).toEqual([
      { login: "noor-dev", active: true, state: "ok", plain: false },
      { login: "noor-work", active: false, state: "unknown", plain: false },
    ]);
    const old: Run = async (args) => {
      if (args[0] === "--version") return "gh version 2.60.0 (2024-10-22)";
      throw failure(args.includes("--json") ? "unknown flag: --json" : text); // text comes with an error too, as one account fails
    };
    expect(await readGitHubStatus(old, () => async () => Promise.reject(new SignedOut("noor-work")))).toMatchObject({ state: "ready", accounts: [{ ok: true }, { ok: false }] });
    expect(await readGitHubStatus(fake("", "2.39.2"))).toEqual({ state: "old", version: "2.39.2" });
    expect([isOld("1.14.0"), isOld("2.40.0"), isOld("3.0.0")]).toEqual([true, false, false]);
    expect(await readGitHubStatus(async () => Promise.reject(new GhMissing()))).toEqual({ state: "missing" });
  });

  it("accepts only names GitHub itself gives", () => {
    expect(["noor-dev", "noor_corp", "a1"].map(isAccount)).toEqual([true, true, true]);
    expect(["", "-x", "a b", "a;rm", "$(x)", "a'b", "a\nb"].map(isAccount)).toEqual(Array(7).fill(false));
    expect(githubRepo("git@github.com:harbour-studio/booking-app.git")).toBe("harbour-studio/booking-app");
    expect(githubRepo("https://gitlab.com/harbour-studio/booking-app")).toBeUndefined();
  });
});

describe("a call for a project goes with the right account", () => {
  const setup = (o: { noted?: string; active?: string; can: string[]; other?: string; error?: string }) => {
    const calls: string[] = [];
    const as = (who: string): Run => async () => {
      calls.push(who);
      if (o.can.includes(who)) return who;
      throw failure(o.error ?? "gh: Not Found (HTTP 404)");
    };
    const state = { active: o.active ?? "noor-dev" };
    const run = projectRun({ noted: async () => o.noted, active: (a, c) => as(state.active)(a, c), as, other: async () => o.other });
    return { calls, state, run: () => run(["pr", "list"], "/x") };
  };

  it("uses the noted account, also after the active one changed", async () => {
    const t = setup({ noted: "noor-work", can: ["noor-work", "noor-dev"] });
    expect(await t.run()).toBe("noor-work");
    t.state.active = "someone-else";
    expect(await t.run()).toBe("noor-work");
    expect(t.calls).toEqual(["noor-work", "noor-work"]);
  });

  it("tries the active one first without a note, then remembers the one that worked", async () => {
    const t = setup({ can: ["noor-work"], other: "noor-work" });
    expect([await t.run(), await t.run()]).toEqual(["noor-work", "noor-work"]);
    expect(t.calls).toEqual(["noor-dev", "noor-work", "noor-work"]);
    const own = setup({ can: ["noor-dev"], other: "noor-work" });
    expect(await own.run()).toBe("noor-dev");
    expect(own.calls).toEqual(["noor-dev"]);
  });

  it("does not do a call again when it failed for another reason", async () => {
    const t = setup({ can: ["noor-work"], other: "noor-work", error: "dial tcp: i/o timeout" });
    await expect(t.run()).rejects.toThrow();
    expect(t.calls).toEqual(["noor-dev"]);
  });
});

describe("the account for a project that was opened as a folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightdog-gh-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/harbour-studio/booking-app.git"]);
  beforeEach(forgetAccounts);
  const status = (...logins: string[]) => async () => ({ state: "ready" as const, accounts: logins.map((login, i) => ({ login, active: i === 0, ok: true })) });
  const rights = (r: Record<string, string>) => (who: string): Run => async () => r[who] ?? Promise.reject(failure("HTTP 404"));

  it("prefers one that can write", async () => {
    expect(await accountFor(dir, status("noor-dev", "noor-work"), rights({ "noor-dev": "false", "noor-work": "true" }))).toBe("noor-work");
  });
  it("leaves the active one alone when no other does better", async () => {
    expect(await accountFor(dir, status("noor-dev", "noor-work"), rights({ "noor-dev": "true", "noor-work": "true" }))).toBeUndefined();
    forgetAccounts();
    expect(await accountFor(dir, status("noor-dev", "noor-work"), rights({}))).toBeUndefined();
    forgetAccounts();
    expect(await accountFor(dir, status("noor-dev"), rights({}))).toBeUndefined();
  });
});
