import type { ContentFileField } from "@nightdog/protocol";

// A Markdown or MDX file as fields and text, and back (plan 0080, part 2). Everything Nightdog does not understand stays as it was
// written: a field is replaced in its own lines, and MDX leaves the text as a `<!-- mdx 1 -->` line. No Node imports.

type Value = ContentFileField["value"];
type Quote = "" | "'" | '"';
// raw: the lines of one key as written. set: the same lines with another value; missing when the value is read only.
export type Entry = { raw: string; key: string; quote: Quote; field?: ContentFileField; set?: (v: Value) => string };
export type Parsed = {
  entries: Entry[];
  view: string; // the text with its MDX as `<!-- mdx n -->` lines
  kept: string[];
  parts: { open: string; close: string; lead: string; tail: string }; // what stands around the fields and the text
  eol: string;
};

export const lf = (s: string) => s.replace(/\r\n?/g, "\n");
const rows = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const eolOf = (s: string) => ((s.match(/\r\n/g)?.length ?? 0) * 2 > (s.match(/\n/g)?.length ?? 0) ? "\r\n" : "\n");

// New text with the line endings of the old: lines at the start and end that did not change keep theirs, also in a mixed file.
export function keepEndings(old: string, next: string, eol = eolOf(old)): string {
  const [a, b] = [rows(old), rows(next)];
  const bare = (l: string) => l.replace(/\r?\n$/, "");
  const same = (x: string, y: string) => bare(x) === bare(y);
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && same(a[start], b[start])) start++;
  let end = 0;
  while (end < max - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  return b
    .map((l, i) => {
      if (!l.endsWith("\n")) return l;
      const was = i < start ? a[i] : i >= b.length - end ? a[a.length - b.length + i] : "";
      return bare(l) + (/\r?\n$/.exec(was)?.[0] ?? eol);
    })
    .join("");
}

// --- Frontmatter ---------------------------------------------------------------------------------------------------------------

const HEAD = /^(\uFEFF?---[ \t]*\r?\n)((?:[^\n]*\n)*?)(---[ \t]*(?:\r?\n|$))/;
const KEY = /^([A-Za-z_][\w.-]*|"[^"\\\r\n]+"|'[^'\r\n]+')[ \t]*:(?=[ \t\r\n]|$)/;
const NOTE = /^[ \t]*(?:[ \t]#.*)?$/; // what may follow a value: nothing, or a comment
const DATE = /^\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?[ \t]*(?:[Zz]|[+-]\d\d(?::?\d\d)?)?)?$/;
const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(s.slice(0, 10)));

// 0x1F, 1e3, 007, 12:30, 2026-1-5: a number or date in one YAML reader and text in another.
const UNSURE = /^(?:[-+]?(?:0[xob][\da-f_]+|\d[\d_]*(?:\.[\d_]*)?(?:e[-+]?\d+)?|\.\d[\d_]*(?:e[-+]?\d+)?|\d+(?::\d+)+(?:\.\d*)?|\.inf)|\.nan|\d{4}-\d\d?-\d\d?(?:[Tt \t].*)?)$/i;

type Scalar = { type: "text" | "date" | "number" | "boolean"; value: string | number | boolean; quote: Quote; raw: string; after: string };

// One YAML value on one line. undefined: not a simple one.
function scalar(s: string): Scalar | undefined {
  const quote = s[0] === '"' || s[0] === "'" ? s[0] : "";
  if (quote) {
    const raw = (quote === '"' ? /^"(?:[^"\\]|\\.)*"/ : /^'(?:[^']|'')*'/).exec(s)?.[0];
    if (!raw || !NOTE.test(s.slice(raw.length))) return undefined;
    try {
      const value = quote === '"' ? (JSON.parse(raw) as string) : raw.slice(1, -1).replace(/''/g, "'");
      return { type: isDate(value) ? "date" : "text", value, quote, raw, after: s.slice(raw.length) };
    } catch {
      return undefined; // an escape only YAML has
    }
  }
  const note = s.search(/[ \t]#/);
  const raw = (note < 0 ? s : s.slice(0, note)).trimEnd();
  const after = s.slice(raw.length);
  if (/^[,[\]{}#&*!|>'"%@`]|^[-?:](?:[ \t]|$)|:(?:[ \t]|$)/.test(raw)) return undefined;
  if (/^(?:|~|null|Null|NULL)$/.test(raw)) return { type: "text", value: "", quote, raw, after };
  if (/^(?:true|True|TRUE|false|False|FALSE)$/.test(raw)) return { type: "boolean", value: /^t/i.test(raw), quote, raw, after };
  if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/.test(raw)) return { type: "number", value: Number(raw), quote, raw, after };
  if (isDate(raw)) return { type: "date", value: raw, quote, raw, after };
  return UNSURE.test(raw) ? undefined : { type: "text", value: raw, quote, raw, after };
}

// Without quotes only when every YAML reader takes it for the same text.
const isPlain = (v: string, inList: boolean) => {
  const s = scalar(v);
  return s?.type === "text" && s.raw === v && s.value === v && v !== "" && v === v.trim() && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/.test(v) && !/^(?:y|n|yes|no|on|off|true|false|null)$/i.test(v) && !(inList && /[,[\]{}]/.test(v));
};
export function yamlText(v: string, quote: Quote = "", inList = false): string {
  if (quote === "" && isPlain(v, inList)) return v;
  if (quote === "'" && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/.test(v)) return `'${v.replace(/'/g, "''")}'`;
  return JSON.stringify(v).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
function checked(name: string, type: ContentFileField["type"], v: unknown): Value {
  if (type === "text" && typeof v === "string") return v;
  if (type === "number" && typeof v === "number" && Number.isFinite(v)) return v;
  if (type === "boolean" && typeof v === "boolean") return v;
  if (type === "list" && isTexts(v)) return v;
  if (type === "date" && typeof v === "string" && isDate(v)) return v;
  throw new Error(`${name}: ${{ text: "give a text", number: "give a number", boolean: "choose yes or no", list: "give a list of texts", date: "give a date such as 2026-12-31", other: "this can only be changed in the file itself" }[type]}`);
}

type Item = { value: string; quote: Quote; raw: string }; // raw: with its comment lines, when it has a line of its own
// An item that stays keeps its own writing; a new one is written like the first.
const listOf = (items: Item[], fresh: (v: string) => string) => {
  const left = [...items];
  return (values: string[]) =>
    values.map((v) => {
      const i = left.findIndex((x) => x.value === v);
      return i < 0 ? fresh(v) : left.splice(i, 1)[0].raw;
    });
};

// ["a", b] on one line. undefined: something other than texts in it.
function flowList(s: string): { items: Item[]; raw: string; after: string } | undefined {
  const items: Item[] = [];
  let i = 1;
  const skip = () => {
    while (s[i] === " " || s[i] === "\t") i++;
  };
  for (skip(); s[i] !== "]"; skip()) {
    const raw = (s[i] === '"' ? /^"(?:[^"\\]|\\.)*"/ : s[i] === "'" ? /^'(?:[^']|'')*'/ : /^[^,[\]{}]+/).exec(s.slice(i))?.[0];
    const one = raw && scalar(raw.trimEnd());
    if (!raw || !one || typeof one.value !== "string" || !one.value || one.after || (!one.quote && one.type !== "text")) return undefined;
    items.push({ value: one.value, quote: one.quote, raw: one.raw });
    i += raw.length;
    skip();
    if (s[i] === ",") i++;
    else if (s[i] !== "]") return undefined;
  }
  return NOTE.test(s.slice(i + 1)) ? { items, raw: s.slice(0, i + 1), after: s.slice(i + 1) } : undefined;
}

function entryOf(lines: string[], eol: string): Entry {
  const raw = lines.join("");
  const [head, key] = KEY.exec(lines[0])!;
  const name = key.replace(/^(["'])(.*)\1$/, "$2");
  const inline = lines[0].slice(head.length).replace(/\r?\n$/, "");
  const end = lines[0].slice(head.length + inline.length) || eol;
  const gap = /^[ \t]*/.exec(inline)![0];
  const value = inline.slice(gap.length);
  const rest = lines.slice(1);
  const more = rest.filter((l) => l.trim() && !/^\s*#/.test(l));
  const other: Entry = { raw, key, quote: "", field: { name, type: "other", value: lf(raw.slice(head.length)).trim() } };
  const empty = !value || value.startsWith("#");

  if (!more.length) {
    if (value.startsWith("[")) {
      const list = flowList(value);
      if (!list) return other;
      const quote = list.items[0]?.quote ?? "";
      const set = (v: Value) => `${head}${gap}[${listOf(list.items, (x) => yamlText(x, quote, true))(v as string[]).join(", ")}]${list.after}${end}${rest.join("")}`;
      return { raw, key, quote, field: { name, type: "list", value: list.items.map((i) => i.value) }, set };
    }
    const one = empty ? { type: "text" as const, value: "", quote: "" as const, after: value ? gap + value : "" } : scalar(value);
    if (!one) return other;
    const write = (v: Value) => (one.type === "text" || (one.type === "date" && one.quote) ? yamlText(v as string, one.quote) : String(v));
    return { raw, key, quote: one.quote, field: { name, type: one.type, value: one.value } as ContentFileField, set: (v) => `${head}${empty ? " " : gap}${write(v)}${one.after}${end}${rest.join("")}` };
  }

  // A list with an item on each line. Comments above an item go with it.
  if (!empty) return other;
  const items: Item[] = [];
  let above = "";
  let indent: string | undefined;
  for (const l of rest) {
    if (!more.includes(l)) {
      above += l;
      continue;
    }
    const [, space, dash, text] = /^([ \t]*)(-[ \t]+)([^\r\n]*)/.exec(l) ?? [];
    const one = text === undefined ? undefined : scalar(text);
    if (!one || typeof one.value !== "string" || !one.value || (!one.quote && one.type !== "text") || (indent !== undefined && indent !== space + dash)) return other;
    indent = space + dash;
    items.push({ value: one.value, quote: one.quote, raw: above + (l.endsWith("\n") ? l : l + eol) });
    above = "";
  }
  const set = (v: Value) => {
    const values = v as string[];
    if (!values.length) return `${head} []${gap}${value}${end}${above}`;
    return lines[0] + listOf(items, (x) => `${indent}${yamlText(x, items[0].quote)}${eol}`)(values).join("") + above;
  };
  return { raw, key, quote: items[0].quote, field: { name, type: "list", value: items.map((i) => i.value) }, set };
}

// undefined: not the simple `key: value` form Nightdog can edit.
function entriesOf(text: string, eol: string): Entry[] | undefined {
  const groups: string[][] = [];
  const loose: string[] = [];
  for (const l of rows(text)) {
    if (KEY.test(l)) groups.push([l]);
    else if (!/^(?:\s|#|-[ \t])/.test(l)) return undefined;
    else if (groups.length) groups.at(-1)!.push(l);
    else if (l.trim() && !l.startsWith("#")) return undefined;
    else loose.push(l);
  }
  const entries = groups.map((g) => entryOf(g, eol));
  if (new Set(entries.map((e) => e.field!.name)).size !== entries.length) return undefined;
  return [...(loose.length ? [{ raw: loose.join(""), key: "", quote: "" as const }] : []), ...entries];
}

// --- MDX in the text -----------------------------------------------------------------------------------------------------------

const at = (re: RegExp, s: string, i: number) => {
  re.lastIndex = i;
  return re.exec(s);
};
const BLANK = /[ \t]*(?:\r?\n|$)/y;
const FENCE = /[ \t]*(`{3,}(?![^\n]*`)|~{3,})[^\n]*(?:\n|$)/y;
const ESM = /(?:import|export)[ \t{*]/y;
const TAG = /<(?:[A-Za-z_$>]|\/)/y;
const LINK = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^\s<>@/]+@[^\s<>]+)>/y;

// The end of a code block that starts here.
function fenceEnd(s: string, i: number): number | undefined {
  const open = at(FENCE, s, i);
  if (!open) return undefined;
  const close = new RegExp(`[ \\t]*${open[1][0]}{${open[1].length},}[ \\t]*(?:\\r?\\n|$)`, "y");
  let j = i + open[0].length;
  while (j < s.length) {
    const end = at(close, s, j);
    if (end) return j + end[0].length;
    const next = s.indexOf("\n", j);
    j = next < 0 ? s.length : next + 1;
  }
  return j;
}

// Where a code span closes: the next run of as many backticks before a blank line. Asked from front to back, so every run is passed
// once: a file full of loose backticks must not hang the app.
function codeEnds(s: string) {
  const runs = new Map<number, number[]>();
  for (const m of s.matchAll(/`+/g)) runs.get(m[0].length)?.push(m.index) ?? runs.set(m[0].length, [m.index]);
  const blanks = [...s.matchAll(/\n(?=[ \t]*\r?\n)/g)].map((m) => m.index);
  const seen = new Map<number, number>();
  let b = 0;
  return (from: number, size: number): number | undefined => {
    const all = runs.get(size) ?? [];
    let n = seen.get(size) ?? 0;
    while (all[n] < from) n++;
    seen.set(size, n);
    while (blanks[b] < from) b++;
    return all[n] < (blanks[b] ?? s.length) ? all[n] + size : undefined;
  };
}

// The block that starts here: up to a blank line outside every tag and brace, or a code block. mdx: it holds code (import, export, a
// component, an expression, HTML), so it is kept as a whole. undefined: something is not closed.
function blockAt(s: string, start: number, isMdx: boolean, codeEnd: ReturnType<typeof codeEnds>): { end: number; mdx: boolean } | undefined {
  // md: text, also between tags; open and close: inside a tag; js: an expression; tpl: a template string.
  const esm = isMdx && !!at(ESM, s, start);
  const stack: ("md" | "open" | "close" | "js" | "tpl")[] = [esm ? "js" : "md"];
  let mdx = esm;
  let i = start;
  while (i < s.length) {
    const mode = stack[stack.length - 1];
    const c = s[i];
    if (c === "\n" && stack.length === 1 && at(BLANK, s, i + 1)) return { end: i + 1, mdx };
    if (mode === "md") {
      const fence = i === 0 || s[i - 1] === "\n" ? fenceEnd(s, i) : undefined;
      if (fence) {
        if (stack.length === 1) return { end: i > start ? i : fence, mdx };
        i = fence;
      } else if (c === "\\") i += 2;
      else if (c === "`") {
        const run = at(/`+/y, s, i)![0].length;
        i = codeEnd(i + run, run) ?? i + run;
      } else if (s.startsWith("<!--", i)) {
        const end = s.indexOf("-->", i + 4);
        if (end < 0) return undefined;
        mdx = true;
        i = end + 3;
      } else if (c === "<" && !isMdx && at(LINK, s, i)) i += at(LINK, s, i)![0].length;
      else if (c === "<" && at(TAG, s, i)) {
        mdx = true;
        if (isMdx) stack.push(s[i + 1] === "/" ? "close" : "open");
        i += s[i + 1] === "/" ? 2 : 1;
      } else if (c === "{" && isMdx) {
        mdx = true;
        stack.push("js");
        i++;
      } else i++;
    } else if (mode === "open" || mode === "close") {
      if (c === '"' || c === "'") {
        const end = s.indexOf(c, i + 1);
        if (end < 0) return undefined;
        i = end + 1;
      } else if (c === "{") {
        stack.push("js");
        i++;
      } else if (c === "/" && s[i + 1] === ">") {
        stack.pop();
        i += 2;
      } else if (c === ">") {
        stack.pop();
        if (mode === "open") stack.push("md");
        else if (stack.length < 2 || stack.pop() !== "md") return undefined;
        i++;
      } else i++;
    } else if (mode === "js") {
      if (c === '"' || c === "'") {
        const text = at(c === '"' ? /"(?:[^"\\\n]|\\[\s\S])*"/y : /'(?:[^'\\\n]|\\[\s\S])*'/y, s, i);
        if (!text) return undefined;
        i += text[0].length;
      } else if (c === "/" && s[i + 1] === "/") i = s.indexOf("\n", i) < 0 ? s.length : s.indexOf("\n", i);
      else if (c === "/" && s[i + 1] === "*") {
        const end = s.indexOf("*/", i + 2);
        if (end < 0) return undefined;
        i = end + 2;
      } else {
        if (c === "`") stack.push("tpl");
        else if ("{([".includes(c)) stack.push("js");
        else if ("})]".includes(c)) {
          if (stack.length === 1) return undefined;
          stack.pop();
        } else if (c === "<" && at(TAG, s, i) && s[i + 1] !== "/" && !/[\w$)\]]/.test(s[i - 1] ?? "")) stack.push("open"); // not a<b or useState<T>
        i++;
      }
    } else if (c === "`") {
      stack.pop();
      i++;
    } else if (c === "$" && s[i + 1] === "{") {
      stack.push("js");
      i += 2;
    } else i += c === "\\" ? 2 : 1;
  }
  return stack.length === 1 ? { end: s.length, mdx } : undefined;
}

const PLACE = /<!-- mdx \d+ -->/;
const placeOf = (n: number) => `<!-- mdx ${n} -->`;

function splitMdx(s: string, isMdx: boolean): { view: string; kept: string[] } | undefined {
  const kept: string[] = [];
  const codeEnd = codeEnds(s);
  let view = "";
  for (let i = 0; i < s.length; ) {
    const blank = at(BLANK, s, i);
    const block = blank ? { end: i + blank[0].length, mdx: false } : blockAt(s, i, isMdx, codeEnd);
    if (!block) return undefined;
    const text = s.slice(i, block.end);
    if (block.mdx) {
      const eol = /(?:\r?\n)?$/.exec(text)![0];
      kept.push(text.slice(0, text.length - eol.length));
      view += placeOf(kept.length) + eol;
    } else {
      if (PLACE.test(text)) return undefined; // the file has such a line of its own
      view += text;
    }
    i = block.end;
  }
  return { view, kept };
}

function fillMdx(view: string, kept: string[]): string {
  const seen = new Set<number>();
  return rows(view)
    .map((row) => {
      const [, n, eol] = /^<!-- mdx ([1-9]\d*) -->(\r?\n)?$/.exec(row) ?? [];
      if (!n) {
        const stray = PLACE.exec(row);
        if (stray) throw new Error(`Put ${stray[0]} on a line of its own.`);
        return row;
      }
      if (kept[Number(n) - 1] === undefined) throw new Error(`${placeOf(Number(n))} is not a block of this file. Put the line back as it was or remove it.`);
      if (seen.has(Number(n))) throw new Error(`${placeOf(Number(n))} appears twice; a block can only appear once.`);
      seen.add(Number(n));
      return kept[Number(n) - 1] + (eol ?? "");
    })
    .join("");
}

// --- The file ------------------------------------------------------------------------------------------------------------------

const startBlank = (s: string) => /^(?:[ \t]*\r?\n)*/.exec(s)![0];

// undefined: Nightdog cannot take this file apart and put it together again unchanged, so it opens as plain text.
export function parseFile(text: string, isMdx: boolean): Parsed | undefined {
  const eol = eolOf(text);
  const head = HEAD.exec(text);
  const open = head?.[1] ?? /^\uFEFF?/.exec(text)![0];
  const body = text.slice(head?.[0].length ?? open.length);
  const entries = head ? entriesOf(head[2], eol) : [];
  const lead = startBlank(body);
  const core = body.slice(lead.length).trimEnd();
  const mdx = splitMdx(core, isMdx);
  if (!entries || !mdx || (!head && /^(?:---|\+\+\+)[ \t]*\r?\n/.test(body))) return undefined; // frontmatter that is not closed, or TOML
  const parsed: Parsed = { entries, ...mdx, parts: { open, close: head?.[3] ?? "", lead, tail: body.slice(lead.length + core.length) }, eol };
  const all = Object.fromEntries(fieldsOf(parsed).map((f) => [f.name, f.value]));
  return buildFile(parsed, all, lf(mdx.view)) === text ? parsed : undefined;
}

export const fieldsOf = (p: Parsed): ContentFileField[] => p.entries.flatMap((e) => (e.field ? [e.field] : []));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The file with other values and another text; what is not given or did not change stays as written.
export function buildFile(p: Parsed, values: Record<string, unknown> = {}, body?: string): string {
  const given = new Map(Object.entries(values));
  const head = p.entries.map((e) => {
    const v = e.field && given.get(e.field.name);
    if (!e.field || !given.delete(e.field.name) || same(v, e.field.value)) return e.raw;
    const value = checked(e.field.name, e.field.type, v);
    return e.set!(value);
  });
  if (given.size) throw new Error(`This file has no field ${[...given.keys()][0].slice(0, 80)}.`);
  const { open, close, lead, tail } = p.parts;
  let view = p.view;
  if (body !== undefined) {
    const next = lf(body);
    view = keepEndings(p.view, next.slice(startBlank(next).length).trimEnd(), p.eol);
  }
  // The first text of an empty file gets a blank line above it and a line end.
  const [above, below] = p.view || !view ? [lead, tail] : [close ? p.eol : "", p.eol];
  return open + head.join("") + (close && view && !close.endsWith("\n") ? close + p.eol : close) + above + fillMdx(view, p.kept) + below;
}

// As buildFile, and looks at the result again: every field reads back as it was meant and nothing is left open.
export function editFile(p: Parsed, isMdx: boolean, values: Record<string, unknown>, body?: string): string {
  const text = buildFile(p, values, body);
  const now = parseFile(text, isMdx);
  if (!now) throw new Error(isMdx ? "The text has a tag or a { that is not closed. In MDX, write \\< and \\{ for the characters themselves." : "The text has a comment that is not closed.");
  const want = fieldsOf(p).map((f) => [f.name, Object.hasOwn(values, f.name) ? values[f.name] : f.value]);
  if (!same(want, fieldsOf(now).map((f) => [f.name, f.value]))) throw new Error("This value cannot be written in the file. Change it in the file itself.");
  return text;
}
