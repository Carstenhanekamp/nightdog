import { hasCommit, headOf, runScanner, scannerPath, SCANNERS, type Exec, type Scanner } from "@nightdog/adapters";
import { writeJson } from "@nightdog/core";
import { cacheDir } from "@nightdog/index";
import type { Finding, SecurityOverview, SecuritySource, Severity, SourceRun } from "@nightdog/protocol";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { hidesCode, holdsSecret, looksLikeKey, scannedOn } from "./issueText.ts";

// Beveiliging (plan 0011): the last run per source stays on this computer, never in the repo.
// One file per source: the app and the MCP server are separate processes, so a scan and an AI report never overwrite each other.
const cacheFile = (root: string, source: SecuritySource) => join(cacheDir(), `security-${createHash("sha256").update(root).digest("hex").slice(0, 16)}-${source}.json`);
const SOURCES: SecuritySource[] = ["semgrep", "gitleaks", "osv", "live", "watch", "outside", "security-review", "cloudflare-audit", "aikido"];
export const AUDITS: SecuritySource[] = ["security-review", "cloudflare-audit", "aikido"];
export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

// A run saved before plan 0064 holds the scanners' Dutch texts; they read as the English ones now written.
const english = (f: Finding): Finding => ({
  ...f,
  title: f.title.replace(/ in Git-geschiedenis$/, " in Git history").replace(/^Bekend lek in /, "Known vulnerability in "),
  ...(f.fix ? { fix: f.fix.replace(/^Werk (.+) bij naar (.+) of nieuwer\.$/, "Update $1 to $2 or newer.").replace(/^Trek de sleutel in bij de dienst en maak een nieuwe; de oude blijft in de Git-geschiedenis staan\.$/, "Revoke the key at the service and make a new one; the old one stays in the Git history.") } : {}),
});
const readRuns = async (root: string): Promise<SourceRun[]> =>
  (await Promise.all(SOURCES.map((s) => readFile(cacheFile(root, s), "utf8").then((t) => ((r: SourceRun) => ({ ...r, findings: r.findings.map(english), resolved: (r.resolved ?? []).map(english) }))(JSON.parse(t)), () => undefined)))).filter((r) => !!r);

// A file inside a folder with its own .git (a worktree of an AI tool, a nested repo) is not this project's: a lockfile copy there
// would repeat every finding once per worktree.
export function ownFile(root: string): (file?: string) => boolean {
  const nested = new Map<string, boolean>();
  const isNested = (dir: string): boolean => {
    if (!nested.has(dir)) nested.set(dir, existsSync(join(root, ...dir.split("/"), ".git")) || (dir.includes("/") && isNested(dir.slice(0, dir.lastIndexOf("/")))));
    return nested.get(dir)!;
  };
  return (file) => !file || !file.includes("/") || !isNested(file.slice(0, file.lastIndexOf("/")));
}

export async function readSecurity(root: string): Promise<SecurityOverview> {
  const installed = Object.fromEntries(SCANNERS.map((s) => [s, !!scannerPath(s)])) as SecurityOverview["installed"];
  const own = ownFile(root);
  const runs = (await readRuns(root)).map((r) => ({ ...r, findings: r.findings.filter((f) => own(f.file)), resolved: r.resolved.filter((f) => own(f.file)) }));
  return { runs, installed, branch: (await headOf(root)).branch };
}

type Result = { findings: Finding[]; partial?: string; skipped?: string[]; site?: string } | { error: string };
type Seen = (f: Finding) => boolean | "dropped"; // dropped: not solved and not open, such as of a site that is not in the project any more
// The same kind of key in the same file, in whichever commit or in none yet.
const leakOf = (f: Finding) => f.key.replace(/:[^:]+:[^:]*$/, "");
type Head = { branch?: string; commit?: string }; // where the folder was; none for the live check, which is about the site
// A finding of the run before that is gone now is resolved, but only when this run could have seen it; else it stays. And not when
// that run was on another branch whose work is not in this one: then it is only not here (plan 0089).
// A failed run keeps the last findings, with their branch, and says why.
async function nextRun(root: string, last: SourceRun | undefined, source: SecuritySource, result: Result, ranAt: number, seen: Seen = () => true, head: Head = {}): Promise<SourceRun> {
  if ("error" in result) return { source, ranAt, error: result.error, ...(last ? { branch: last.branch, commit: last.commit } : head), ...(last?.site ? { site: last.site } : {}), findings: last?.findings ?? [], resolved: last?.resolved ?? [] };
  const { findings, partial, skipped, site } = result;
  const keys = new Set(findings.map((f) => f.key));
  const committed = new Set(findings.filter((f) => f.commit).map(leakOf));
  // A key that was not committed yet and now is: the same leak, not a solved one.
  const gone = (last?.findings ?? []).filter((f) => !keys.has(f.key) && !(/^gitleaks:.*:new:\d+$/.test(f.key) && committed.has(leakOf(f))));
  const follows = !scannedOn(last, head.branch) || (!!last?.commit && (await hasCommit(root, last.commit)));
  return { source, ranAt, ...head, ...(partial ? { partial } : {}), ...(skipped?.length ? { skipped } : {}), ...(site ? { site } : {}), findings: [...findings, ...gone.filter((f) => seen(f) === false)], resolved: follows ? gone.filter((f) => seen(f) === true) : [] };
}

// Saves a run that something else than a scanner did: the live check. seen: whether this run looked where the finding was.
// A run that started later and is saved already counts.
export async function saveRun(root: string, source: SecuritySource, result: Result, o: { at?: number; seen?: Seen; head?: Head } = {}): Promise<SourceRun> {
  const at = o.at ?? Date.now();
  const last = (await readRuns(root)).find((r) => r.source === source);
  if ((last?.ranAt ?? 0) > at) return last!;
  const run = await nextRun(root, last, source, result, at, o.seen, o.head);
  await writeJson(cacheFile(root, source), run);
  return run;
}

// Tells the app which scanner starts; the answer is called when it ends. One place, so every way to scan is covered.
let started: (root: string, scanner: Scanner) => () => void = () => () => {};
export const onScan = (listener: typeof started) => void (started = listener);

// Runs every installed scanner, side by side.
export async function scanSecurity(root: string, exec?: Exec, paths: Partial<Record<Scanner, string | undefined>> = {}): Promise<SecurityOverview> {
  const startedAt = Date.now(); // a lockfile that changes during the scan is newer than the scan
  const bins = SCANNERS.map((s) => [s, s in paths ? paths[s] : scannerPath(s)] as const).filter(([, bin]) => bin);
  if (!bins.length) throw new Error("No scanner installed. Install Semgrep CE, Gitleaks or OSV-Scanner and scan again.");
  const head = await headOf(root);
  await Promise.all(
    bins.map(async ([s, bin]) => {
      const end = started(root, s);
      const result = await runScanner(s, root, exec, bin)
        .then(async (r) => ((await headOf(root)).branch === head.branch ? r : { error: "The folder went to another branch during the scan. Scan again." }))
        .catch((e: Error) => ({ error: e.message }))
        .finally(end);
      // Saved per source: two scans can run at once (Semgrep takes minutes, a lockfile rescan seconds), and the one that started last counts.
      await saveRun(root, s, result, { at: startedAt, head, seen: "sees" in result ? (f) => result.sees!(f.key) : undefined });
    }),
  );
  return readSecurity(root);
}

const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"];
const RETRY = 10 * 60_000;
// The known leaks are from before the last change of a lockfile (decision 0075). Only after the user has scanned once.
// shortcut: lockfiles in the root and those with a leak in the last scan; a new one in a subfolder waits for Scan nu.
export async function leaksOutdated(root: string, bin = scannerPath("osv"), now = Date.now()): Promise<boolean> {
  const run = (await readSecurity(root)).runs.find((r) => r.source === "osv");
  if (!run?.ranAt || !bin) return false;
  if (run.error) return now - run.ranAt > RETRY;
  const files = new Set([...LOCKFILES, ...run.findings.flatMap((f) => f.file ?? []), ...(run.skipped ?? [])]);
  const times = await Promise.all([...files].map((f) => stat(join(root, ...f.split("/"))).then((s) => s.mtimeMs, () => 0)));
  return times.some((t) => t > run.ranAt! && t <= now); // a time in the future would scan forever
}
// Try again on one check (plan 0068): only that scanner.
export const scanOne = (root: string, only: Scanner, exec?: Exec, find: (s: Scanner) => string | undefined = scannerPath) =>
  scanSecurity(root, exec, Object.fromEntries(SCANNERS.map((s) => [s, s === only ? find(s) : undefined])));
export const scanLeaks = (root: string, exec?: Exec, bin = scannerPath("osv")) => scanSecurity(root, exec, { semgrep: undefined, gitleaks: undefined, osv: bin });
// After a merge: every scanner the user has run before, and no other. The leaks only when the lockfile rescan has not done them
// yet, so its list of what was resolved stays.
export async function scanAgain(root: string, exec?: Exec, find: (s: Scanner) => string | undefined = scannerPath): Promise<SecurityOverview> {
  const ran = new Set<string>((await readRuns(root)).map((r) => r.source));
  if (!(await leaksOutdated(root, find("osv")))) ran.delete("osv");
  const paths = Object.fromEntries(SCANNERS.map((s) => [s, ran.has(s) ? find(s) : undefined]));
  return Object.values(paths).some(Boolean) ? scanSecurity(root, exec, paths) : readSecurity(root);
}

export type Reported = { title: string; severity: Severity; file?: string; line?: number; rule?: string; detail?: string; fix?: string };

// An AI audit or Aikido reports what it found; that replaces the source's last report.
export async function reportFindings(root: string, source: SecuritySource, reported: Reported[]): Promise<SourceRun> {
  if (!AUDITS.includes(source)) throw new Error(`${source} reports through its scanner, not by hand`);
  const seen = new Map<string, number>();
  const findings = reported.map((r): Finding => {
    // The key is shown and sent, so a password in the title or the rule stays out of it.
    const plain = (text = "") => (holdsSecret(text) || looksLikeKey(text) || (/\d/.test(text) && hidesCode({ key: "scanner:", title: text })) ? "" : text);
    const rule = plain(r.rule) || plain(r.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || createHash("sha256").update(r.title).digest("hex").slice(0, 12);
    // Written by an AI: keep only paths inside the project.
    const file = r.file?.split("\\").join("/").replace(/^\.\//, "");
    const inside = file && !isAbsolute(file) && !/^[a-z]:/i.test(file) && !file.split("/").includes("..") ? file : undefined;
    // No line number in the key, so an edit above the finding keeps its status: the nth time a rule hits a file, like Semgrep.
    const base = `${source}:${rule}:${inside ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}:${n}`, source, rule, title: r.title, severity: r.severity, ...(inside ? { file: inside } : {}), ...(inside && r.line ? { line: r.line } : {}), ...(r.detail ? { detail: r.detail } : {}), ...(r.fix ? { fix: r.fix } : {}) };
  });
  return saveRun(root, source, { findings: [...new Map(findings.map((f) => [f.key, f])).values()] }, { head: await headOf(root) });
}

export const sourceName: Record<SecuritySource, string> = { semgrep: "Semgrep CE", gitleaks: "Gitleaks", osv: "OSV-Scanner", live: "Live site", watch: "Who has access", outside: "Seen from outside", "security-review": "Claude /security-review", "cloudflare-audit": "Cloudflare security-audit", aikido: "Aikido" };
const severityName: Record<Severity, string> = { critical: "critical", high: "high", medium: "medium", low: "low" };
export const placeOf = (f: Finding) => [f.file && (f.line ? `${f.file}:${f.line}` : f.file), f.url, f.package, f.commit && `commit ${f.commit}`].filter(Boolean).join(" · ");

// Counts first, then one line per open finding, worst first.
export function formatSecurity(o: SecurityOverview, ignored: Set<string>, all = false): string {
  const findings = o.runs.flatMap((r) => r.findings).filter((f) => all || !ignored.has(`scanner:${f.key}`));
  const missing = SCANNERS.filter((s) => !o.installed[s] && !o.runs.some((r) => r.source === s));
  const head = o.runs.length
    ? `${findings.length} ${all ? "findings" : "open"}: ${SEVERITIES.map((s) => `${findings.filter((f) => f.severity === s).length} ${severityName[s]}`).join(", ")}.`
    : "No scan yet.";
  const runs = o.runs.map((r) => `${sourceName[r.source]}: ${r.error ? `failed (${r.error})` : `${r.findings.length} found${r.partial ? `, partly checked (${r.partial})` : ""}`}${r.ranAt ? `, ${new Date(r.ranAt).toISOString().slice(0, 16).replace("T", " ")}` : ""}${scannedOn(r, o.branch) ? `, on ${scannedOn(r, o.branch)}, not the branch the folder is on now` : ""}`);
  const sorted = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const MAX = 40;
  const lines = sorted.slice(0, MAX).map((f) => `${severityName[f.severity].padEnd(9)}${f.title}  ${placeOf(f)}  (${sourceName[f.source]}${ignored.has(`scanner:${f.key}`) ? ", ignored" : ""})${f.source === "osv" && f.fix ? `  ${f.fix}` : ""}`);
  if (sorted.length > MAX) lines.push(`… ${sorted.length - MAX} more.`);
  return [head, ...runs, ...(missing.length ? [`Not installed: ${missing.map((s) => sourceName[s]).join(", ")}.`] : []), ...lines].join("\n");
}
