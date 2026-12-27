import type { TaskCheck } from "@nightdog/protocol";
import { hidesCode } from "../issueText.ts";
import { promptData } from "../taskPrompt.ts";
import { KEY_MAX } from "./data.ts";
import type { IssuePanel, PanelIssue, PanelLine, PanelRow, PanelTask } from "./data.ts";

// What the panel in the chat shows, from what the server sent and what the user did (plan 0077). No DOM here: every state is tested.

export const MAX_PICKS = 8; // a task has at most eight steps, and each issue is one
const PAGE = 5; // issues at a time
const ROWS = 7; // more rows and the Code tab of Claude folds the panel
const SOON = 600_000; // ms: an agent often asks for the check right after it says it is done
const PATIENCE = 20_000; // ms after Start before the panel offers another way

export interface Ui {
  step: "pick" | "plan";
  open?: string | null; // the row the user opened; null: the explanation that belongs to no row
  picked: string[];
  did: string[]; // issues whose own steps the user did
  rows?: number; // how many rows fit, in the large view
  from?: number; // the first row on the page; left out: the page of the open row
  gone: string[]; // picked, and no longer found when Start read the list again
  sent?: { at: number; text: string; keys: string[] };
  refused?: string; // the chat did not take this text
  told?: { at: number; act: Act; was: string }; // a message about the task that is open, and what the task looked like then
  copied?: boolean;
  lost?: string; // the server did not answer
  busy?: boolean;
}
export const start = (): Ui => ({ step: "pick", picked: [], did: [], gone: [] });

export type Icon = "box" | "none" | "wait" | "busy" | "done" | "gone" | "bad" | "ask" | "off";
// Read out by a screen reader; the sighted user sees the shape.
export const ICON_TEXT: Record<Icon, string> = { box: "", none: "", wait: "Waiting", busy: "Busy", done: "Done, not checked", gone: "Checked, fine", bad: "Not fine", ask: "Needs you", off: "Not checked" };
export type Act = "plan" | "back" | "start" | "stop" | "again" | "scan" | "retry" | "copy" | "go-on" | "check" | "try" | "did" | "more" | "follow";
export interface Block { title: string; text: string | string[]; lead?: boolean; quote?: boolean }
export interface Detail {
  title: string;
  place?: string; // in the font for code
  sub?: string;
  lead?: string;
  mark?: string;
  lines?: PanelLine[];
  diff?: string[];
  hidden?: boolean; // the line may hold a secret
  pre?: string;
  blocks?: Block[];
  act?: { act: Act; label: string; arg?: string };
  warn?: boolean;
}
export interface Row { id: string; name: string; icon: Icon; checked?: boolean; full?: boolean; severity?: PanelIssue["severity"]; tag?: string; more?: { from: number }; detail?: Detail }
export interface Button { act: Act; label: string; light?: boolean; off?: boolean }
export interface Screen { step: 0 | 1 | 2 | 3; loading?: boolean; rows: Row[]; open?: string; free?: Detail; note: string; buttons: Button[]; app?: number } // app: issues that are only in the app

// Rows go on a next page: the panel never grows.
function paged(s: Screen, ui: Ui, open?: string | null): Row[] {
  const [max, size] = ui.rows ? [ui.rows, ui.rows - 1] : s.app === undefined ? [ROWS, ROWS - 1] : [PAGE, PAGE];
  const all = s.rows.length;
  if (all + (s.app ? 1 : 0) <= max) return s.app ? [...s.rows, { id: "more", name: `${s.app} more in the app`, icon: "none" }] : s.rows;
  const row = Math.max(0, s.rows.findIndex((r) => r.id === open));
  const from = ui.from !== undefined && ui.from < all ? ui.from : row - (row % size);
  const rest = all - from - size;
  const name = rest > 0 ? `Show the next ${Math.min(size, rest)} of ${all + (s.app ?? 0)}` : `${s.app ? "First" : "Back to the first"} ${size}${s.app ? ` (${s.app} more in the app)` : ""}`;
  return [...s.rows.slice(from, from + size), { id: "more", name, icon: "none", more: { from: rest > 0 ? from + size : 0 } }];
}

const list = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const agentDoes = (e: PanelIssue["text"]): Block[] => (e.claude ? [{ title: "Your agent does this", text: e.claude, lead: true }] : []);
const youDo = (e: PanelIssue["text"], title = "You do this"): Block[] => (e.you?.length ? [{ title, text: e.you }] : []);
const thenCheck = (e: PanelIssue["text"]): Block[] => (e.check ? [{ title: "Then Nightdog checks it", text: e.check }] : []);

export function screen(d: IssuePanel | undefined, ui: Ui, now = Date.now()): Screen {
  if (ui.told && d?.task && JSON.stringify(d.task) !== ui.told.was) ui = { ...ui, told: undefined }; // the agent moved
  const s: Screen = !d && ui.lost ? { step: 0, rows: [], note: "Nightdog could not read this", buttons: [], free: { title: "Nightdog could not read this", lead: "Try again. If it stays like this, look at this message:", pre: ui.lost } } : !d ? { step: 0 as const, loading: true, rows: [], note: "Reading", buttons: [] } : d.folder ? noProject(d) : d.task ? ofTask(d.task) : ui.sent ? waiting(d, ui, now) : ui.step === "plan" ? plan(d, ui) : d.issues.length ? pick(d, ui) : nothing(d);
  const open = ui.open === undefined ? s.open : ui.open;
  const rows = paged(s, ui, open);
  const has = open && rows.some((r) => r.id === open && r.detail);
  return {
    ...s,
    rows,
    open: has ? open : s.free ? undefined : rows.find((r) => r.detail)?.id,
    ...(ui.told ? { note: "Sent. Your agent has not reported back yet", buttons: s.buttons.map((b) => (b.act === ui.told!.act ? { ...b, off: now - ui.told!.at < PATIENCE } : b)) } : {}),
    ...(ui.refused ? { open: has ? open : undefined, free: { title: "Your chat didn't take this", lead: "Copy the text and paste it into the chat yourself.", pre: ui.refused }, note: ui.copied ? "Copied" : "Not sent", buttons: [{ act: "back" as const, label: "Back", light: true }, { act: "copy" as const, label: "Copy text" }] } : {}),
    ...(ui.lost ? { note: d ? `Nightdog does not answer: ${ui.lost}` : s.note, buttons: [{ act: "retry" as const, label: "Try again" }] } : {}),
    ...(ui.busy ? { buttons: s.buttons.map((b) => ({ ...b, off: true })) } : {}),
  };
}

function noProject(d: IssuePanel): Screen {
  return { step: 0, rows: [], note: "No project here", buttons: [{ act: "retry", label: "Try again" }], free: { title: "This folder is not a project", lead: "There is no package.json here. Open your AI tool in the folder of your app and ask again.", pre: d.folder } };
}

// ---- Pick

const canPick = (i: PanelIssue, ui: Ui) => !i.block || (i.block.why === "you" && ui.did.includes(i.key));
const TAG = { you: "You first", only: "For you", package: "Own task", task: "In a task", name: "In the app" } as const;

function pick(d: IssuePanel, ui: Ui): Screen {
  const rows = d.issues.map((i): Row => {
    const [free, checked] = [canPick(i, ui), ui.picked.includes(i.key)];
    const e = i.text;
    const own = i.block?.why;
    return {
      id: i.key,
      name: i.title,
      icon: free ? "box" : "none",
      ...(free ? { checked, full: !checked && ui.picked.length >= MAX_PICKS } : { tag: TAG[own!] }),
      severity: i.severity,
      detail: {
        title: i.title,
        place: i.place,
        lead: e.what,
        mark: e.mark,
        lines: i.lines,
        hidden: i.hidden,
        warn: i.severity === "warning",
        blocks: [
          ...(e.said ? [{ title: "What the scanner says", text: e.said, quote: true }] : []),
          { title: "What could go wrong?", text: e.risk },
          ...(own === "you" ? youDo(e, "You do this first") : own === "only" ? youDo(e) : []),
          ...(own === "package" ? [{ title: "How to fix it", text: "Every package gets a task of its own. Ask your agent for this one in the chat." }] : []),
          ...(own === "task" ? [{ title: "Already picked", text: `Your agent has this in task ${i.block!.task}.` }] : []),
          ...(own === "name" ? [{ title: "Why you can't pick it here", text: "Its name is too long or may hold a key or password, so it doesn't go to your chat. Open it in the Nightdog app." }] : []),
          { title: "How sure is Nightdog?", text: e.sure },
        ],
        ...(own === "you" && !free ? { act: { act: "did", label: "I did these steps", arg: i.key } } : own === "task" ? { act: { act: "follow", label: "Follow this task", arg: i.block!.task } } : {}),
      },
    };
  });
  const n = ui.picked.length;
  return { step: 0, rows, app: Math.max(0, d.total - d.issues.length), note: n >= MAX_PICKS ? `${n} picked, the most for one task` : n ? `${n} picked` : "Pick one or more", buttons: [{ act: "plan", label: "See the plan", off: !n }] };
}

function nothing(d: IssuePanel): Screen {
  const rows = d.checks.map((c): Row => {
    const ran = c.state === "ran";
    const why = c.missing ? "The scanner for this is not installed on this computer, so Nightdog could not look." : c.state === "failed" ? "Nightdog tried, and it failed." : c.state === "part" ? "Nightdog could look at only a part of it." : "Nightdog did not look at this yet.";
    return {
      id: `check:${c.label}`,
      name: c.label,
      icon: ran ? "gone" : "off", // a check that failed found nothing wrong: it did not look
      detail: ran
        ? { title: `${c.label}: nothing found`, lead: "Nightdog looked at this and found nothing.", ...(c.note ? { blocks: [{ title: "What it read", text: c.note }] } : {}) }
        : { title: `${c.label}: ${c.state === "part" ? "checked in part" : "not checked"}`, lead: why, blocks: [...(c.note ? [{ title: "Why", text: c.note }] : []), ...(c.missing ? [{ title: "You do this", text: "Open Security in the Nightdog app, install the scanner and check again." }] : [])] },
    };
  });
  const open = d.checks.filter((c) => c.state !== "ran").length;
  return {
    step: 0,
    rows,
    open: rows.find((r) => r.icon !== "gone")?.id,
    note: d.scanning ? "Checking. This can take minutes" : open ? `Nothing found, ${open} not checked` : "Nothing found",
    buttons: [{ act: "scan", label: "Check again", light: true, off: d.scanning }],
  };
}

// ---- Plan

const pickedOf = (d: IssuePanel, ui: Ui) => ui.picked.map((k) => d.issues.find((i) => i.key === k)).filter((i) => i !== undefined);
export const toStart = (d: IssuePanel, ui: Ui) => pickedOf(d, ui).filter((i) => !ui.gone.includes(i.key) && canPick(i, ui));

function plan(d: IssuePanel, ui: Ui): Screen {
  const rows = pickedOf(d, ui).map((i): Row => {
    if (ui.gone.includes(i.key)) return { id: i.key, name: i.title, icon: "off", detail: { title: "No longer in the list", sub: i.title, lead: "Nightdog read the project again. This one is solved, ignored, or Nightdog can't see it right now, so your agent leaves it alone." } };
    if (!canPick(i, ui)) return { id: i.key, name: i.title, icon: "off", detail: { title: i.title, sub: i.block?.task ? `Already in task ${i.block.task}` : TAG[i.block!.why], lead: "This changed since you picked it, so your agent leaves it alone here." } };
    return { id: i.key, name: i.title, icon: "wait", detail: { title: i.title, warn: i.severity === "warning", blocks: [...agentDoes(i.text), ...(i.block?.why === "you" ? [] : youDo(i.text)), ...thenCheck(i.text)] } };
  });
  const left = toStart(d, ui).length;
  return {
    step: 1,
    rows,
    open: rows.find((r) => r.icon !== "wait")?.id,
    note: left < rows.length ? `${left} ${left === 1 ? "change" : "changes"} left` : "On its own branch. You merge it yourself.",
    buttons: [{ act: "back", label: "Back", light: true }, { act: "start", label: "Start", off: !left }],
  };
}

// ---- Work

function waiting(d: IssuePanel, ui: Ui, now: number): Screen {
  const rows = pickedOf(d, ui).filter((i) => ui.sent!.keys.includes(i.key)).map((i): Row => ({ id: i.key, name: i.title, icon: "wait", detail: { title: i.title, sub: "Waiting for its turn", blocks: [...agentDoes(i.text), ...thenCheck(i.text)] } }));
  return {
    step: 2,
    rows,
    free: { title: "Waiting for your agent", lead: "Nightdog sent it to your chat. Your agent may ask you to confirm it there." },
    note: ui.copied ? "Copied" : "Not started yet",
    buttons: now - ui.sent!.at < PATIENCE ? [] : [{ act: "again", label: "Pick again", light: true }, { act: "copy", label: "Copy text" }],
  };
}

// One step per issue: only then a number of finished steps says which issue is done.
const matches = (t: PanelTask) => t.steps === t.rows.length;
const stop = (t: PanelTask): Button[] => (t.own || !["queue", "run", "check"].includes(t.state) ? [] : [{ act: "stop", label: "Stop", light: true }]); // the app stops what it started itself
const byUser = (t: PanelTask) => t.state === "stopped" || !!t.note?.startsWith("you stopped");
const working = (t: PanelTask) => ["queue", "run", "check", "plan"].includes(t.state);
export const follows = (d: IssuePanel | undefined, ui: Ui) => !!d?.scanning || (d?.task ? working(d.task) || !!d.task.checking || !!ui.told || (!d.task.checks && ["done", "pr"].includes(d.task.state) && d.at - d.task.updated < SOON) : !!ui.sent && !ui.refused);

function ofTask(t: PanelTask): Screen {
  if (byUser(t) && !t.merged) return work(t, "stopped");
  if (t.state === "failed") return work(t, "failed");
  if (t.checking || t.state === "check") return work(t, "checking");
  if (t.checks) return proof(t);
  if (t.state === "plan") return { ...work(t, "run"), note: "The plan waits for your yes in the Nightdog app" };
  return work(t, working(t) ? "run" : "unchecked");
}

function work(t: PanelTask, how: "run" | "checking" | "stopped" | "failed" | "unchecked"): Screen {
  const [n, one] = [t.rows.length, matches(t)];
  const all = how === "checking" || how === "unchecked";
  const done = how === "unchecked" || (all && t.state !== "run") ? n : one ? t.done : 0; // the agent can ask for a check halfway
  const rows = t.rows.map((r, k): Row => {
    const fin = k < done;
    const mine = one && k === done && (how === "run" || how === "failed") && t.state !== "queue";
    const icon: Icon = fin ? "done" : mine ? (how === "failed" ? "bad" : "busy") : how === "stopped" || how === "failed" ? "off" : "wait";
    const sub = fin ? "Done, not checked yet" : how === "stopped" ? "Not reported as done" : how === "failed" ? (mine ? "Not finished" : "Not reported as done") : mine ? "Your agent works on this now" : one ? "Waiting for its turn" : "Not reported as done yet";
    const quote: Block[] = mine && how === "failed" && t.note ? [{ title: "What your agent said", text: t.note, quote: true }] : [];
    return {
      id: r.key,
      name: r.title,
      icon,
      detail: how === "stopped" && !fin
        ? { title: r.title, sub, lead: "Your agent did not report this one as done. What it did stays on its own branch, and Nightdog merged nothing." }
        : { title: r.title, sub, warn: r.severity === "warning", blocks: [...quote, ...agentDoes(r.text), ...(quote.length ? youDo(r.text) : []), ...(how === "failed" ? [] : thenCheck(r.text))] },
    };
  });
  const busy = rows.find((r) => r.icon === "busy" || r.icon === "bad")?.id;
  if (how === "run" || all)
    rows.push({
      id: "checks",
      name: "Checks by Nightdog",
      icon: how === "checking" ? "busy" : how === "unchecked" ? "off" : "wait",
      detail:
        how === "unchecked"
          ? { title: "Not checked yet", lead: "Your agent says it is done. Nightdog has not checked the work, so nothing here is proven." }
          : { title: "Checks by Nightdog", sub: how === "checking" ? "Nightdog checks the work" : "Waiting for its turn", lead: "Nightdog does this itself, after your agent is done: the checks your project has, such as typecheck and build. Then it looks for each problem once more." },
    });
  const count = t.state === "queue" ? "Not started yet" : one ? `${t.done} of ${n} done` : t.steps ? `Step ${Math.min(t.done + 1, t.steps)} of ${t.steps}` : "Your agent works on this";
  const next: Record<typeof how, Pick<Screen, "note" | "buttons" | "open" | "free">> = {
    run: { note: count, open: busy ?? (one && done >= n ? "checks" : undefined), buttons: stop(t) },
    checking: { note: "Checking", open: "checks", buttons: stop(t) },
    unchecked: { note: "Not checked", open: "checks", buttons: [{ act: "check", label: "Ask for the check" }] },
    stopped: { note: "Stopped by you", free: { title: "You stopped this", lead: "Your agent stops the next time it reports to Nightdog. What it did stays on its own branch, and Nightdog merged nothing." }, buttons: [{ act: "again", label: "Pick again" }] },
    failed: { note: one ? count : "Not finished", open: busy, ...(busy ? {} : { free: { title: "Your agent gave up", blocks: t.note ? [{ title: "What your agent said", text: t.note, quote: true }] : [] } }), buttons: [{ act: "again", label: "Pick again", light: true }, { act: "try", label: "Try again" }] },
  };
  return { step: 2, rows, ...next[how] };
}

// ---- Proof

function laterText(key: string): { lead: string; next?: string } {
  if (key.startsWith("scanner:gitleaks:")) return { lead: "The old key stays in your project's history, so Nightdog can't tell from this branch. That is why you switched it off." };
  if (/^(findability|domain):/.test(key)) return { lead: "Nightdog reads this on your live site, and this change is not live.", next: "You merge it. Nightdog reads your site again after it goes live." };
  if (key.startsWith("git:")) return { lead: "Nightdog reads this from GitHub, after the change is pushed.", next: "The next run on GitHub shows whether it passes." };
  if (key.startsWith("scanner:") && !/^scanner:(semgrep|osv):/.test(key)) return { lead: "A review found this, and Nightdog can't repeat that review by itself.", next: "Ask for the review again." };
  return { lead: "Nightdog could not look for this one again: the scanner is missing or failed, or the problem was only in files that are not pushed." };
}

function proofRow(r: PanelRow, none: boolean, why?: string): Row {
  const base = { id: r.key, name: r.title };
  const again = "Nightdog looked again, the same way it found the problem";
  if (none || !r.state)
    return { ...base, icon: "off", detail: { title: "Nothing was checked", sub: r.title, lead: "Nightdog could not judge this work.", ...(why ? { blocks: [{ title: "Why", text: cap(why) }] } : {}) } };
  if (r.state === "gone") return { ...base, icon: "gone", detail: { title: "The problem is gone", sub: r.title, lead: `${again}.`, diff: r.diff, blocks: youDo(r.text, "Left for you") } };
  if (r.state === "later") {
    const { lead, next } = laterText(r.key);
    return { ...base, icon: "off", detail: { title: "Nightdog can't tell yet", sub: r.title, lead, blocks: next ? [{ title: "What happens next", text: next }] : [] } };
  }
  if (r.key.startsWith("memory:")) return { ...base, icon: "ask", detail: { title: "It needs your answer", sub: r.title, lead: "The reason in this file is still empty.", blocks: [{ title: "Left for you", text: "Tell your agent why this was decided." }] } };
  return { ...base, icon: "bad", detail: { title: "The problem is still there", sub: r.title, lead: `${again}, and still finds it.`, hidden: hidesCode({ key: r.key, title: r.title }), blocks: agentDoes(r.text) } };
}

function checksRow(checks: TaskCheck[], none: boolean, note: string | undefined, gone: boolean): Row {
  const [bad, before] = [checks.filter((c) => !c.ok && !c.before), checks.filter((c) => !c.ok && c.before)];
  const row = { id: "checks", name: checks.length ? cap(list(checks.map((c) => c.name))) : "Checks by Nightdog" };
  if (none || !checks.length) return { ...row, icon: "off", detail: { title: "Nothing was checked", lead: "Nightdog ran no checks on this work.", blocks: note ? [{ title: "Why", text: cap(note) }] : [] } };
  const old: Block[] = before.length ? [{ title: "Not because of this work", text: `${cap(list(before.map((c) => c.name)))} already failed before it.` }] : [];
  if (!bad.length) {
    const ok = checks.filter((c) => c.ok).map((c) => c.name);
    return { ...row, icon: before.length ? "off" : "gone", detail: { title: row.name, lead: ok.length ? `${cap(list(ok))} ${ok.length === 1 ? "passes" : "pass"} with these changes.` : "None of these passed, also not before this work.", blocks: old } };
  }
  const [first, ...more] = bad;
  return {
    ...row,
    icon: "bad",
    detail: { title: `${cap(first.name)} fails`, place: first.place, lead: `${gone ? "The problems are gone, but this" : "This"} no longer passes with these changes.`, pre: first.why, blocks: [...(more.length ? [{ title: "Also fails", text: more.map((c) => (c.place ? `${c.name} (${c.place})` : c.name)) }] : []), ...old] },
  };
}

function proof(t: PanelTask): Screen {
  const checks = t.checks ?? [];
  const none = !checks.length && !t.rows.some((r) => r.state);
  const n = (s: PanelRow["state"]) => t.rows.filter((r) => r.state === s).length;
  const [gone, open, later] = [n("gone"), n("open"), t.rows.length - n("gone") - n("open")];
  const rows = t.rows.map((r) => proofRow(r, none, t.note));
  const checked = checksRow(checks, none, t.note, gone === t.rows.length && gone > 0);
  rows.push(checked);
  if (t.deploy?.length) rows.push({ id: "deploy", name: "Before it goes live", icon: "ask", detail: { title: "Before it goes live", blocks: [{ title: "Left for you", text: t.deploy }] } });
  rows.push({ id: "site", name: "The site in a browser", icon: "off", detail: { title: "Not checked: the site in a browser", lead: "Nightdog doesn't open your site. Open the preview and try the parts that changed.", ...(t.merged ? {} : { blocks: [{ title: "What happens next", text: t.pr ? `Read pull request ${t.pr} and merge it yourself.` : "Read the change and merge it yourself." }] }) } });
  const ready = !t.note && !open && checked.icon !== "bad" && !none;
  const asks = rows.filter((r) => r.icon === "ask");
  const still = open - asks.filter((r) => r.id !== "deploy").length;
  const parts = [gone ? `${gone} gone` : "", still ? `${still} still there` : "", asks.length ? `${asks.length} left for you` : "", later ? `${later} not checked` : "", !open && !ready ? "not ready" : "", t.fresh ? `${t.fresh} new ${t.fresh === 1 ? "commit" : "commits"} not checked` : ""];
  return {
    step: 3,
    rows,
    open: rows.find((r) => r.icon === "bad" || (r.icon === "ask" && r.id !== "deploy"))?.id ?? rows[0]?.id,
    note: none ? "Not checked" : parts.filter(Boolean).join(", ") || "Checked",
    buttons: [...(working(t) ? stop(t) : []), ...(ready ? (working(t) ? [] : [{ act: "again" as const, label: "Start over", light: true }]) : t.merged ? [{ act: "again" as const, label: "Start over", light: true }] : [{ act: "go-on" as const, label: "Let your agent go on" }])],
  };
}

// ---- Messages: sent only after a click. Keys and titles come from the project, so they go as quoted data.

const WHERE = "Give that folder as path to nightdog_task, nightdog_list_issues and nightdog_show_issues, and give nightdog_check the folder you work in.";
export function startText(d: IssuePanel, ui: Ui): string {
  const issues = toStart(d, ui);
  const did = issues.flatMap((i, n) => (i.block?.why === "you" ? [n + 1] : []));
  // Every key goes whole and the last lines always; the titles get the room that is left.
  const write = (title: number) => [
    `The user pressed Start in Nightdog's panel, after seeing the plan for ${issues.length === 1 ? "this issue" : `these ${issues.length} issues`} of ${promptData(d.path, 400)}. ${WHERE}`,
    ...issues.map((i, n) => `${n + 1}. ${promptData(i.title, title)}, key ${promptData(i.key, KEY_MAX)}`),
    ...(did.length ? [`The user pressed "I did these steps" for ${list(did.map(String))}. Never ask for the value of a key or password.`] : []),
    `Work on a branch of its own. Open one task with nightdog_task: these keys in issues and one step per issue, both in this order. nightdog_list_issues with these keys gives the plan. Report each step when that issue is done.`,
    "Then commit, call nightdog_check with the task, report done, and call nightdog_show_issues with the task, so the user sees the proof. The user merges it.",
  ].join("\n");
  return [200, 100, 50, 0].map(write).find((t) => t.length <= 8000)!;
}
export const followText = (act: "go-on" | "try" | "check", id: string, path: string) =>
  `${{
    "go-on": `The user pressed "Let your agent go on" in Nightdog's panel. Solve what nightdog_check found on task ${id}, then call nightdog_check again and show the result with nightdog_show_issues.`,
    try: `The user pressed "Try again" in Nightdog's panel. Nightdog task ${id} failed. Read it with nightdog_task and open a new task for the same issues, with one step per issue. Call nightdog_check before you say it is done, and show the result with nightdog_show_issues.`,
    check: `The user pressed "Ask for the check" in Nightdog's panel. Call nightdog_check on task ${id}, and show the result with nightdog_show_issues.`,
  }[act]} The project is ${promptData(path, 400)}. ${WHERE}`;
