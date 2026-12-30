import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetFor, installScanner, parseGitleaks, parseOsv, parseSemgrep, parseUncommitted, runScanner, type Exec } from "./scanners.ts";

// Shapes as Semgrep 1.x, Gitleaks 8.x and OSV-Scanner 2.x print them, trimmed.
const semgrep = JSON.stringify({
  results: [
    { check_id: "javascript.express.security.audit.xss", path: "./app/api/x/route.ts", start: { line: 31 }, extra: { message: "User input flows into HTML. Escape it first.", severity: "ERROR" } },
    { check_id: "js.cookie-no-samesite", path: "lib/session.ts", start: { line: 12 }, extra: { message: "Cookie without SameSite", severity: "INFO" } },
  ],
  errors: [],
});
const gitleaks = JSON.stringify([{ RuleID: "stripe-access-token", Description: "Stripe Access Token", File: ".env.example", StartLine: 3, Commit: "7a1c0e2f9b", Secret: "REDACTED", Fingerprint: "x" }]);
const osv = JSON.stringify({
  results: [
    {
      source: { path: "/repo/package-lock.json", type: "lockfile" },
      packages: [
        {
          package: { name: "sharp", version: "0.32.0", ecosystem: "npm" },
          vulnerabilities: [
            { id: "GHSA-54xq", aliases: ["CVE-2023-4863"], summary: "sharp vulnerability in libwebp", database_specific: { severity: "HIGH" }, affected: [{ package: { name: "sharp" }, ranges: [{ events: [{ introduced: "0" }, { fixed: "0.32.6" }] }] }] },
            { id: "CVE-2023-4863", aliases: ["GHSA-54xq"], summary: "dup" },
          ],
          groups: [{ ids: ["GHSA-54xq", "CVE-2023-4863"], max_severity: "8.8" }],
        },
        { package: { name: "left", version: "1.0.0" }, vulnerabilities: [{ id: "OSV-1", summary: "x" }], groups: [{ ids: ["OSV-1"], max_severity: "3.1" }] },
      ],
    },
  ],
});

describe("scanners", () => {
  it("reads Semgrep, Gitleaks and OSV-Scanner output", () => {
    expect(parseSemgrep(semgrep, "/repo")).toEqual([
      { key: "semgrep:javascript.express.security.audit.xss:app/api/x/route.ts:1", source: "semgrep", rule: "javascript.express.security.audit.xss", title: "User input flows into HTML.", severity: "high", file: "app/api/x/route.ts", line: 31, detail: "User input flows into HTML. Escape it first." },
      expect.objectContaining({ severity: "low", file: "lib/session.ts", title: "Cookie without SameSite" }),
    ]);
    expect(parseGitleaks(gitleaks)).toEqual([expect.objectContaining({ key: "gitleaks:stripe-access-token:.env.example:7a1c0e2:3", severity: "critical", commit: "7a1c0e2", title: "Stripe Access Token in Git history" })]);
    expect(parseGitleaks(gitleaks)[0]).not.toHaveProperty("secret");
    const found = parseOsv(osv, "/repo");
    expect(found).toHaveLength(2); // the CVE alias is not a second finding
    expect(found[0]).toMatchObject({ key: "osv:GHSA-54xq:sharp:package-lock.json", rule: "GHSA-54xq", severity: "high", file: "package-lock.json", package: "sharp@0.32.0", fix: "Update sharp to 0.32.6 or newer." }); // groupPackages reads the version from this sentence
    expect(found[1]).toMatchObject({ severity: "low", package: "left@1.0.0" });
    const next = (version: string) => parseOsv(JSON.stringify({ results: [{ source: { path: "/repo/package-lock.json" }, packages: [{ package: { name: "next", version }, vulnerabilities: [{ id: "G", affected: [{ package: { name: "next" }, ranges: [{ type: "SEMVER", events: [{ introduced: "15.0.0" }, { fixed: "15.2.3" }] }, { type: "SEMVER", events: [{ introduced: "11.0.0" }, { fixed: "12.3.5" }] }] }] }] }] }] }), "/repo")[0].fix;
    expect([next("15.1.0"), next("11.1.4")]).toEqual(["Update next to 15.2.3 or newer.", "Update next to 12.3.5 or newer."]);
  });

  it("keys two copies of a package in one lockfile apart", () => {
    const pkg = (version: string) => ({ package: { name: "brace-expansion", version }, vulnerabilities: [{ id: "GHSA-q2hr" }] });
    const keys = parseOsv(JSON.stringify({ results: [{ source: { path: "/repo/package-lock.json" }, packages: [pkg("1.1.11"), pkg("2.0.1")] }] }), "/repo").map((f) => f.key);
    expect(keys).toEqual(["osv:GHSA-q2hr:brace-expansion:package-lock.json", "osv:GHSA-q2hr:brace-expansion:package-lock.json:2"]);
  });

  it("keys Semgrep findings without line numbers, so an edit above keeps them", () => {
    const at = (lines: number[]) => parseSemgrep(JSON.stringify({ results: lines.map((line) => ({ check_id: "r", path: "a.ts", start: { line }, extra: { message: "m", severity: "HIGH" } })) }), "/repo");
    expect(at([10, 20]).map((f) => f.key)).toEqual(at([14, 24]).map((f) => f.key));
    expect(at([10])[0].severity).toBe("high");
  });

  it("treats OSV's exit codes and falls back to the v1 command line", async () => {
    const calls: string[][] = [];
    const exec = (answers: { code: number; stdout?: string }[]): Exec => async (_bin, args) => (calls.push(args), { stdout: "", stderr: "unknown command", ...answers.shift()! });
    expect(await runScanner("osv", "/repo", exec([{ code: 1, stdout: osv }]), "/bin/osv-scanner")).toMatchObject({ findings: [{}, {}] });
    expect(await runScanner("osv", "/repo", exec([{ code: 128 }]), "/bin/osv-scanner")).toEqual({ findings: [] });
    // A real failure of v2 (no network) is not run again as v1.
    await expect(runScanner("osv", "/repo", async () => ({ code: 127, stdout: "", stderr: "dial tcp: no route to host" }), "/bin/osv-scanner")).rejects.toThrow("OSV-Scanner stopped with code 127");
    calls.length = 0;
    expect(await runScanner("osv", "/repo", exec([{ code: 2 }, { code: 0, stdout: "{}" }]), "/bin/osv-scanner")).toEqual({ findings: [] });
    expect(calls[1]).toEqual(["-r", "--format", "json", "."]);
    await expect(runScanner("semgrep", "/repo", exec([{ code: 2 }]), "/bin/semgrep")).rejects.toThrow("Semgrep stopped with code 2: unknown command");
    await expect(runScanner("gitleaks", "/repo", exec([]), "")).rejects.toThrow("not installed"); // "" and not undefined: the default would find an installed one
  });
});

// Semgrep 1.189.0, with --verbose: a file with a syntax error, one over 1 MB, a rule that took too long, and what was left out on purpose.
const gaps = {
  errors: [
    { code: 3, level: "warn", type: ["PartialParsing", [{ path: "broken.ts", start: { line: 1, col: 16, offset: 0 }, end: { line: 1, col: 21, offset: 5 } }]], message: "Syntax error at line broken.ts:1:\n `= {{{` was unexpected", path: "broken.ts" },
    { code: 2, level: "warn", type: "Timeout", rule_id: "tmp.x1.nightdog.slow", message: "Timeout when running nightdog.slow on slow.ts:\n ", path: "slow.ts" },
  ],
  paths: {
    scanned: ["a.ts", "broken.ts", "slow.ts"],
    skipped: [
      { path: "big.ts", reason: "exceeded_size_limit" },
      { path: "package-lock.json", reason: "exceeded_size_limit" },
      { path: "public/app.min.js", reason: "exceeded_size_limit" },
      { path: "tests", reason: "semgrepignore_patterns_match" },
      { path: "broken.ts", reason: "analysis_failed_parser_or_internal_error" },
      { path: "slow.ts", reason: "analysis_failed_parser_or_internal_error" },
    ],
  },
};

describe("Semgrep with Nightdog's own rules", () => {
  const hit = (check_id: string) => ({ check_id, path: "a.ts", start: { line: 1 }, extra: { message: "m", severity: "ERROR" } });
  const run = (exec: Exec) => runScanner("semgrep", "/repo", exec, "/bin/semgrep");

  it("runs both sets, and keys its own rules without the folder of the rule file", async () => {
    let rules: { id: string }[] = [];
    const r = await run(async (_bin, args) => {
      const configs = args.flatMap((a, i) => (args[i - 1] === "--config" ? [a] : []));
      expect(configs[0]).toBe("p/default");
      expect(args).toContain("--metrics=off");
      rules = JSON.parse(await readFile(configs[1], "utf8")).rules;
      return { code: 0, stderr: "", stdout: JSON.stringify({ results: [hit("javascript.lang.security.eval"), hit("private.var.folders.nightdog-semgrep-Ab1.nightdog.ssrf")], errors: [], paths: { scanned: ["a.ts"] } }) };
    });
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((x) => /^nightdog\.(?!nightdog)/.test(x.id))).toBe(true);
    expect(r.findings.map((f) => f.key)).toEqual(["semgrep:javascript.lang.security.eval:a.ts:1", "semgrep:nightdog.ssrf:a.ts:1"]);
    expect(r).not.toHaveProperty("partial");
  });

  it("names the files it did not read, but not those left out on purpose", async () => {
    const r = await run(async () => ({ code: 0, stderr: "", stdout: JSON.stringify({ results: [], ...gaps }) }));
    expect(r).toMatchObject({ partial: "3 files not fully read: big.ts, broken.ts and 1 more", skipped: ["big.ts", "broken.ts", "slow.ts"] });
    expect(["semgrep:x:broken.ts:1", "semgrep:nightdog.x:big.ts:2", "semgrep:x:a.ts:1"].map((k) => r.sees!(k))).toEqual([false, false, true]);
  });

  it("runs its own rules alone without the registry, and says so", async () => {
    const calls: string[][] = [];
    const r = await run(async (_bin, args) => (calls.push(args), args.includes("p/default") ? { code: 2, stdout: "", stderr: "requests.exceptions.ProxyError: HTTPSConnectionPool(host='semgrep.dev', port=443): Max retries exceeded with url: /c/p/default" } : { code: 0, stderr: "", stdout: JSON.stringify({ results: [hit("tmp.nightdog.ssrf")] }) }));
    expect(calls).toHaveLength(2);
    expect(r.partial).toBe("Semgrep's own rules could not be downloaded; only Nightdog's rules ran");
    expect(r.findings).toHaveLength(1);
    expect([r.sees!("semgrep:nightdog.ssrf:b.ts:1"), r.sees!("semgrep:javascript.x:b.ts:1")]).toEqual([true, false]);
  });

  it("knows that a rule did not run", async () => {
    const r = await run(async () => ({ code: 0, stderr: "", stdout: JSON.stringify({ results: [], errors: [{ code: 2, level: "error", type: "Rule parse error", rule_id: "tmp.nightdog.bad", message: "Rule parse error in rule nightdog.bad" }] }) }));
    expect(r.partial).toBe("1 rule did not run");
    expect([r.sees!("semgrep:nightdog.bad:a.ts:1"), r.sees!("semgrep:nightdog.ok:a.ts:1")]).toEqual([false, true]);
  });
});

describe("Gitleaks on files that are not committed yet", () => {
  // As `gitleaks dir --redact --follow-symlinks` 8.30.1 prints it: File is where the link points, Match keeps the text around the key.
  const found = (file: string, root = "/repo") => ({ RuleID: "stripe-access-token", Description: "Found a Stripe Access Token, posing a risk to payment processing services and sensitive financial data.", StartLine: 1, Match: "k = 'REDACTED'", Secret: "REDACTED", File: join(root, ...file.split("/")), SymlinkFile: file, Commit: "", Fingerprint: "x" });
  let root: string;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: root });
  const put = async (file: string, text = "x") => (await mkdir(join(root, ...file.split("/").slice(0, -1)), { recursive: true }), writeFile(join(root, ...file.split("/")), text));
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "nightdog-uncommitted-")));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  // Real Git, and a Gitleaks that says every file it is given holds a key.
  const looked: string[] = [];
  const fake = (history: object[] = [], dirFails = false): Exec => async (bin, args, cwd) => {
    if (bin === "git") return { code: 0, stdout: execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString(), stderr: "" };
    const report = args[args.indexOf("--report-path") + 1];
    expect(args).toContain("--redact");
    if (args[0] === "detect") await writeFile(report, JSON.stringify(history));
    else if (dirFails) return { code: 1, stdout: "", stderr: "disk error" };
    else {
      const files = (await readdir(cwd, { recursive: true, withFileTypes: true })).filter((e) => e.isSymbolicLink()).map((e) => join(e.parentPath, e.name));
      for (const f of files) expect(await readlink(f)).toContain(root); // links, never a copy of a file with a key
      const names = files.map((f) => f.slice(cwd.length + 1).split(/[\\/]/).join("/"));
      looked.splice(0, Infinity, ...names.sort());
      await writeFile(report, JSON.stringify(names.map((n) => found(n, root))));
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  const run = (exec: Exec) => runScanner("gitleaks", root, exec, "/bin/gitleaks");

  it.skipIf(process.platform === "win32")("reads new, changed and staged files, not what Git ignores or what did not change", async () => {
    git("init", "-q");
    await put(".gitignore", ".env.local\n.next\nnode_modules\n");
    await put("same.ts");
    await put("changed.ts");
    git("add", ".");
    git("commit", "-qm", "a");
    await put("changed.ts", "y");
    await put("lib/new é.ts");
    await put("staged.ts");
    git("add", "staged.ts");
    for (const f of [".env.local", ".next/a.js", "node_modules/x/i.js"]) await put(f);
    const r = await run(fake([{ RuleID: "stripe-access-token", Description: "Stripe", File: "changed.ts", StartLine: 1, Commit: "abcdef1234" }]));
    expect(looked).toEqual(["changed.ts", "lib/new é.ts", "staged.ts"]);
    expect(r.findings.map((f) => f.key)).toEqual(["gitleaks:stripe-access-token:changed.ts:abcdef1:1", "gitleaks:stripe-access-token:lib/new é.ts:new:1", "gitleaks:stripe-access-token:staged.ts:new:1"]); // the key of changed.ts is in the history already
    expect(r).not.toHaveProperty("partial");
    await put(".gitleaksignore", "staged.ts:stripe-access-token:1\n");
    expect((await run(fake())).findings.map((f) => f.file)).not.toContain("staged.ts");
  });

  it.skipIf(process.platform === "win32")("reads a folder without Git, and leaves the folder as it was", async () => {
    await put(".gitignore", "private.ts\n");
    for (const f of ["a.ts", "private.ts", ".env", "node_modules/x/i.js"]) await put(f);
    expect((await run(fake())).findings.map((f) => f.file)).toEqual([".gitignore", "a.ts"]);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });

  it("keeps the history when the files could not be read, and says so", async () => {
    git("init", "-q");
    await put("a.ts");
    const r = await run(fake([], true));
    expect(r).toMatchObject({ findings: [], partial: "files that are not committed yet were not read: Gitleaks stopped with code 1: disk error" });
    expect([r.sees!("gitleaks:x:a.ts:new:1"), r.sees!("gitleaks:x:a.ts:abcdef1:1")]).toEqual([false, true]);
  });

  it("tells what to do without the value, and keys without a line", () => {
    const [a, env] = parseUncommitted(JSON.stringify([found("lib/pay.ts"), found("web/.env")]), "/repo").sort((x, y) => x.file!.localeCompare(y.file!));
    expect(a).toEqual({ key: "gitleaks:stripe-access-token:lib/pay.ts:new:1", source: "gitleaks", rule: "stripe-access-token", title: "Found a Stripe Access Token in a file that is not committed yet", severity: "critical", file: "lib/pay.ts", line: 1, fix: expect.stringContaining("Take the key out of this file before you commit") });
    expect(env.fix).toContain("Add .env to .gitignore");
  });
});

describe("OSV-Scanner on malware, development packages and broken lockfiles", () => {
  // As v2.7.1 prints it, from a local database: dependency_groups is left out for a package that production uses.
  const npm = (name: string, id: string, more: { groups?: string[]; fixed?: string; severity?: string; db?: object; aliases?: string[]; ids?: string[] } = {}) => ({
    package: { name, version: "1.0.0", ecosystem: "npm" },
    ...(more.groups ? { dependency_groups: more.groups } : {}),
    vulnerabilities: [{ id, summary: `${id} in ${name}`, database_specific: { severity: more.severity ?? "HIGH", ...more.db }, affected: [{ package: { ecosystem: "npm", name }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, ...(more.fixed ? [{ fixed: more.fixed }] : [])] }] }] }],
    groups: [{ ids: more.ids ?? [id], aliases: more.aliases ?? [id], max_severity: "" }],
  });
  const parse = (...packages: object[]) => parseOsv(JSON.stringify({ results: [{ source: { path: "/repo/package-lock.json", type: "lockfile" }, packages }] }), "/repo");

  it("calls malware critical, also in development, with the advice to replace keys", () => {
    const found = parse(npm("debug", "MAL-2025-46969", { groups: ["dev"], severity: "LOW" }), npm("chalk", "GHSA-x", { aliases: ["GHSA-x", "MAL-2"], fixed: "1.0.1" }), npm("ua", "GHSA-y", { db: { cwe_ids: ["CWE-506"] } }));
    expect(found.map((f) => [f.key, f.severity, f.title])).toEqual([
      ["osv:MAL-2025-46969:debug:package-lock.json", "critical", "Malware in debug"],
      ["osv:GHSA-x:chalk:package-lock.json", "critical", "Malware in chalk"],
      ["osv:GHSA-y:ua:package-lock.json", "critical", "Malware in ua"],
    ]);
    expect(found[0].fix).toBe("Remove debug@1.0.0 and replace every key and password this computer and your builds could read.");
    expect(found[1].fix).toMatch(/ It is not in 1\.0\.1\.$/);
    expect(found[0].detail).not.toContain("Only used for development");
  });

  it("counts a leak one level lower only when the lockfile says it is just for development", () => {
    const level = (severity: string, groups?: string[]) => parse(npm("x", "GHSA-1", { severity, groups }))[0];
    expect(["CRITICAL", "HIGH", "MODERATE", "LOW"].map((s) => level(s, ["dev"]).severity)).toEqual(["high", "medium", "low", "low"]);
    expect(level("HIGH", ["dev"]).detail).toMatch(/^Only used for development\. GHSA-1/);
    expect([level("HIGH"), level("HIGH", ["optional"]), level("HIGH", ["dev", "optional"])].map((f) => f.severity)).toEqual(["high", "high", "high"]);
    expect(level("HIGH", ["dev"]).key).toBe(level("HIGH").key);
  });

  it("names a lockfile that could not be read", async () => {
    const head = "Error during extraction: (extracting as javascript/packagelockjson) ";
    const run = (code: number, stdout: string, stderr: string) => runScanner("osv", "/home/me/app", async () => ({ code, stdout, stderr }), "/bin/osv-scanner");
    const one = await run(1, JSON.stringify({ results: [] }), `Scanning dir .\n${head}home/me/app/bad/package-lock.json: could not extract: invalid character 'n' looking for beginning of object key string\n`);
    expect(one).toMatchObject({ partial: "1 file not fully read: bad/package-lock.json", skipped: ["bad/package-lock.json"] });
    expect(["osv:G:x:bad/package-lock.json", "osv:G:x:bad/package-lock.json:2", "osv:G:x:package-lock.json"].map((k) => one.sees!(k))).toEqual([false, false, true]);
    const two = `${head}\n\thome/me/app/a/package-lock.json: could not extract: x\n\thome/me/app/b/package-lock.json: could not extract: y\n`;
    expect((await run(127, '{ "results": [] }', two)).skipped).toEqual(["a/package-lock.json", "b/package-lock.json"]); // the others are read
    expect((await run(128, "", `${two}No package sources found, --help for usage information.\n`)).skipped).toHaveLength(2);
    await expect(run(127, "", two)).rejects.toThrow("code 127");
  });
});

describe("installScanner", () => {
  let dir: string;
  const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name);
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const serve = (b: Buffer) => (async () => new Response(new Uint8Array(b))) as unknown as typeof fetch;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "nightdog-tools-"));
    process.env.NIGHTDOG_TOOLS_DIR = dir;
  });
  afterEach(async () => {
    delete process.env.NIGHTDOG_TOOLS_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it("has a release for each desktop OS and processor", () => {
    for (const p of ["darwin", "linux", "win32"] as const) for (const a of ["arm64", "x64"] as const) for (const s of ["gitleaks", "osv"] as const) expect(assetFor(s, p, a)?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(assetFor("osv", "win32", "x64")?.url).toMatch(/osv-scanner_windows_amd64\.exe$/);
    expect(assetFor("gitleaks", "freebsd", "x64")).toBeUndefined();
  });

  it("refuses a download whose checksum differs and installs nothing", async () => {
    const asset = { url: "https://example.test/osv-scanner", sha256: "0".repeat(64), archive: false };
    await expect(installScanner("osv", { fetch: serve(Buffer.from("evil")), asset })).rejects.toThrow(/checksum/);
    expect(existsSync(join(dir, "bin"))).toBe(false);
  });

  it("installs a plain binary and an archive into the tools folder", async () => {
    const bin = Buffer.from("osv");
    await installScanner("osv", { fetch: serve(bin), asset: { url: "https://example.test/osv-scanner", sha256: sha(bin), archive: false } });
    expect(await readFile(join(dir, "bin", exe("osv-scanner")), "utf8")).toBe("osv");

    const src = await mkdtemp(join(tmpdir(), "nightdog-src-"));
    await writeFile(join(src, exe("gitleaks")), "gl");
    execFileSync("tar", ["-czf", join(src, "g.tar.gz"), "-C", src, exe("gitleaks")]);
    const archive = await readFile(join(src, "g.tar.gz"));
    await installScanner("gitleaks", { fetch: serve(archive), asset: { url: "https://example.test/g.tar.gz", sha256: sha(archive), archive: true } });
    expect(await readFile(join(dir, "bin", exe("gitleaks")), "utf8")).toBe("gl");
    await rm(src, { recursive: true, force: true });
  });
});

it("reports one problem once, and names routes in a folder called test, which Semgrep would leave out", async () => {
  const hit = { check_id: "r", path: "app/a.ts", start: { line: 1, col: 1 }, end: { line: 1, col: 9 }, extra: { message: "m", severity: "ERROR" } };
  expect(parseSemgrep(JSON.stringify({ results: [hit, hit, { ...hit, start: { line: 2, col: 1 } }] }), "/p").map((f) => f.key)).toEqual(["semgrep:r:app/a.ts:1", "semgrep:r:app/a.ts:2"]);
  const root = mkdtempSync(join(tmpdir(), "nightdog-testdir-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const f of ["app/api/test/route.ts", "app/api/test/route.test.ts", "lib/test/x.ts"]) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), "1");
  }
  let args: string[] = [];
  await runScanner("semgrep", root, async (_bin, a) => ((args = a), { code: 0, stdout: '{"results":[]}', stderr: "" }), "/bin/semgrep");
  expect(args.slice(args.indexOf(".") + 1)).toEqual(["app/api/test/route.ts"]);
});
