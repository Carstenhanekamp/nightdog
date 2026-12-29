import type { Finding, Severity } from "@nightdog/protocol";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { findBin } from "./gh.ts";
import { SEMGREP_RULES } from "./semgrepRules.ts";
import { installBinary, run, tooLong, toolsDir, type Asset } from "./tools.ts";

// Beveiliging (plan 0011): free scanners that run on this computer. The user's own install wins; *Installeren* puts one in toolsDir (plan 0032).

export type Scanner = "semgrep" | "gitleaks" | "osv";
export const SCANNERS: Scanner[] = ["semgrep", "gitleaks", "osv"];
const BIN: Record<Scanner, string> = { semgrep: "semgrep", gitleaks: "gitleaks", osv: "osv-scanner" };

export type Exec = (bin: string, args: string[], cwd: string) => Promise<{ code: number; stdout: string; stderr: string }>;

// partial: what this scan did not read, in one line. skipped: the files of that, relative to the project.
// sees: whether this scan could have found the finding with this key. Without it: everything. What it could not see is not solved.
export type ScanResult = { findings: Finding[]; partial?: string; skipped?: string[]; sees?: (key: string) => boolean };

const liveExec: Exec = (bin, args, cwd) =>
  new Promise((resolve, reject) =>
    execFile(bin, args, { cwd, timeout: 15 * 60_000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = typeof error?.code === "number" ? error.code : error ? -1 : 0;
      if (code !== -1) resolve({ code, stdout, stderr });
      else reject(new Error(error?.killed ? `${bin} took longer than 15 minutes and was stopped` : tooLong(`${bin} could not start: ${error?.message ?? ""}`, 200))); // not started, or killed by the timeout
    }),
  );

const venvBin = () => join(toolsDir(), "semgrep", process.platform === "win32" ? "Scripts" : "bin");

// The venv counts only once pip finished (.ok), so a broken install shows *Installeren* again.
export const scannerPath = (s: Scanner) => findBin(BIN[s], [join(toolsDir(), "bin"), ...(s === "semgrep" && existsSync(join(toolsDir(), "semgrep", ".ok")) ? [venvBin()] : [])]);

// Fixed versions with the SHA-256 from each release's checksum file (decision 0034). A file that differs is refused.
const SEMGREP = "1.189.0";
const RELEASES = {
  gitleaks: {
    base: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/",
    assets: {
      "darwin-arm64": ["gitleaks_8.30.1_darwin_arm64.tar.gz", "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5"],
      "darwin-x64": ["gitleaks_8.30.1_darwin_x64.tar.gz", "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709"],
      "linux-arm64": ["gitleaks_8.30.1_linux_arm64.tar.gz", "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080"],
      "linux-x64": ["gitleaks_8.30.1_linux_x64.tar.gz", "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"],
      "win32-arm64": ["gitleaks_8.30.1_windows_arm64.zip", "b95f5e4f5c425cedca7ee203d9afd29597e692c4924a12ed42f970537c72cc0f"],
      "win32-x64": ["gitleaks_8.30.1_windows_x64.zip", "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e"],
    },
  },
  osv: {
    base: "https://github.com/google/osv-scanner/releases/download/v2.7.1/",
    assets: {
      "darwin-arm64": ["osv-scanner_darwin_arm64", "b22c02877a811c8f78956e8643efa554932b7378f590d13f8e97d4e9448a29f3"],
      "darwin-x64": ["osv-scanner_darwin_amd64", "b8420d5485ba792626315f1bf9a5a2046e971d38eea75bf9090c38852dbc3b1b"],
      "linux-arm64": ["osv-scanner_linux_arm64", "983d22fbad9724514e3fcc6acc83b5fa64c5ffa6b0d9f510028f22c1b223ff81"],
      "linux-x64": ["osv-scanner_linux_amd64", "fb7dab19a8bd9bbe5c3189f09d4b7ee1820c9553a23bac202648a56efd2f6ee8"],
      "win32-arm64": ["osv-scanner_windows_arm64.exe", "5f3998b55c9268f8468502bbcb60645038fd5b145ee5e685e6ae2a32e923afc7"],
      "win32-x64": ["osv-scanner_windows_amd64.exe", "7121dcf420aefbbf89a7f0050c4d3094e079ff93afd334dfc96f16b02ec85800"],
    },
  },
} as const;

export function assetFor(s: "gitleaks" | "osv", platform = process.platform, arch = process.arch): Asset | undefined {
  const r = RELEASES[s];
  const a = (r.assets as Record<string, readonly [string, string]>)[`${platform}-${arch}`];
  return a && { url: r.base + a[0], sha256: a[1], archive: s === "gitleaks" };
}

// A Python of 3.10 or newer. Homebrew first: a Finder-started app sees only /usr/bin, where macOS has 3.9 (or a stub that asks to install developer tools).
// On Windows the Store alias in WindowsApps is a stub, so it is skipped; `py -3` is the python.org launcher.
async function findPython(cwd: string): Promise<string[] | undefined> {
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const found = (name: string, dirs: string[]) => dirs.map((d) => join(d, name)).filter((p) => existsSync(p) && !/WindowsApps/i.test(p));
  const candidates =
    process.platform === "win32"
      ? [...found("py.exe", [...path, process.env.SystemRoot ?? "C:\\Windows", join(process.env.LOCALAPPDATA ?? "", "Programs", "Python", "Launcher")]).map((p) => [p, "-3"]), ...found("python.exe", path).map((p) => [p])]
      : found("python3", ["/opt/homebrew/bin", "/usr/local/bin", ...path, join(homedir(), ".local", "bin")])
          .filter((p) => !(process.platform === "darwin" && p === "/usr/bin/python3"))
          .map((p) => [p]);
  for (const [bin, ...pre] of candidates) {
    const ok = await run(bin, [...pre, "-c", "import sys; print(sys.version_info >= (3, 10))"], cwd, 20_000).catch(() => "");
    if (ok.trim() === "True") return [bin, ...pre];
  }
}

const installing = new Map<Scanner, Promise<string>>();
// One install per scanner at a time: a second click waits for the first instead of clearing its venv.
export function installScanner(s: Scanner, opts: { fetch?: typeof fetch; asset?: Asset } = {}): Promise<string> {
  const running = installing.get(s) ?? install(s, opts).finally(() => installing.delete(s));
  installing.set(s, running);
  return running;
}

// Downloads, checks and installs one scanner into toolsDir. Runs only on the user's click.
async function install(s: Scanner, opts: { fetch?: typeof fetch; asset?: Asset }): Promise<string> {
  const dir = toolsDir();
  if (s === "semgrep") {
    await mkdir(dir, { recursive: true });
    const python = await findPython(dir);
    if (!python) throw new Error("Semgrep CE needs Python 3.10 or newer. Install Python and try again.");
    const ok = join(dir, "semgrep", ".ok");
    await rm(ok, { force: true });
    await run(python[0], [...python.slice(1), "-m", "venv", "--clear", join(dir, "semgrep")], dir).catch(() => {
      throw new Error("Python could not make its own environment (venv). On Ubuntu and Debian: install python3-venv and try again.");
    });
    // Wheels only: no build code from PyPI runs on this computer.
    await run(join(venvBin(), process.platform === "win32" ? "python.exe" : "python"), ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--only-binary=:all:", `semgrep==${SEMGREP}`], dir);
    await writeFile(ok, SEMGREP);
  } else {
    const asset = opts.asset ?? assetFor(s);
    if (!asset) throw new Error(`${BIN[s]} is not available for ${process.platform} on ${process.arch}`);
    await installBinary(BIN[s], asset, opts);
  }
  const bin = scannerPath(s);
  if (!bin) throw new Error(`${BIN[s]} is installed but not found`);
  return bin;
}

// Paths in findings are relative to the project, with /.
const rel = (root: string, p: string): string => (isAbsolute(p) ? relative(root, p) : p.replace(/^\.[\\/]/, "")).split(sep).join("/");

// "3 files not fully read: a.ts, b.ts and 1 more"
const unread = (files: string[]) => `${files.length} ${files.length === 1 ? "file" : "files"} not fully read: ${files.length > 2 ? `${files.slice(0, 2).join(", ")} and ${files.length - 2} more` : files.join(", ")}`;

// Semgrep puts the folder of a rule file in front of its ids, and that folder is another one in every scan: tmp.x1.nightdog.ssrf.
const OWN = "nightdog.";
const ruleId = (id: unknown) => String(id).replace(/^.*\.nightdog\./, OWN);
const ownRules = () => ({ rules: SEMGREP_RULES.rules.map((r) => ({ ...r, id: OWN + String((r as { id: string }).id).replace(/^nightdog\./, "") })) });

// The key has no line number, so an edit above a finding keeps its status (and a false positive stays ignored):
// the nth time a rule hits a file. Semgrep's own fingerprint needs a login.
export function parseSemgrep(text: string, root: string): Finding[] {
  const levels: Record<string, Severity> = { CRITICAL: "critical", ERROR: "high", HIGH: "high", WARNING: "medium", MEDIUM: "medium", INFO: "low", LOW: "low" };
  const seen = new Map<string, number>();
  // Semgrep can report one rule twice at the same place.
  const once = new Map<string, any>((JSON.parse(text).results ?? []).map((r: any) => [JSON.stringify([r.check_id, r.path, r.start, r.end]), r]));
  const results: any[] = [...once.values()].sort((a, b) => String(a.path).localeCompare(String(b.path)) || (a.start?.line ?? 0) - (b.start?.line ?? 0));
  return results.map((r: any): Finding => {
    const file = rel(root, r.path);
    const rule = ruleId(r.check_id);
    const message = String(r.extra?.message ?? rule).trim();
    const n = (seen.get(`${rule}:${file}`) ?? 0) + 1;
    seen.set(`${rule}:${file}`, n);
    return {
      key: `semgrep:${rule}:${file}:${n}`,
      source: "semgrep",
      rule,
      title: tooLong(message.split(/(?<=\.)\s/)[0], 120),
      severity: levels[r.extra?.severity] ?? "low",
      file,
      line: r.start?.line,
      detail: tooLong(message),
      ...(r.extra?.fix ? { fix: tooLong(String(r.extra.fix)) } : {}),
    };
  });
}

// What Semgrep meant to read and did not. A file left out on purpose (.gitignore, .semgrepignore) is no miss, and neither is a lockfile
// or a packed script over 1 MB.
const CODE = /(?<!\.min)\.(?:[cm]?[jt]sx?|vue|svelte|astro|sql|py|php|rb|go|java)$/i;
export function semgrepGaps(text: string, root: string): { files: string[]; rules: string[]; error?: string } {
  const { errors = [], paths = {} } = JSON.parse(text) as { errors?: any[]; paths?: { skipped?: any[] } };
  const big = (paths.skipped ?? []).filter((s) => /^(exceeded_size_limit|too_big|insufficient_permissions)$/.test(s.reason)).map((s) => rel(root, s.path)).filter((f) => CODE.test(f));
  const broken = errors.filter((e) => e.path).map((e) => rel(root, e.path)); // PartialParsing, Timeout, Syntax error, Out of memory
  const lost = errors.filter((e) => !e.path && e.level === "error");
  return {
    files: [...new Set([...broken, ...big])].sort(),
    rules: [...new Set(lost.filter((e) => e.rule_id).map((e) => ruleId(e.rule_id)))],
    ...(lost.some((e) => !e.rule_id) ? { error: tooLong(String(lost.find((e) => !e.rule_id).message ?? "").trim().split("\n")[0], 120) } : {}),
  };
}

// Gitleaks describes a key in a sentence ("Found a Stripe Access Token, posing a risk to …"); the first part names it.
const keyName = (l: any) => String(l.Description || l.RuleID).split(/, |\.(?:\s|$)/)[0];

// Every leaked secret is critical: it works for anyone who can read the repo (memory 0014). Gitleaks redacts the value.
export function parseGitleaks(text: string): Finding[] {
  return (JSON.parse(text || "[]") as any[]).map((l): Finding => ({
    key: `gitleaks:${l.RuleID}:${l.File}:${String(l.Commit).slice(0, 7)}:${l.StartLine}`,
    source: "gitleaks",
    rule: String(l.RuleID),
    title: `${keyName(l)} in Git history`,
    severity: "critical",
    file: String(l.File).split(sep).join("/"),
    line: l.StartLine,
    commit: String(l.Commit).slice(0, 7),
    fix: "Revoke the key at the service and make a new one; the old one stays in the Git history.",
  }));
}

const ENV = /^\.env(?!\.(?:example|sample|template)$)(?:\..+)?$/;
// The same for `gitleaks dir`. No line in the key: the nth time a rule hits a file, like Semgrep. "new" stands where the commit was.
export function parseUncommitted(text: string, root: string): Finding[] {
  const seen = new Map<string, number>();
  const found = (JSON.parse(text || "[]") as any[]).map((l) => ({ l, file: rel(root, String(l.SymlinkFile || l.File)) }));
  return found
    .sort((a, b) => a.file.localeCompare(b.file) || a.l.StartLine - b.l.StartLine)
    .map(({ l, file }): Finding => {
      const base = `gitleaks:${l.RuleID}:${file}:new`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const name = basename(file);
      return {
        key: `${base}:${n}`,
        source: "gitleaks",
        rule: String(l.RuleID),
        title: `${keyName(l)} in a file that is not committed yet`,
        severity: "critical",
        file,
        line: l.StartLine,
        fix: `${ENV.test(name) ? `Add ${name} to .gitignore before you commit.` : "Take the key out of this file before you commit, and read it from the environment (.env.local, which Git ignores)."} Replace the key only if someone else has seen this file.`,
      };
    });
}

const fromScore = (score: number): Severity => (score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : "low");
const LOWER: Record<Severity, Severity> = { critical: "high", high: "medium", medium: "low", low: "low" };
const LEVELS: Record<string, Severity> = { CRITICAL: "critical", HIGH: "high", MODERATE: "medium", MEDIUM: "medium", LOW: "low" };

// A package made to steal: OSV's own list (MAL-), or an advisory of the kind "embedded malicious code".
const isMalware = (ids: string[], vulns: any[]) => ids.some((id) => /^MAL-/.test(id)) || vulns.some((v) => v.database_specific?.cwe_ids?.includes("CWE-506"));

// One finding per group of aliases (a GHSA and its CVE are the same problem).
// npm and pnpm up to 8 write in the lockfile that a package is only for development; pnpm 9, Yarn and Bun do not, and then it counts in full.
// "optional" next to "dev" can also mean that production has it (npm's devOptional).
export function parseOsv(text: string, root: string): Finding[] {
  const out: Finding[] = [];
  const seen = new Map<string, number>();
  for (const result of JSON.parse(text || "{}").results ?? []) {
    const file = rel(root, result.source?.path ?? "");
    for (const p of result.packages ?? []) {
      const { name, version } = p.package ?? {};
      const vulns: any[] = p.vulnerabilities ?? [];
      const dev = !!p.dependency_groups?.includes("dev") && !p.dependency_groups.includes("optional");
      const groups: any[] = p.groups?.length ? p.groups : vulns.map((v) => ({ ids: [v.id] }));
      for (const g of groups) {
        const v = vulns.find((x) => g.ids.includes(x.id)) ?? { id: g.ids[0] };
        const score = Number.parseFloat(g.max_severity);
        // One leak can be fixed in several lines (12.3.5 and 15.2.3): the first fix above the version in use counts.
        const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
        const same = vulns.filter((x) => g.ids.includes(x.id));
        const malware = isMalware([...g.ids, ...(g.aliases ?? []), ...same.flatMap((x) => x.aliases ?? [])], same);
        const fixes: string[] = (malware ? same : [v])
          .flatMap((x: any) => x.affected ?? [])
          .filter((a: any) => a.package?.name === name)
          .flatMap((a: any) => a.ranges ?? [])
          .filter((r: any) => r.type !== "GIT") // commits, not versions
          .flatMap((r: any) => r.events ?? [])
          .flatMap((e: any) => (e.fixed ? [String(e.fixed)] : []))
          .sort(newer);
        const fixed = fixes.find((f) => newer(f, String(version)) > 0) ?? fixes.at(-1);
        // No version: an update that is still vulnerable stays the same finding. A second copy of the package in the same lockfile gets :2.
        const base = `osv:${v.id}:${name}:${file}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const severity = LEVELS[String(v.database_specific?.severity).toUpperCase()] ?? (Number.isFinite(score) ? fromScore(score) : "medium");
        // Not "Update to": an update alone leaves the keys that were stolen, so Apply fix (packageFix.ts) must not offer it.
        const fix = malware
          ? `Remove ${name}@${version} and replace every key and password this computer and your builds could read.${fixed ? ` It is not in ${fixed}.` : ""}`
          : fixed && `Update ${name} to ${fixed} or newer.`;
        out.push({
          key: n === 1 ? base : `${base}:${n}`,
          source: "osv",
          rule: v.id,
          title: malware ? `Malware in ${name}` : tooLong(v.summary || `Known vulnerability in ${name}`, 120), // groupPackages knows malware by this title
          severity: malware ? "critical" : dev ? LOWER[severity] : severity,
          file,
          package: `${name}@${version}`,
          detail: tooLong(`${dev && !malware ? "Only used for development. " : ""}${v.id}${v.aliases?.length ? ` (${v.aliases.join(", ")})` : ""}: ${v.summary ?? v.details ?? ""}`),
          ...(fix ? { fix } : {}),
        });
      }
    }
  }
  return out;
}

const failed = (name: string, r: { code: number; stderr: string }) => new Error(`${name} stopped with code ${r.code}: ${tooLong(r.stderr.trim().split("\n").pop() ?? "", 200)}`);

const withTemp = async <T>(name: string, work: (dir: string) => Promise<T>): Promise<T> => {
  const dir = await mkdtemp(join(tmpdir(), `nightdog-${name}-`));
  return work(dir).finally(() => rm(dir, { recursive: true, force: true }));
};

export async function runScanner(scanner: Scanner, root: string, exec: Exec = liveExec, bin = scannerPath(scanner)): Promise<ScanResult> {
  if (!bin) throw new Error(`${BIN[scanner]} is not installed`);
  return { semgrep: runSemgrep, gitleaks: runGitleaks, osv: runOsv }[scanner](root, exec, bin);
}

async function runSemgrep(root: string, exec: Exec, bin: string): Promise<ScanResult> {
  return withTemp("semgrep", async (dir) => {
    const own = join(dir, "rules.json");
    await writeFile(own, JSON.stringify(ownRules()));
    // Semgrep leaves out folders named test, but under app/ or pages/ that is an address of the site. A file that is named is read.
    const live = await run("git", ["ls-files", "-z", "-co", "--exclude-standard", "--", "app", "pages", "src/app", "src/pages"], root, 20_000).then(
      (t) => t.split("\0").filter((f) => /\/tests?\//.test(f) && /\.[cm]?[jt]sx?$/.test(f) && !/\.(test|spec)\./.test(f) && existsSync(join(root, f))).slice(0, 200),
      () => [], // not a Git repo
    );
    // p/default: rules come from the registry; no code is sent (metrics off). --verbose: only then the JSON has the files that were too large.
    const scan = (...configs: string[]) => exec(bin, ["scan", ...configs.flatMap((c) => ["--config", c]), "--json", "--metrics=off", "--disable-version-check", "--verbose", "--timeout", "15", ".", ...live], root);
    let r = await scan("p/default", own);
    // Without the registry Semgrep stops with an error that names semgrep.dev, and scans nothing.
    // p/default stays first: the place of a rule set is in the id of its rules.
    const offline = r.code !== 0 && r.code !== 1 && /semgrep\.dev/i.test(r.stderr + r.stdout);
    if (offline) r = await scan(own);
    if (r.code !== 0 && r.code !== 1) throw failed("Semgrep", r);
    const gaps = semgrepGaps(r.stdout, root);
    const partial = [
      ...(offline ? ["Semgrep's own rules could not be downloaded; only Nightdog's rules ran"] : []),
      ...(gaps.error ? [`Semgrep stopped halfway: ${gaps.error}`] : []),
      ...(gaps.files.length ? [unread(gaps.files)] : []),
      ...(gaps.rules.length ? [`${gaps.rules.length} ${gaps.rules.length === 1 ? "rule" : "rules"} did not run`] : []),
    ].join("; ");
    const sees = (key: string) => {
      const [, rule, ...rest] = key.split(":");
      return !gaps.error && !(offline && !rule.startsWith(OWN)) && !gaps.rules.includes(rule) && !gaps.files.includes(rest.slice(0, -1).join(":"));
    };
    return { findings: parseSemgrep(r.stdout, root), ...(partial ? { partial, sees } : {}), ...(gaps.files.length ? { skipped: gaps.files } : {}) };
  });
}

async function runGitleaks(root: string, exec: Exec, bin: string): Promise<ScanResult> {
  return withTemp("gitleaks", async (dir) => {
    const read = async (args: string[], cwd: string, name: string) => {
      const report = join(dir, name);
      const r = await exec(bin, [...args, "--report-format", "json", "--report-path", report, "--redact", "--no-banner", "--exit-code", "0"], cwd);
      if (r.code !== 0) throw failed("Gitleaks", r);
      return readFile(report, "utf8").catch(() => "[]");
    };
    const history = parseGitleaks(await read(["detect", "--source", "."], root, "history.json"));
    try {
      return { findings: [...history, ...(await uncommitted(root, exec, dir, read, history))] };
    } catch (e) {
      return { findings: history, partial: `files that are not committed yet were not read: ${tooLong((e as Error).message, 120)}`, sees: (key) => !/:new:\d+$/.test(key) };
    }
  });
}

const inRepo = (dir: string): boolean => existsSync(join(dir, ".git")) || (dirname(dir) !== dir && inRepo(dirname(dir)));

// Keys in files that are changed or new. Gitleaks does not know .gitignore, where .env.local and .next stand, so Git makes the list.
// shortcut: a changed file whose history already has a key of this kind is that same problem; a second key of the kind is seen after the commit.
async function uncommitted(root: string, exec: Exec, dir: string, read: (args: string[], cwd: string, name: string) => Promise<string>, history: Finding[]): Promise<Finding[]> {
  const git = async (...args: string[]) => {
    const r = await exec("git", args, root);
    if (r.code !== 0) throw failed("Git", r);
    return r.stdout;
  };
  const repo = inRepo(root);
  let listed: string[];
  if (repo) listed = [await git("ls-files", "-mo", "--exclude-standard", "-z"), await git("diff", "--cached", "--name-only", "--relative", "-z")];
  else {
    // Not in Git yet: an empty repo elsewhere, so that a .gitignore still counts.
    await git("init", "-q", join(dir, "empty"));
    listed = [await git(`--git-dir=${join(dir, "empty", ".git")}`, "--work-tree=.", "ls-files", "-o", "--exclude-standard", "-z")];
  }
  const files: string[] = [];
  for (const f of new Set(listed.join("\0").split("\0")))
    if (f && !/(^|\/)node_modules\//.test(f) && (repo || !ENV.test(basename(f))) && (await lstat(join(root, f)).then((s) => s.isFile(), () => false))) files.push(f);
  if (!files.length) return [];

  // Gitleaks takes one folder: a folder of links to only these files, because .next or target can be gigabytes. The files are not copied.
  // Without the right to make links (Windows), or with rules of the project's own about paths, it reads the whole folder.
  const links = join(dir, "links");
  const linked = !existsSync(join(root, ".gitleaks.toml")) && (await linkAll(root, links, files).then(() => true, () => false));
  const report = linked ? await read(["dir", ".", "--follow-symlinks"], links, "new.json") : await read(["dir", "."], root, "new.json");
  const wanted = new Set(files);
  const prefix = repo && history.length ? (await git("rev-parse", "--show-prefix")).trim() : ""; // the history has paths from the top of the repo
  const known = new Set(history.map((f) => `${f.rule}:${f.file}`));
  const ignored = new Set((await readFile(join(root, ".gitleaksignore"), "utf8").catch(() => "")).split(/\r?\n/).map((l) => l.trim())); // file:rule:line; through a link Gitleaks does not recognise them
  return parseUncommitted(report, root).filter((f) => wanted.has(f.file!) && !known.has(`${f.rule}:${prefix}${f.file}`) && !ignored.has(`${f.file}:${f.rule}:${f.line}`));
}

async function linkAll(root: string, to: string, files: string[]) {
  for (const f of files) {
    const at = join(to, ...f.split("/"));
    await mkdir(dirname(at), { recursive: true });
    await symlink(join(root, ...f.split("/")), at, "file");
  }
}

async function runOsv(root: string, exec: Exec, bin: string): Promise<ScanResult> {
  // OSV-Scanner exits 1 when it finds something, 128 when there is no lockfile and 127 for any error, also when it only could not read
  // one of the lockfiles. v2 has `scan source`, v1 not.
  let r = await exec(bin, ["scan", "source", "-r", "--format", "json", "."], root);
  const skipped = unreadLocks(r.stderr, root);
  const done = () => [0, 1, 128].includes(r.code) || (r.code === 127 && !!skipped.length && r.stdout.trim().startsWith("{"));
  if (!done() && /unknown|not defined|usage|no help topic|not found|no such file/i.test(r.stderr)) r = await exec(bin, ["-r", "--format", "json", "."], root);
  if (!done()) throw failed("OSV-Scanner", r);
  const findings = r.code === 128 ? [] : parseOsv(r.stdout, root);
  if (!skipped.length) return { findings };
  const sees = (key: string) => !skipped.some((f) => key.replace(/:\d+$/, "").endsWith(`:${f}`));
  return { findings, partial: unread(skipped), skipped, sees };
}

// "Error during extraction: (extracting as javascript/packagelockjson) Users/me/app/package-lock.json: could not extract: …";
// more than one: each on a line of its own, after a tab. The path has no / in front.
export function unreadLocks(stderr: string, root: string): string[] {
  const base = `${root.split(sep).join("/").replace(/^(?:[a-z]:)?\/+/i, "")}/`;
  const paths = [...stderr.matchAll(/^(?:Error during extraction: \(extracting as [^)]+\) |\t)(\S.*?): /gm)].map((m) => m[1].split("\\").join("/"));
  return [...new Set(paths.map((p) => (p.includes(base) ? p.slice(p.indexOf(base) + base.length) : p)))].sort();
}
