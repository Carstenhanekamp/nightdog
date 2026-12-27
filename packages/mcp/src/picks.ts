import type { ClaudeTask, Issue, TaskIssue, TaskProblem } from "@nightdog/protocol";
import { explain, hidesCode, isEnvFile, needsYou, NOT_SHOWN, secretLines, titleOf } from "./issueText.ts";
import { isPackageIssue, keysOf, oneLine, promptData, stemOf, taskWith } from "./taskPrompt.ts";
import { git } from "./verifyTask.ts";

// Choosing what to fix, the plan for it and the proof (plan 0077): the same facts for the text answers and for the panel in the chat.

const line = (v: unknown, max = 200) => oneLine(v).slice(0, max);
export const placeOf = (p: Issue["place"]) => [p.file && `${line(p.file, 300)}${p.line ? `:${p.line}` : ""}`, p.branch && line(p.branch), p.url && line(p.url, 300)].filter(Boolean).join("  ");

export const aboutOf = (i: Issue): TaskIssue => ({ key: i.key, keys: keysOf(i), title: line(titleOf(i)), severity: i.severity, ...(i.place.file ? { file: i.place.file } : {}), ...(i.place.line ? { line: i.place.line } : {}) });

// The keys Nightdog can look for again: a row of the list stands for all its findings, also when only one of them was given.
export const findingsOf = (given: string[], issues: Issue[]): string[] => [...new Set(given.flatMap((k) => (issues.find((i) => i.key === k || keysOf(i).includes(k)) ?? { leaks: undefined }).leaks?.map((l) => l.key) ?? [k]))];

// What stands in the way of picking an issue, or nothing. you: the user first, then an agent can; only: nothing for an agent to do.
export function blockOf(i: Issue, tasks: ClaudeTask[]): { why: "you" | "only" | "package" | "task"; task?: string } | undefined {
  const task = taskWith(tasks.filter((t) => t.state !== "failed"), keysOf(i)); // a failed one is over: the issue can be picked again
  if (task) return { why: "task", task: task.id };
  if (needsYou(i)) return { why: explain(i).claude ? "you" : "only" };
  return isPackageIssue(i.key) ? { why: "package" } : undefined;
}

export const PLAIN = 5; // on one page, to choose from
// Each issue in plain words, a few at a time. The number is what the user answers with; one that needs the user first has none.
export function formatPlain(issues: Issue[], tasks: ClaudeTask[], cursor = 0, only?: Issue["severity"]): string {
  const open = issues.filter((i) => !i.ignored && (!only || i.severity === only));
  const lines = open.slice(cursor, cursor + PLAIN).map((i, n) => {
    const [e, block] = [explain(i), blockOf(i, tasks)];
    const note = {
      you: `The user first: ${e.you?.join(" ")} It can be picked once the user says that this is done.`,
      only: `Only the user can do this: ${e.you?.join(" ")}`,
      package: "A package: always a task of its own, never together with other issues.",
      task: `Already in task ${block?.task}.`,
    };
    return [`${block && block.why !== "package" ? "-" : `${cursor + n + 1}.`} ${line(titleOf(i))}  (${i.severity})`, e.what, ...(e.said ? [`The scanner says: ${promptData(e.said, 300)}`] : []), ...(block ? [note[block.why]] : []), placeOf(i.place), `key ${promptData(i.key, 300)}`].filter(Boolean).join("\n   ");
  });
  const rest = open.length - cursor - PLAIN;
  return [...lines, ...(rest > 0 ? [`… ${rest} more; continue with cursor ${cursor + PLAIN}`] : [])].join("\n") || (cursor ? "No more issues." : `No open ${only ? `${only}s` : "issues"}.`);
}

export const MAX_PICKS = 8; // a task has at most eight steps, and each issue is one

// What happens to the issues the user picked. Nothing is stored or started.
export function formatPlan(all: Issue[], tasks: ClaudeTask[], keys: string[]): string {
  if (!keys.length) return "Give the keys of the issues the user chose.";
  const has = (i: Issue, k: string) => [i.key, ...keysOf(i)].some((own) => stemOf(own) === stemOf(k)); // a failed build has a new key with every commit
  const issues = all.filter((i) => keys.some((k) => has(i, k)));
  const found = issues.filter((i) => !i.ignored);
  const lines = found.slice(0, MAX_PICKS).map((i, n) => {
    const [e, block] = [explain(i), blockOf(i, tasks)];
    return [
      `${n + 1}. ${line(titleOf(i))}`,
      placeOf(i.place),
      ...(block?.why === "task" ? [`Already in task ${block.task}: leave it out.`] : []),
      ...(e.claude ? [`You do: ${e.claude}`] : ["Nothing for you to do here."]),
      ...(e.you ? [`The user does${block?.why === "you" ? " first" : ""}: ${e.you.join(" ")}`] : []),
      ...(e.claude ? [`Then Nightdog checks it: ${e.check}`] : []),
      `key ${promptData(i.key, 300)}`,
    ].filter(Boolean).join("\n   ");
  });
  const named = (label: string, list: string[]) => (list.length ? [`${label}: ${list.slice(0, MAX_PICKS).map((k) => promptData(k, 300)).join(", ")}${list.length > MAX_PICKS ? ` and ${list.length - MAX_PICKS} more` : ""}`] : []);
  return [
    ...lines,
    ...named("Ignored by the user, so leave it out", issues.filter((i) => i.ignored).map((i) => i.key)),
    ...named("Not in the list now", keys.filter((k) => !issues.some((i) => has(i, k)))),
    ...(found.length > MAX_PICKS ? [`These are the first ${MAX_PICKS} of ${found.length}: a task has at most ${MAX_PICKS} steps. Ask the user which come first.`] : []),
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
  if (!i.file || hidesCode(i) || isEnvFile(i.file)) return undefined;
  const out = (args: string[]) => git(folder, args).then((r) => r.stdout, () => "");
  const text = await out(["diff", "--no-color", "--no-ext-diff", "-U0", from, commit, "--", `:(top,literal)${prefix}${i.file}`]);
  const hunks = text.split(/^(?=@@ )/m).slice(1).map((h) => {
    const [, start, count = "1", now] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)/.exec(h) ?? [];
    return { start: Number(start), count: Number(count), now: Number(now), lines: h.split("\n").slice(1).filter((l) => /^[-+]/.test(l)) };
  });
  const hunk = hunks.find((h) => i.line && h.start <= i.line && i.line < h.start + h.count) ?? (hunks.length === 1 ? hunks[0] : undefined);
  if (!hunk?.lines.length || hunk.lines.length > DIFF_MAX) return undefined;
  // Against the whole file, before and after: the name of a secret can stand on a line that did not change.
  const side = async (sign: string, at: string, start: number) => {
    const hide = secretLines((await out(["show", `${at}:${prefix}${i.file}`])).split("\n"));
    return hunk.lines.filter((l) => l[0] === sign).map((l, n) => sign + (hide[start - 1 + n] === false ? line(l.slice(1)) : NOT_SHOWN));
  };
  return [...(await side("-", from, hunk.start)), ...(await side("+", commit, hunk.now))];
}
