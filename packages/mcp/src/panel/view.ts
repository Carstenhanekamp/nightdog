/// <reference lib="dom" />
import { App } from "@modelcontextprotocol/ext-apps";
import { NOT_SHOWN } from "../issueText.ts";
import { stemOf } from "../taskPrompt.ts";
import { type IssuePanel, type PanelIssue, panelOf } from "./data.ts";
import { type Act, type Block, type Detail, follows, followText, ICON_TEXT, type Icon, MAX_PICKS, type Row, screen, type Screen, start, startText, toStart, type Ui } from "./model.ts";

// The panel in the chat (plan 0077): draws what model.ts says and passes clicks on. Text from outside only through textContent.

const EVERY = 5000; // ms between two looks at a running task
const FOLD = 280; // px: the Code tab of Claude folds a higher panel and lays its own button over the text
const ROWS_MIN = 7; // rows in the large view, however low it is
const OLD = 60_000; // ms: a list older than this comes from a chat that was opened again
let data: IssuePanel | undefined;
let ui: Ui = start();
let timer: ReturnType<typeof setTimeout> | undefined;
let asked: { path?: string; task?: string } = {}; // what the agent opened the panel with
let asking = 0; // the newest question to the server; an older answer no longer counts
const app = new App({ name: "Nightdog", version: "1.0.0" }, { availableDisplayModes: ["inline", "fullscreen"] });
const root = document.getElementById("ui")!;

// ---- Server

const textOf = (r: { content?: unknown }) => ((r.content ?? []) as { text?: string }[]).map((c) => c.text ?? "").join(" ").slice(0, 200) || "no answer";
type Ask = { task?: string; keys?: string[]; since?: number; list?: boolean; stop?: boolean; scan?: boolean };
async function ask(args: Ask): Promise<IssuePanel | undefined> {
  const mine = ++asking;
  try {
    const r = await app.callServerTool({ name: "nightdog_panel", arguments: { ...(data ? { path: data.path } : asked), ...args } });
    if (mine !== asking) return undefined;
    const next = panelOf(r);
    if (!next) throw new Error(r.isError ? textOf(r) : "the panel cannot read the answer");
    ui.lost = undefined;
    return next;
  } catch (e) {
    if (mine === asking) ui.lost = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    return undefined;
  }
}
// A list replaces the list; a look at a task only the task.
const take = (next: IssuePanel | undefined) => {
  if (next) data = next.list || !data ? next : { ...data, at: next.at, folder: next.folder, task: next.task, scanning: next.scanning };
};
async function look(back = false) {
  clearTimeout(timer);
  if (!ui.busy && (follows(data, ui) || (back && data?.task)) && document.visibilityState === "visible") {
    const scanned = data?.scanning && !data.task && !ui.sent;
    take(await ask(data?.task ? { task: data.task.id, ...(ui.told ? { keys: data.task.rows.map((r) => r.key).slice(0, 100), since: ui.told.at } : {}) } : scanned ? {} : { keys: ui.sent!.keys, since: ui.sent!.at }));
    if (scanned && !data?.scanning) take(await ask({ list: true }));
    if (ui.told && JSON.stringify(data?.task) !== ui.told.was) ui.told = undefined;
    draw();
  }
  plan();
}
function plan() {
  clearTimeout(timer);
  if (follows(data, ui)) timer = setTimeout(() => void look(), EVERY);
}
document.addEventListener("visibilitychange", () => void look(true));

// ---- Clicks

// Not every chat answers this. No answer is no refusal: the panel then waits for the task, with the text to copy.
function send(text: string): Promise<boolean> {
  const answer = app.sendMessage({ role: "user", content: [{ type: "text", text }] });
  // A refusal that comes later still counts, as long as no task was found.
  void answer.then((r) => {
    if (!r.isError || ui.sent?.text !== text || data?.task) return;
    Object.assign(ui, { sent: undefined, refused: text, open: null });
    draw();
  }, () => {});
  return Promise.race([answer.then((r) => !r.isError, () => false), new Promise<true>((r) => setTimeout(() => r(true), 3000))]);
}
async function copy(text: string) {
  // The clipboard is closed to most views, so select the text as a second way.
  const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
  if (ok) return true;
  const area = document.createElement("textarea");
  area.value = text;
  document.body.append(area);
  area.select();
  const done = document.execCommand("copy");
  area.remove();
  return done;
}
const noTask = () => !!ui.lost?.startsWith("No task"); // an old chat: the task is no longer kept
const reset = async () => {
  const next = await ask({ list: true, task: undefined });
  if (next) [data, ui, listFrom] = [next, { ...start(), busy: ui.busy }, undefined]; // only now: until then the old screen is still true
};

const acts: Record<Act, (arg?: string) => void | Promise<void>> = {
  plan: () => void Object.assign(ui, { step: "plan", open: ui.open && ui.picked.includes(ui.open) ? ui.open : undefined, gone: [] }),
  back: () => {
    if (!ui.refused) {
      data = { ...data!, issues: data!.issues.filter((i) => !ui.gone.includes(i.key)) };
      Object.assign(ui, { step: "pick", picked: ui.picked.filter((k) => !ui.gone.includes(k)), gone: [] });
    }
    Object.assign(ui, { open: undefined, refused: undefined, copied: undefined });
  },
  more: (from) => void Object.assign(ui, { from: Number(from), open: undefined }),
  did: (key) => {
    ui.did.push(key!);
    if (ui.picked.length < MAX_PICKS) ui.picked.push(key!);
  },
  follow: async (id) => take(await ask({ task: id })),
  scan: async () => take(await ask({ scan: true, list: true })),
  retry: async () => (noTask() ? reset() : take(await ask(data?.task ? { task: data.task.id } : { list: !!data || !asked.task }))),
  again: reset,
  stop: async () => take(await ask({ task: data!.task!.id, stop: true })),
  start: async () => {
    // The list may be minutes old: what is gone by now is shown first, and waits for another click.
    const [was, old] = [toStart(data!, ui), data!];
    const next = await ask({ list: true, keys: ui.picked });
    if (!next) return;
    const find = (k: string) => next.issues.find((n) => n.key === k) ?? next.issues.find((n) => stemOf(n.key) === stemOf(k)); // a new commit gives a failed build a new key
    const gone = old.issues.filter((i) => ui.picked.includes(i.key) && !find(i.key));
    const renew = (keys: string[]) => [...new Set(keys.map((k) => find(k)?.key ?? k))];
    Object.assign(ui, { picked: renew(ui.picked), did: renew(ui.did), gone: gone.map((i) => i.key) });
    data = { ...next, issues: [...next.issues, ...gone] };
    const now = toStart(data, ui);
    const names = (list: PanelIssue[]) => list.map((i) => stemOf(i.key)).join("\n");
    if (names(now) !== names(was)) return void (ui.open = undefined); // not the plan the user saw: show it first
    const text = startText(data, ui);
    const at = data.at;
    if (await send(text)) Object.assign(ui, { sent: { at, text, keys: now.map((i) => i.key) }, open: undefined });
    else Object.assign(ui, { refused: text, open: null });
  },
  copy: async () => void (ui.copied = await copy(ui.refused ?? ui.sent!.text)),
  "go-on": () => nudge("go-on"),
  try: () => nudge("try"),
  check: () => nudge("check"),
};
// A message about the task that is open. Not taken by the chat: the text to copy.
async function nudge(act: "go-on" | "try" | "check") {
  const text = followText(act, data!.task!.id, data!.path);
  const [at, was] = [Date.now(), JSON.stringify(data!.task)];
  if (await send(text)) ui.told = { at, act, was };
  else Object.assign(ui, { refused: text, open: null });
}

async function act(name: Act, arg?: string) {
  if (ui.busy) return;
  ui.busy = true;
  draw();
  try {
    await acts[name](arg);
  } finally {
    ui.busy = false;
    draw();
    plan();
  }
}

// ---- Drawing

type Kid = Node | string | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) e.setAttribute(k, v === true ? "" : v);
  e.append(...kids.filter((k): k is Node | string => !!k));
  return e;
}
const SVG = "http://www.w3.org/2000/svg";
function glyph(d: string) {
  const [s, p] = [document.createElementNS(SVG, "svg"), document.createElementNS(SVG, "path")];
  for (const [k, v] of Object.entries({ width: "12", height: "12", viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  p.setAttribute("d", d);
  s.append(p);
  return s;
}
const TICK = "m2.4 6.4 2.4 2.4 4.8-5.2";
const CROSS = "m3 3 6 6M9 3 3 9";
const sr = (t: string) => el("span", { class: "sr" }, t);
const marked = (text: string, mark?: [number, number]) => (mark ? [text.slice(0, mark[0]), el("mark", {}, text.slice(...mark)), text.slice(mark[1])] : [text]);
const markOf = (text: string, part?: string): [number, number] | undefined => (part && text.includes(part) ? [text.indexOf(part), text.indexOf(part) + part.length] : undefined);

function icon(i: Icon) {
  const shape = i === "busy" ? el("i", { class: "ring" }) : i === "done" || i === "gone" ? glyph(TICK) : i === "bad" ? glyph(CROSS) : i === "ask" ? "?" : i === "wait" || i === "off" ? el("i", { class: "dot" }) : undefined;
  return el("span", { class: "ck", "data-s": i }, shape, ICON_TEXT[i] ? sr(ICON_TEXT[i]) : undefined);
}

function drawRow(r: Row, open: boolean): HTMLElement {
  const box =
    r.icon === "box"
      ? el("button", { class: "ck", type: "button", role: "checkbox", "aria-checked": String(!!r.checked), "aria-label": `Pick: ${r.name}`, "aria-disabled": r.full ? "true" : undefined, "data-id": `box:${r.id}` }, el("span", { class: "bx" }, glyph(TICK)))
      : icon(r.icon);
  if (r.icon === "box")
    box.onclick = () => {
      ui.open = r.id;
      if (!r.full) ui.picked = r.checked ? ui.picked.filter((k) => k !== r.id) : [...ui.picked, r.id];
      draw();
    };
  const name = el("span", {}, r.name);
  const row = el("div", { class: `rw${r.tag ? " tag" : ""}${r.detail || r.more ? "" : " flat"}`, "data-o": String(open) }, box);
  if (!r.detail && !r.more) {
    row.append(el("span", { class: "op mr" }, name));
    return row;
  }
  const button = el("button", { class: r.more ? "op mr" : "op", type: "button", "aria-expanded": r.more ? undefined : String(open), "data-id": `row:${r.id}` }, name, r.tag && el("span", { class: "yf" }, r.tag), r.severity && el("span", { class: "sv", "data-e": r.severity === "error" ? "1" : "0" }, sr(r.severity === "error" ? "Error" : "Warning")));
  button.onclick = () => {
    if (r.more) return void act("more", String(r.more.from));
    ui.open = r.id;
    draw();
  };
  row.append(button);
  return row;
}

const drawBlock = (b: Block) =>
  el("div", { class: "q" }, el("h4", {}, b.title), Array.isArray(b.text) && b.text.length > 1 ? el("ol", {}, ...b.text.map((t) => el("li", {}, t))) : el(b.quote ? "blockquote" : "p", b.lead ? { class: "ld" } : {}, [b.text].flat()[0] ?? ""));

function drawDetail(d: Detail, free = false): HTMLElement {
  const code = d.lines?.length ? el("pre", {}, ...d.lines.map((l) => (l.text === NOT_SHOWN ? el("span", { class: "hid" }, NOT_SHOWN) : el("span", { class: l.bad ? "bad" : undefined }, el("i", {}, String(l.n)), ...marked(l.text, l.mark))))) : undefined;
  const diff = d.diff?.length ? el("pre", {}, ...d.diff.map((l) => el("span", { class: l[0] === "-" ? "rm" : "ad" }, el("i", {}, l[0] === "-" ? "−" : "+", sr(l[0] === "-" ? "Before: " : "After: ")), l.slice(1)))) : undefined;
  const button = d.act && el("button", { class: "b lt did", type: "button", "data-id": `act:${d.act.act}`, disabled: ui.busy }, d.act.label);
  if (button) button.onclick = () => void act(d.act!.act, d.act!.arg);
  return el(
    "div",
    { class: `d${d.warn ? " w" : ""}${free ? " free" : ""}` },
    el("h3", {}, d.title),
    d.place && el("p", { class: "pt" }, d.place),
    d.sub && el("p", { class: "now" }, d.sub),
    d.lead && el("p", { class: "ld" }, ...marked(d.lead, markOf(d.lead, d.mark))),
    d.hidden ? el("p", { class: "no" }, NOT_SHOWN) : (code ?? diff),
    d.pre && el("pre", { class: "cp" }, d.pre),
    ...(d.blocks ?? []).map(drawBlock),
    button,
  );
}

const bar = (w: number) => {
  const s = el("span", { class: "sk" });
  s.style.width = `${w}%`;
  return s;
};
const [grid, foot] = [root.querySelector<HTMLElement>(".g")!, root.querySelector<HTMLElement>(".uf")!];
const status = foot.querySelector("span")!; // stays, so a screen reader hears each change
const steps = [...root.querySelectorAll(".uh li")];
let shown = ""; // what is on the screen: drawn again only when it changed, so a selection and the focus stay
let step: Screen["step"] = 0;
let listFrom: number | undefined; // the page of the list, for when the user comes back to it
let page = { of: "", n: 0 }; // which part of a long explanation is on the screen
let large = false; // next to the chat, with room for everything
let refused = false; // the chat did not open it large: read on page by page
let kept: string | undefined; // the button with the focus, while it is off

const larger = root.querySelector<HTMLButtonElement>(".lg")!;
const canLarge = () => !!app.getHostContext()?.availableDisplayModes?.includes("fullscreen");
// Only a click may ask for this, and the chat may say no.
async function resize(to: boolean): Promise<boolean> {
  const answer = app.requestDisplayMode({ mode: to ? "fullscreen" : "inline" }).then((r) => setLarge(r.mode === "fullscreen"), () => {});
  await Promise.race([answer, new Promise((r) => setTimeout(r, 3000))]); // a later answer still counts
  return large === to;
}
// Another number of rows fits: stay with the row that is open, not with the page of rows.
function keepRow() {
  if (ui.from === undefined) return;
  ui.open = screen(data, ui).open ?? ui.open;
  ui.from = undefined;
}
function setLarge(to: boolean) {
  if (to === large) return;
  keepRow();
  large = to;
  document.documentElement.toggleAttribute("data-large", large);
  page.n = 0;
  shown = "";
  draw();
}
larger.onclick = () => void resize(!large);

// What does not fit next to the rows goes to a next page: nothing scrolls and the buttons stay in sight.
function paginate(pane: HTMLElement, row?: string) {
  if (root.offsetWidth <= 560) return; // there the explanation stands between the rows, and is as long as it is
  const last = [...grid.querySelectorAll<HTMLElement>(".rw")].at(-1);
  const room = Math.max((large ? innerHeight : FOLD) - (root.offsetHeight - grid.offsetHeight) - 5, last ? last.offsetTop + last.offsetHeight - grid.offsetTop : 0);
  const top = pane.offsetTop - grid.offsetTop;
  if (top + pane.offsetHeight <= room) return;
  const parts = ([...pane.children] as HTMLElement[]).filter((e) => !e.matches("h3, .pt, .now"));
  const next = el("button", { class: "nx", type: "button", "data-id": "next" }, "Next");
  pane.append(next);
  for (const p of parts) p.hidden = true;
  const pages: HTMLElement[][] = [[]];
  for (const p of parts) {
    p.hidden = false;
    if (top + pane.offsetHeight > room && pages.at(-1)!.length) {
      for (const e of pages.at(-1)!) e.hidden = true;
      pages.push([]);
    }
    pages.at(-1)!.push(p);
  }
  if (pages.length < 2) return next.remove();
  page.n = Math.min(page.n, pages.length - 1);
  for (const p of parts) p.hidden = !pages[page.n].includes(p);
  pane.classList.toggle("on", page.n > 0); // the whole title stands on the first page
  const to = pages[page.n + 1]?.[0];
  next.textContent = to ? `Next${to.querySelector("h4") ? `: ${to.querySelector("h4")!.textContent}` : ""}` : "Back to the start";
  const all = !large && !refused && canLarge();
  if (all) next.textContent = "Read all";
  next.onclick = async () => {
    ui.open = row ?? ui.open; // who reads on keeps this row, also when the agent moves on
    const of = page.of;
    if (all && (await resize(true))) return;
    refused ||= all;
    if (page.of !== of) return; // the user went on to another row
    page.n = to ? page.n + 1 : 0;
    shown = "";
    draw();
  };
}

function draw() {
  ui.rows = large ? Math.max(ROWS_MIN, matchMedia("(pointer: coarse), (max-width: 560px)").matches ? Math.floor((innerHeight - 116) / 45) : Math.floor((innerHeight - 110) / 31)) : undefined;
  larger.hidden = !canLarge();
  larger.ariaLabel = larger.title = large ? "Back to the chat" : "Open large";
  larger.querySelector("path")!.setAttribute("d", large ? "M12.5 5.5h-4v-4M1.5 8.5h4v4M8.5 5.5l4-4M5.5 8.5l-4 4" : "M8.5 1.5h4v4M5.5 12.5h-4v-4M12.5 1.5l-4 4M1.5 12.5l4-4");
  let s = screen(data, ui);
  if (s.step !== step) {
    if (step === 0) listFrom = ui.from;
    step = s.step;
    ui.from = step === 0 ? listFrom : undefined;
    ui.open = ui.refused ? null : undefined; // each step opens with what matters there
    s = screen(data, ui);
  }
  const now = JSON.stringify([s, ui.busy]);
  if (now === shown) return;
  shown = now;
  const focus = (root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined) ?? kept;
  const pane = s.open ? s.rows.find((r) => r.id === s.open)?.detail : undefined;
  const rows = s.loading
    ? [...[62, 74, 80, 58, 86].map((w) => el("div", { class: "rw skr" }, bar(w))), el("div", { class: "d free" }, el("h3", {}, "Nightdog reads your project"), el("div", { class: "skd" }, bar(92), bar(78), bar(40)))]
    : s.rows.flatMap((r) => (r.id === s.open && pane ? [drawRow(r, true), drawDetail(pane)] : [drawRow(r, false)]));
  if (!pane && s.free) rows.push(drawDetail(s.free, true));
  grid.className = s.rows.length || s.loading ? "g" : "g one";
  grid.style.gridTemplateRows = `repeat(${Math.max(rows.length, 1)}, auto) 1fr`; // the explanation stands next to all rows, however many
  grid.replaceChildren(...rows);
  grid.dataset.rows = String(s.rows.length);
  steps.forEach((li, i) => (i === s.step ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current")));
  if (status.textContent !== s.note) status.textContent = s.note;
  foot.replaceChildren(status, ...s.buttons.map((b) => {
    const e = el("button", { class: b.light ? "b lt" : "b", type: "button", disabled: b.off, "data-id": `act:${b.act}` }, b.label);
    e.onclick = () => void act(b.act);
    return e;
  }));
  const of = `${s.step} ${pane ? s.open : ""}`;
  if (page.of !== of) page = { of, n: 0 };
  const text = grid.querySelector<HTMLElement>(".d");
  if (text) paginate(text, pane ? s.open : undefined);
  root.setAttribute("aria-busy", String(!!s.loading || !!ui.busy));
  const back = focus && [...root.querySelectorAll<HTMLElement>("[data-id]")].find((e) => e.dataset.id === focus && !e.hidden && !(e as HTMLButtonElement).disabled);
  kept = focus && !back && ui.busy ? focus : undefined;
  if (back) back.focus({ preventScroll: true });
  else if (focus && !kept) (root.querySelector<HTMLElement>('.rw[data-o="true"] .op') ?? root.querySelector<HTMLElement>("[data-id]"))?.focus({ preventScroll: true }); // the button is gone: the row it was about
}

// ---- Start

function theme() {
  const c = app.getHostContext();
  if (c?.theme) document.documentElement.dataset.theme = document.documentElement.style.colorScheme = c.theme;
  for (const [k, v] of Object.entries(c?.styles?.variables ?? {})) if (typeof v === "string") document.documentElement.style.setProperty(k, v);
}
app.onhostcontextchanged = (changed) => {
  theme();
  if (changed.displayMode) setLarge(changed.displayMode === "fullscreen"); // only when this is what changed
  draw();
};
app.ontoolinput = (p) => void (asked = p.arguments ?? {});
let size = "";
addEventListener("resize", () => {
  const now = `${innerWidth} ${large ? innerHeight : ""}`; // in the chat the height only follows each drawing
  if (size === now) return;
  size = now;
  if (large) keepRow();
  shown = "";
  draw();
});
app.ontoolresult = async (r) => {
  if (r.isError) {
    ui.lost = textOf(r);
    return draw();
  }
  const next = panelOf(r) ?? (await ask(asked.task ? {} : { list: true })); // a chat that kept only the text: ask again
  if (next) data = next;
  if (noTask()) await reset();
  draw();
  if (!data) return;
  // Opened again: the task that came from this list, or a fresh list.
  if (Date.now() - data.at > OLD) take(await ask(data.task ? { task: data.task.id } : { list: true, keys: data.issues.map((i) => i.key).slice(0, 100), since: data.at }));
  if (noTask()) await reset();
  draw();
  plan();
};
app.ontoolcancelled = () => {
  ui.lost = "the call was cancelled";
  draw();
};
draw();
await app.connect();
setLarge(app.getHostContext()?.displayMode === "fullscreen");
theme();
draw();
