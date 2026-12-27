import type { CheckRow, ClaudeTask, Issue, TaskIssue } from "@nightdog/protocol";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { codeMark, explain, hidesCode, holdsSecret, looksLikeKey, NOT_SHOWN, secretLines, titleOf } from "./issueText.ts";
import { mainFolder } from "./judge.ts";
import { KEY_MAX, type IssuePanel, type PanelIssue, type PanelLine, type PanelTask } from "./panel/data.ts";
import { blockOf, outcomesOf, placeOf } from "./picks.ts";
import { readLines } from "./readLines.ts";
import { scanSecurity } from "./security.ts";
import { CHECK_LABEL, isOurs, oneLine, stemOf } from "./taskPrompt.ts";
import { CHECK_MAX, readTasks, stopTask } from "./tasks.ts";

// What the panel in the chat shows and what its buttons do here (plan 0077): read, stop a task, scan again. Nothing else changes.

const LIST = 40; // issues; the app has the rest
const cut = (v: unknown, max = 300) => oneLine(v).slice(0, max);

export interface PanelAsk { path?: string; task?: string; keys?: string[]; since?: number; list?: boolean; stop?: boolean; scan?: boolean }
type ReadList = () => Promise<{ issues: Issue[]; checks: CheckRow[]; tasks: ClaudeTask[] }>;

const scans = new Set<string>(); // folders the installed scanners are looking at now; they can take minutes, so the panel asks again
function scan(home: string): void {
  if (scans.has(home)) return;
  scans.add(home);
  void scanSecurity(home).catch(() => {}).finally(() => scans.delete(home)); // what failed or is missing stands in the list of checks
}

// The last look at everything that is shown: a key in a title, a file name or an address. The folder is the user's own, and path goes back to the server.
const shown = <T>(v: T): T => JSON.parse(JSON.stringify(v), (k, x) => (typeof x === "string" && k !== "path" && k !== "folder" && looksLikeKey(x) ? NOT_SHOWN : x));
export const readPanel = async (cwd: string, a: PanelAsk, readList: ReadList): Promise<IssuePanel> => shown(await read(cwd, a, readList));

async function read(cwd: string, a: PanelAsk, readList: ReadList): Promise<IssuePanel> {
  const [at, path] = [Date.now(), resolve(cwd, a.path ?? ".")];
  const none = { path, at, issues: [], total: 0, checks: [] };
  if (!existsSync(join(path, "package.json"))) return { ...none, list: true, folder: path };
  const home = await mainFolder(path).catch(() => path); // tasks and scans belong to the project, also from a worktree
  if (a.stop && a.task) {
    const task = (await readTasks(home)).find((t) => t.id === a.task);
    if (task && isOurs(task)) throw new Error("Nightdog started this task: stop it in the app");
    await stopTask(home, a.task, true);
  }
  if (a.scan) scan(home);
  const scanning = scans.has(home) ? { scanning: true } : {};
  const tasks = await readTasks(home);
  const task = (a.since && a.keys?.length ? newest(tasks, a.keys, a.since) : undefined) ?? (a.task ? tasks.find((t) => t.id === a.task) : undefined);
  if (a.task && !task) throw new Error(`No task ${cut(a.task, 20)}`);
  const about = task ? { task: taskOf(task, at) } : {};
  if (!a.list) return { ...none, list: false, ...about, ...scanning };
  const { issues, checks, tasks: now } = await readList();
  const open = issues.filter((i) => !i.ignored);
  const wanted = new Set(a.keys?.map(stemOf));
  const some = open.filter((i, n) => n < LIST || wanted.has(stemOf(i.key))); // what was picked is never cut off, else it would look solved
  return {
    path,
    at,
    list: true,
    issues: await Promise.all(some.map((i) => issueOf(path, i, now))),
    total: open.length,
    checks: checks.map((c) => ({ label: CHECK_LABEL[c.id], state: c.state, ...(c.note ? { note: safe(c.note) } : {}), ...(c.missing ? { missing: true } : {}) })),
    ...about,
    ...scanning,
  };
}

// The task the agent opened after Start: for one of these issues, and not one that was there before.
function newest(tasks: ClaudeTask[], keys: string[], since: number): ClaudeTask | undefined {
  const wanted = new Set(keys.map(stemOf));
  return tasks.filter((t) => t.created >= since && [...t.issues, ...(t.about ?? []).map((a) => a.key)].some((k) => wanted.has(stemOf(nameOf(k))))).sort((a, b) => b.created - a.created)[0];
}

// A key that holds a secret, or is too long for a message, gets a name of its own: the issue is shown but cannot be picked here.
const fits = (key: string) => !looksLikeKey(key) && JSON.stringify(key).length <= KEY_MAX;
const nameOf = (key: string) => (fits(key) ? key : `hidden:${createHash("sha256").update(key).digest("hex").slice(0, 12)}`);

const safe = (v: string) => (holdsSecret(cut(v)) ? NOT_SHOWN : cut(v));

async function issueOf(root: string, i: Issue, tasks: ClaudeTask[]): Promise<PanelIssue> {
  const [block, text] = [fits(i.key) ? blockOf(i, tasks) : { why: "name" as const }, explain(i)];
  const code = i.place.line && !hidesCode(i) ? await lines(root, i).catch(() => undefined) : undefined;
  return {
    key: nameOf(i.key),
    title: cut(titleOf(i), 200),
    severity: i.severity,
    place: placeOf(i.place),
    text: text.said ? { ...text, said: cut(text.said) } : text,
    ...(hidesCode(i) || code?.at(-1)?.text === NOT_SHOWN ? { hidden: true } : code ? { lines: code } : {}),
    ...(block ? { block } : {}),
  };
}

// The line itself and the one above it.
async function lines(root: string, i: Issue): Promise<PanelLine[] | undefined> {
  const [at, read] = [i.place.line!, await readLines(root, i.place.file ?? "", i.place.line!)];
  return read?.lines
    .map((text, n): PanelLine => ({ n: read.from + n, text }))
    .filter((l) => l.n === at || (l.n === at - 1 && l.text.trim()))
    .map((l) => {
      const mark = l.n === at && l.text !== NOT_SHOWN ? codeMark(i, l.text) : undefined;
      return { ...l, ...(l.n === at ? { bad: true } : {}), ...(mark ? { mark } : {}) };
    });
}

function taskOf(t: ClaudeTask, now: number): PanelTask {
  // What the task has no title of stands there by its key: opened by the app or an older version, or gone from the list when the agent opened it.
  const known = new Set((t.about ?? []).flatMap((i) => i.keys));
  const at = (i: TaskIssue) => t.issues.findIndex((k) => i.keys.includes(k)); // the order of the steps
  const about: TaskIssue[] = [...(t.about ?? []), ...t.issues.filter((k) => !known.has(k)).map((k): TaskIssue => ({ key: k, keys: [k], title: k, severity: "warning" }))].sort((a, b) => at(a) - at(b));
  const result = new Map(outcomesOf(t.problems ?? [], about).map((o) => [o.key, o]));
  return {
    id: t.id,
    state: t.state,
    steps: t.steps?.length ?? 0,
    done: t.done ?? 0,
    created: t.created,
    updated: t.updated,
    rows: about.map((a) => {
      const issue: Issue = { key: a.key, title: a.title, severity: a.severity, place: {} } as Issue;
      const o = result.get(a.key);
      return { key: nameOf(a.key), title: cut(titleOf(issue), 200), severity: a.severity, text: explain(issue), ...(o ? { state: o.state } : {}), ...(o?.diff ? { diff: o.diff } : {}) };
    }),
    ...(t.note ? { note: safe(t.note) } : {}),
    ...(t.pr ? { pr: safe(t.pr) } : {}),
    ...(t.checks ? { checks: t.checks.map((c) => ({ ...c, name: cut(c.name, 60) })) } : {}),
    ...(t.checking && now - t.checking < CHECK_MAX ? { checking: true } : {}),
    ...(t.deploy?.length ? { deploy: secretLines(t.deploy.map((d) => cut(d))).map((secret, n) => (secret ? NOT_SHOWN : cut(t.deploy![n]))) } : {}),
    ...(t.fresh ? { fresh: t.fresh } : {}),
    ...(t.merged ? { merged: true } : {}),
    ...(isOurs(t) ? { own: true } : {}),
  };
}
