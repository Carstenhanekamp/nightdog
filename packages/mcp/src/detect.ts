import { runScanner, scannerPath } from "@nightdog/adapters";
import { buildIssues, readIgnored, readMemory } from "@nightdog/core";
import { ProjectIndex } from "@nightdog/index";
import type { TaskProblem } from "@nightdog/protocol";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isIssueKey } from "./taskPrompt.ts";
import { readDocsReport } from "./docs.ts";
import { git } from "./verifyTask.ts";

// "The problem is no longer detected" (plan 0068): the same detection that found it, run again on a throwaway copy of the project (at).
// from: the commit the work started from. What is not found any more is only gone when it was there; else it stood in files the user
// has not pushed, which this copy does not have. The copy goes there for a second look, which costs a second scan.
// later: that, a file or rule the scanner could not read this time, and a live site, a domain, a CI run or the Git history, which a branch cannot show; also when a scanner is missing or fails.
export async function detectProblems(at: string, keys: string[], from: string, scan: typeof runScanner = runScanner, has = scannerPath): Promise<TaskProblem[]> {
  const known = keys.filter(isIssueKey);
  const now = await look(at, known, scan, has);
  const ignored = new Set((await readIgnored(at)).map((i) => i.key)); // what the user is fine with, such as a form anyone may fill in
  const kept = new Set(known.filter((k) => existsSync(join(at, fileOf(k))))); // before the copy goes to another commit
  const isSemgrep = (k: string) => k.startsWith("scanner:semgrep:");
  // A Semgrep key ends with the nth hit of a rule in a file, which shifts when an earlier one is solved: only fewer hits than at the start count.
  const unsure = known.filter((k) => now(k) && (isSemgrep(k) || !now(k)!.includes(k)));
  const before = unsure.length ? await git(at, ["checkout", "--force", "--detach", from]).then(() => look(at, unsure, scan, has), () => undefined) : undefined;
  const ruleOf = (k: string) => k.slice(0, k.lastIndexOf(":"));
  const count = (list: string[], key: string) => list.filter((k) => ruleOf(k) === ruleOf(key)).length;
  const gone = new Map<string, number>(); // per rule and file, how many hits went away
  return known.map((key): TaskProblem => {
    const found = now(key);
    if (!found) return { key, state: "later" };
    if (!isSemgrep(key) && found.includes(key)) return { key, state: "open" };
    const start = before?.(key);
    if (!start?.includes(key)) return { key, state: "later" };
    if (found.some((k) => !start.includes(k) && !ignored.has(k) && sameProblem(key, k, kept.has(key)))) return { key, state: "open" };
    if (!isSemgrep(key)) return { key, state: "gone" };
    const rule = ruleOf(key);
    const left = gone.get(rule) ?? count(start, key) - count(found, key);
    gone.set(rule, left - 1);
    return { key, state: left > 0 ? "gone" : "open" };
  });
}

const partsOf = (k: string): [rule: string, file: string, name: string] => {
  if (k.startsWith("scanner:semgrep:")) return [k.split(":").slice(0, 3).join(":"), k.split(":").slice(3, -1).join(":"), ""];
  const [source, kind, ...rest] = k.split(":");
  const at = rest.join(":");
  if (source === "docs") return [`docs:${kind}`, rest[0] ?? "", rest.slice(1).join(":")];
  const hash = at.lastIndexOf("#");
  return [`${source}:${kind}`, hash < 0 ? at : at.slice(0, hash), hash < 0 ? "" : at.slice(hash)];
};
const TABLE = /^access:(?:rls|policy)-/;
const fileOf = (key: string) => partsOf(key)[1];

// The same problem under another key: the file or the collection got another name, or a rule that let everyone change and create
// still lets everyone create. kept: the file is still there, so the same rule in another file is another problem.
export function sameProblem(was: string, now: string, kept: boolean): boolean {
  const [[rule, file, name], [rule2, file2, name2]] = [partsOf(was), partsOf(now)];
  if (!/^(payload|access|index|memory|docs|scanner:semgrep):/.test(was)) return false;
  if (rule === "payload:open-write" && rule2 === "payload:open-create") return name === name2;
  // A table: another rule that leaves it open, or another name for it, is no solution.
  if (TABLE.test(rule) && TABLE.test(rule2)) return name === name2 || (rule === rule2 && file === file2);
  if (rule === "access:public-secret" && rule === rule2) return name === name2; // another file still uses it
  return rule === rule2 && (file === file2 ? rule.startsWith("payload:") && name !== name2 : !kept && name === name2);
}

// Everything the sources of these keys find in this copy; per key the list it belongs in, or nothing when that source could not look.
async function look(at: string, keys: string[], scan: typeof runScanner, has: typeof scannerPath) {
  const isIndex = (k: string) => /^(index|payload|access|memory):/.test(k);
  // Not seen is not gone. A file that has another name now can be one of those that were not read.
  const scanned = async (s: "semgrep" | "osv") => {
    const r = keys.some((k) => k.startsWith(`scanner:${s}:`)) && has(s) ? await scan(s, at).catch(() => undefined) : undefined;
    const found = r?.findings.map((x) => `scanner:${x.key}`);
    return (key: string) => (found?.includes(key) || (r && (r.sees?.(key.slice("scanner:".length)) ?? true) && !(s === "semgrep" && r.skipped?.length && !existsSync(join(at, fileOf(key))))) ? found : undefined);
  };
  const docs = keys.some((k) => k.startsWith("docs:")) ? await readDocsReport(at).then((r) => (r.error ? undefined : r.issues.map((i) => i.key))) : undefined;
  const [indexed, semgrep, osv] = [keys.some(isIndex) ? await fromIndex(at, keys).catch(() => undefined) : undefined, ...(await Promise.all([scanned("semgrep"), scanned("osv")]))];
  return (key: string) => (isIndex(key) ? indexed?.(key) : key.startsWith("docs:") ? docs : key.startsWith("scanner:osv:") ? osv(key) : key.startsWith("scanner:semgrep:") ? semgrep(key) : undefined);
}

async function fromIndex(at: string, keys: string[]): Promise<(key: string) => string[] | undefined> {
  const dir = await mkdtemp(join(tmpdir(), "nightdog-index-")); // the copy is gone in a minute, so its index is not kept either
  const index = new ProjectIndex(at, dir);
  try {
    await index.update();
    const found = buildIssues(index.componentInfo(), null, [], [], [], await readMemory(at), await index.codeIssues(true)).map((i) => i.key);
    // A table whose access is set while a migration runs: not found does not mean closed.
    const unclear = keys.some((k) => TABLE.test(k)) ? (await index.supabaseTables()).filter((t) => t.rls === undefined).map((t) => `#${t.name}`) : [];
    return (key) => (TABLE.test(key) && unclear.includes(partsOf(key)[2]) ? undefined : found);
  } finally {
    index.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
