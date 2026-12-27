import type { ClaudeTask, Issue, TaskIssue, TaskProblem } from "@rigora/protocol";
import { explain, hidesCode, needsYou, safeLines } from "./issueText.ts";
import { isPackageIssue, keysOf, oneLine, promptData, taskWith } from "./taskPrompt.ts";
import { git } from "./verifyTask.ts";

// Choosing what to fix, the plan for it and the proof (plan 0077): the same facts for the text answers and for the panel in the chat.

export const placeOf = (p: Issue["place"]) => [p.file && (p.line ? `${p.file}:${p.line}` : p.file), p.branch, p.url].filter(Boolean).join("  ");
const line = (v: unknown, max = 200) => oneLine(v).slice(0, max);

export const aboutOf = (i: Issue): TaskIssue => ({ key: i.key, keys: keysOf(i), title: line(i.title), severity: i.severity, ...(i.place.file ? { file: i.place.file } : {}), ...(i.place.line ? { line: i.place.line } : {}) });

// What stands in the way of picking an issue, or nothing. you: the user first, then an agent can; only: nothing for an agent to do.
export function blockOf(i: Issue, tasks: ClaudeTask[]): { why: "you" | "only" | "package" | "task"; task?: string } | undefined {
  const task = taskWith(tasks, keysOf(i));
  if (task) return { why: "task", task: task.id };
  if (needsYou(i)) return { why: explain(i).claude ? "you" : "only" };
  return isPackageIssue(i.key) ? { why: "package" } : undefined;
}

export const PLAIN = 5; // on one page, to choose from
// Each issue in plain words, a few at a time. The number is what the user answers with; one that needs the user first has none.
export function formatPlain(issues: Issue[], tasks: ClaudeTask[], cursor = 0): string {
  const open = issues.filter((i) => !i.ignored);
  const lines = open.slice(cursor, cursor + PLAIN).map((i, n) => {
    const [e, block] = [explain(i), blockOf(i, tasks)];
    const note = {
      you: `The user first: ${e.you?.join(" ")} It can be picked once the user says that this is done.`,
      only: `Only the user can do this: ${e.you?.join(" ")}`,
      package: "A package: always a task of its own, never together with other issues.",
      task: `Already in task ${block?.task}.`,
    };
    return [`${block && block.why !== "package" ? "-" : `${cursor + n + 1}.`} ${line(i.title)}  (${i.severity})`, line(e.what, 300), ...(block ? [note[block.why]] : []), placeOf(i.place), `key ${promptData(i.key, 300)}`].filter(Boolean).join("\n   ");
  });
  const rest = open.length - cursor - PLAIN;
  return [...lines, ...(rest > 0 ? [`… ${rest} more; continue with cursor ${cursor + PLAIN}`] : [])].join("\n") || "No open issues.";
}

const byKey = (issues: Issue[], keys: string[]) => {
  const want = new Set(keys);
  return issues.filter((i) => !i.ignored && (want.has(i.key) || keysOf(i).some((k) => want.has(k))));
};
export const MAX_PICKS = 8; // a task has at most eight steps, and each issue is one

// What happens to the issues the user picked. Nothing is stored or started.
export function formatPlan(issues: Issue[], tasks: ClaudeTask[], keys: string[]): string {
  const found = byKey(issues, keys);
  const known = new Set(found.flatMap((i) => [i.key, ...keysOf(i)]));
  const lines = found.map((i, n) => {
    const [e, block] = [explain(i), blockOf(i, tasks)];
    return [
      `${n + 1}. ${line(i.title)}`,
      placeOf(i.place),
      ...(block?.why === "task" ? [`Already in task ${block.task}: leave it out.`] : []),
      ...(e.claude ? [`You do: ${e.claude}`] : ["Nothing for you to do here."]),
      ...(e.you ? [`The user does${block?.why === "you" ? " first" : ""}: ${e.you.join(" ")}`] : []),
      ...(e.claude ? [`Then Rigora checks it: ${e.check}`] : []),
      `key ${promptData(i.key, 300)}`,
    ].filter(Boolean).join("\n   ");
  });
  const gone = keys.filter((k) => !known.has(k));
  return [
    ...lines,
    ...(gone.length ? [`Not in the list now, so already gone or never there: ${gone.map((k) => promptData(k, 300)).join(", ")}`] : []),
    ...(found.length > MAX_PICKS ? [`A task has at most ${MAX_PICKS} steps: ask the user which ${MAX_PICKS} come first.`] : []),
    ...(found.length ? ["On a branch of its own; the user merges it. Nothing has changed yet: wait for the user's yes."] : []),
  ].join("\n");
}

// The outcome per issue the task was about. A row with several findings is only gone when each of them is.
export type Outcome = { key: string; title?: string; state: TaskProblem["state"]; diff?: string[] };
export function outcomesOf(problems: TaskProblem[], about: TaskIssue[] = []): Outcome[] {
  const state = (list: TaskProblem[]): TaskProblem["state"] => (["open", "later"] as const).find((s) => list.some((p) => p.state === s)) ?? "gone";
  const rows = about.flatMap((a): Outcome[] => {
    const mine = problems.filter((p) => a.keys.includes(p.key));
    if (!mine.length) return [];
    const s = mine.length < a.keys.length && state(mine) === "gone" ? "later" : state(mine); // not every finding was looked at
    return [{ key: a.key, title: a.title, state: s, ...(s === "gone" && mine[0].diff ? { diff: mine[0].diff } : {}) }];
  });
  const named = new Set(about.flatMap((a) => a.keys));
  return [...rows, ...problems.filter((p) => !named.has(p.key))];
}

const DIFF_MAX = 8; // lines; more is no longer a look at one glance
// The lines before and after of the change that solved this issue: the one over its line, or the only one in the file.
export async function diffOf(folder: string, from: string, commit: string, prefix: string, i: TaskIssue): Promise<string[] | undefined> {
  if (!i.file || hidesCode(i)) return undefined;
  const text = await git(folder, ["diff", "--no-color", "--no-ext-diff", "-U0", from, commit, "--", `:(top,literal)${prefix}${i.file}`]).then((r) => r.stdout, () => "");
  const hunks = text.split(/^(?=@@ )/m).slice(1).map((h) => {
    const [, start, count = "1"] = /^@@ -(\d+)(?:,(\d+))?/.exec(h) ?? [];
    return { start: Number(start), count: Number(count), lines: h.split("\n").slice(1).filter((l) => /^[-+]/.test(l)) };
  });
  const hunk = hunks.find((h) => i.line && h.start <= i.line && i.line < h.start + h.count) ?? (hunks.length === 1 ? hunks[0] : undefined);
  if (!hunk?.lines.length || hunk.lines.length > DIFF_MAX) return undefined;
  const side = (sign: string) => safeLines(hunk.lines.filter((l) => l[0] === sign).map((l) => l.slice(1))).map((l) => sign + line(l));
  return [...side("-"), ...side("+")];
}
