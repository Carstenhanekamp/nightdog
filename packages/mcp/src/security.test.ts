import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec } from "@nightdog/adapters";
import { buildIssues } from "@nightdog/core";
import { expect, it } from "vitest";
import { formatSecurity, leaksOutdated, ownFile, readSecurity, reportFindings, saveRun, scanAgain, scanLeaks, scanSecurity } from "./security.ts";

process.env.NIGHTDOG_CACHE_DIR = mkdtempSync(join(tmpdir(), "nightdog-sec-cache-"));

const leak = (file: string) => ({ RuleID: "generic-api-key", Description: "Generic API Key", File: file, StartLine: 2, Commit: "abcdef1234" });
const semgrep = (n: number) => JSON.stringify({ results: Array.from({ length: n }, (_, i) => ({ check_id: `rule${i}`, path: "app/x.ts", start: { line: i + 1 }, extra: { message: `Problem ${i}`, severity: "WARNING" } })) });

it("keeps the last run per source, marks what is gone as resolved, and answers in short lines", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-sec-"));
  let leaks = [leak("a.env"), leak("b.env")];
  let semgrepFails = false;
  const exec: Exec = async (bin, args) => {
    if (bin.endsWith("gitleaks")) {
      const report = args[args.indexOf("--report-path") + 1];
      (await import("node:fs")).writeFileSync(report, JSON.stringify(leaks));
      return { code: 0, stdout: "", stderr: "" };
    }
    return semgrepFails ? { code: 2, stdout: "", stderr: "rules could not be fetched" } : { code: 0, stdout: semgrep(2), stderr: "" };
  };
  const paths = { semgrep: "/bin/semgrep", gitleaks: "/bin/gitleaks", osv: undefined };

  let o = await scanSecurity(root, exec, paths);
  expect(o.runs.map((r) => [r.source, r.findings.length])).toEqual([["semgrep", 2], ["gitleaks", 2]]);

  // The next scan: one leak removed, Semgrep cannot fetch its rules.
  leaks = [leak("a.env")];
  semgrepFails = true;
  o = await scanSecurity(root, exec, paths);
  const gitleaks = o.runs.find((r) => r.source === "gitleaks")!;
  expect(gitleaks.resolved.map((f) => f.file)).toEqual(["b.env"]);
  const failed = o.runs.find((r) => r.source === "semgrep")!;
  expect(failed).toMatchObject({ error: "Semgrep stopped with code 2: rules could not be fetched" });
  expect(failed.findings).toHaveLength(2); // the last findings stay

  // An AI audit reports, then reports again with one finding fixed.
  await reportFindings(root, "security-review", [{ title: "SQL met ongefilterde invoer", severity: "high", file: "app/api/x.ts", line: 31 }, { title: "Geen rate limit", severity: "medium" }]);
  const twice = await reportFindings(root, "security-review", [{ title: "SQL", severity: "high", file: "a.ts", line: 3 }, { title: "SQL", severity: "high", file: "a.ts", line: 9 }]);
  expect(twice.findings).toHaveLength(2); // two hits of one rule in one file stay two
  await reportFindings(root, "security-review", [{ title: "SQL met ongefilterde invoer", severity: "high", file: "app/api/x.ts", line: 31 }, { title: "Geen rate limit", severity: "medium" }]);
  const again = await reportFindings(root, "security-review", [{ title: "Geen rate limit", severity: "medium" }]);
  expect(again.resolved.map((f) => f.title)).toEqual(["SQL met ongefilterde invoer"]);
  await expect(reportFindings(root, "gitleaks", [])).rejects.toThrow("through its scanner");
  await expect(reportFindings(root, "live", [])).rejects.toThrow("through its scanner");

  o = await readSecurity(root);
  const all = o.runs.flatMap((r) => r.findings);
  const issues = buildIssues([], null, [], all);
  expect(issues.find((i) => i.source === "scanner" && i.title.startsWith("Generic"))).toMatchObject({ severity: "error", area: "security", key: "scanner:gitleaks:generic-api-key:a.env:abcdef1:2" });
  expect(issues.filter((i) => i.severity === "warning")).toHaveLength(3);

  const text = formatSecurity(o, new Set(["scanner:gitleaks:generic-api-key:a.env:abcdef1:2"]));
  expect(text.split("\n")[0]).toBe("3 open: 0 critical, 0 high, 3 medium, 0 low.");
  expect(text).toContain("Semgrep CE: failed (Semgrep stopped with code 2: rules could not be fetched)");
  expect(text).not.toContain("a.env");
  expect(formatSecurity(o, new Set(), true)).toContain("critical Generic API Key in Git history  a.env:2 · commit abcdef1  (Gitleaks)");
  await expect(scanSecurity(root, exec, { semgrep: undefined, gitleaks: undefined, osv: undefined })).rejects.toThrow("No scanner installed");
});

it("does not call solved what a scan could not see", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-part-"));
  const hit = (check_id: string, path: string) => ({ check_id, path, start: { line: 1 }, extra: { message: check_id, severity: "ERROR" } });
  let answer: { results: object[]; errors?: object[] } = { results: [hit("js.eval", "a.ts"), hit("js.eval", "b.ts"), hit("tmp.x1.nightdog.ssrf", "a.ts"), hit("tmp.x1.nightdog.ssrf", "b.ts")] };
  let offline = false;
  const exec: Exec = async (_bin, args) => (offline && args.includes("p/default") ? { code: 2, stdout: "", stderr: "ProxyError: HTTPSConnectionPool(host='semgrep.dev', port=443)" } : { code: 0, stdout: JSON.stringify(answer), stderr: "" });
  const scan = async () => {
    const o = await scanSecurity(root, exec, { semgrep: "/bin/semgrep", gitleaks: undefined, osv: undefined });
    const run = o.runs[0];
    return { run, open: run.findings.map((f) => `${f.rule} ${f.file}`).sort(), resolved: run.resolved.map((f) => `${f.rule} ${f.file}`), text: formatSecurity(o, new Set()) };
  };
  await scan();
  // The registry is away and b.ts cannot be read: only our own rule on a.ts can be called solved.
  offline = true;
  answer = { results: [], errors: [{ type: ["PartialParsing", []], level: "warn", path: "b.ts" }] };
  for (const resolved of [["nightdog.ssrf a.ts"], []]) {
    const o = await scan(); // twice: what stays open the first time also does the second
    expect(o.open).toEqual(["js.eval a.ts", "js.eval b.ts", "nightdog.ssrf b.ts"]);
    expect(o.resolved).toEqual(resolved);
    expect(o.run.skipped).toEqual(["b.ts"]);
    expect(o.text).toContain("Semgrep CE: 3 found, partly checked (Semgrep's own rules could not be downloaded; only Nightdog's rules ran; 1 file not fully read: b.ts)");
  }
  // A full scan sees it all.
  offline = false;
  answer = { results: [] };
  const full = await scan();
  expect([full.open, full.resolved.length, full.run.partial]).toEqual([[], 3, undefined]);
});

it("does not call a key solved because it was committed", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-commit-"));
  const f = (key: string, commit?: string) => ({ key, source: "gitleaks", rule: "stripe", title: "Stripe", severity: "critical", file: "a.ts", ...(commit ? { commit } : {}) }) as const;
  await saveRun(root, "gitleaks", { findings: [f("gitleaks:stripe:a.ts:new:1"), f("gitleaks:stripe:b.ts:new:1")] }, { at: 1 });
  const run = await saveRun(root, "gitleaks", { findings: [f("gitleaks:stripe:a.ts:abcdef1:3", "abcdef1")] }, { at: 2 });
  expect(run.findings).toHaveLength(1);
  expect(run.resolved.map((x) => x.key)).toEqual(["gitleaks:stripe:b.ts:new:1"]); // this one was taken out
});

it("saves a live check: what it did not try stays, also of another site, and an older run never wins", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-live-"));
  const f = (key: string) => ({ key: `live:${key}`, source: "live", rule: key, title: key, severity: "high", url: `https://a.example/${key}` }) as const;
  await saveRun(root, "live", { site: "https://a.example", findings: [f("env"), f("api")] }, { at: 10 });
  const run = await saveRun(root, "live", { site: "https://a.example", findings: [], partial: "API routes not tried" }, { at: 20, seen: (x) => x.rule !== "api" });
  expect(run).toMatchObject({ site: "https://a.example", partial: "API routes not tried" });
  expect([run.findings.map((x) => x.rule), run.resolved.map((x) => x.rule)]).toEqual([["api"], ["env"]]);
  expect(await saveRun(root, "live", { site: "https://a.example", findings: [] }, { at: 15 })).toEqual(run);
  expect(await saveRun(root, "live", { error: "no answer" }, { at: 25 })).toMatchObject({ error: "no answer", site: "https://a.example", findings: [{ rule: "api" }] });
  const text = formatSecurity(await readSecurity(root), new Set());
  expect(text).toContain("Live site: failed (no answer)");
  expect(text).toContain("high     api  https://a.example/api  (Live site)");
  expect(await saveRun(root, "live", { site: "https://b.example", findings: [] }, { at: 30, seen: () => false })).toMatchObject({ site: "https://b.example", findings: [{ rule: "api" }], resolved: [] });
});

it("leaves out files inside a nested worktree or repo", () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-own-"));
  mkdirSync(join(root, ".claude", "worktrees", "a", "src"), { recursive: true });
  writeFileSync(join(root, ".claude", "worktrees", "a", ".git"), "gitdir: elsewhere");
  const own = ownFile(root);
  expect(own("package-lock.json")).toBe(true);
  expect(own("src/lib/crypto.ts")).toBe(true);
  expect(own(undefined)).toBe(true);
  expect(own(".claude/worktrees/a/package-lock.json")).toBe(false);
  expect(own(".claude/worktrees/a/src/x.ts")).toBe(false);
});

it("wants a new scan for leaks only after a scan, and only when a lockfile changed since", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-leaks-"));
  const lock = join(root, "package-lock.json");
  writeFileSync(lock, "{}");
  expect(await leaksOutdated(root, "/bin/osv")).toBe(false); // never scanned: nothing goes to osv.dev by itself
  let code = 0;
  const ran: string[] = [];
  const exec: Exec = async (file) => (ran.push(file), { code, stdout: "{}", stderr: "x" });
  const at = (ms: number) => utimesSync(lock, new Date(ms), new Date(ms));
  at(Date.now() - 60_000);
  await scanLeaks(root, exec, "/bin/osv");
  expect(new Set(ran)).toEqual(new Set(["/bin/osv"])); // not Semgrep or Gitleaks
  await scanAgain(root, exec, (s) => `/bin/${s}`);
  expect(new Set(ran)).toEqual(new Set(["/bin/osv"])); // Semgrep and Gitleaks never ran here, so they do not start by themselves
  at(Date.now() - 60_000);
  expect(await leaksOutdated(root, "/bin/osv")).toBe(false);
  at(Date.now() + 5000);
  expect(await leaksOutdated(root, "/bin/osv")).toBe(false); // a time in the future does not scan forever
  expect(await leaksOutdated(root, "/bin/osv", Date.now() + 10_000)).toBe(true);
  at(Date.now() - 60_000);
  // A slow scan that started earlier does not write over a newer one.
  let release = () => {};
  const slow = scanLeaks(root, async () => (await new Promise<void>((r) => (release = r)), { code: 127, stdout: "", stderr: "old" }), "/bin/osv");
  await new Promise((r) => setTimeout(r, 20));
  await scanLeaks(root, exec, "/bin/osv");
  release();
  expect((await slow).runs.find((r) => r.source === "osv")?.error).toBeUndefined();
  code = 127;
  await scanLeaks(root, exec, "/bin/osv");
  expect(await leaksOutdated(root, "/bin/osv", Date.now() + 10_000)).toBe(false); // failed just now
  expect(await leaksOutdated(root, "/bin/osv", Date.now() + 11 * 60_000)).toBe(true);
});

it("reads a run saved with the Dutch texts as English", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-sec-nl-"));
  const file = (await import("node:crypto")).createHash("sha256").update(root).digest("hex").slice(0, 16);
  const old = { key: "osv:x", source: "osv", severity: "high", title: "Bekend lek in next", file: "package.json", fix: "Werk next bij naar 15.2.3 of nieuwer." };
  writeFileSync(join(process.env.NIGHTDOG_CACHE_DIR!, `security-${file}-osv.json`), JSON.stringify({ source: "osv", ranAt: 1, findings: [old], resolved: [] }));
  const [run] = (await readSecurity(root)).runs;
  expect(run.findings[0]).toMatchObject({ title: "Known vulnerability in next", fix: "Update next to 15.2.3 or newer." });
});

it("keeps apart what is resolved and what is only on another branch (plan 0089)", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-sec-branch-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, stdio: "pipe" });
  const commit = (m: string) => git("commit", "-qm", m, "--allow-empty");
  git("init", "-q", "-b", "main");
  commit("one");
  let found = 2;
  let during = () => {};
  const exec: Exec = async () => (during(), { code: 0, stdout: semgrep(found), stderr: "" });
  const scan = async () => {
    const o = await scanSecurity(root, exec, { semgrep: "/bin/semgrep", gitleaks: undefined, osv: undefined });
    return { run: o.runs[0], text: formatSecurity(o, new Set()) };
  };
  expect((await scan()).run).toMatchObject({ branch: "main", resolved: [] });

  // A fix on a branch made from main: that work goes on from the last scan, so it is resolved.
  git("switch", "-qc", "fix");
  commit("fix");
  expect(formatSecurity(await readSecurity(root), new Set())).toContain("on main, not the branch the folder is on now");
  found = 1;
  const fixed = await scan();
  expect(fixed.run).toMatchObject({ branch: "fix", resolved: [{ title: "Problem 1" }] });
  expect(fixed.text).not.toContain("not the branch");

  // Back on main, without the fix: nothing is resolved there.
  git("switch", "-q", "main");
  found = 0;
  expect((await scan()).run).toMatchObject({ branch: "main", findings: [], resolved: [] });

  // What a partial scan could not see stays open, also on a branch beside it, and is not called resolved.
  const f = (key: string) => ({ key, source: "semgrep", rule: key, title: key, severity: "high", file: "a.ts" }) as const;
  await saveRun(root, "semgrep", { findings: [f("read"), f("unread")] }, { head: { branch: "fix", commit: String(git("rev-parse", "fix")).trim() } });
  const beside = await saveRun(root, "semgrep", { findings: [], partial: "x" }, { head: { branch: "main" }, seen: (x) => x.key === "read" });
  expect([beside.findings.map((x) => x.key), beside.resolved]).toEqual([["unread"], []]);

  // Moved while it ran: half of each branch, so the last findings stay with their own branch.
  during = () => git("switch", "-q", "fix");
  expect((await scan()).run).toMatchObject({ branch: "main", error: expect.stringContaining("another branch during the scan") });
});
