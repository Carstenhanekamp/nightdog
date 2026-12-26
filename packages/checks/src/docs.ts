import type { Issue } from "@rigora/protocol";
import { posix } from "node:path";

// Documentation that names something that is not there (plan 0074). A missing path alone is no error: docs name examples and the
// reader's own files all the time. Each rule asks for evidence that it should be here (decision 0112). Quiet goes before complete.

export type DocsRule = "link" | "anchor" | "layout" | "removed" | "command";
// path: what the target leads to, from the top of the repository; the caller drops what .gitignore covers.
export interface DocsFinding {
  rule: DocsRule;
  file: string;
  line: number;
  target: string;
  path?: string;
}
// All paths are as Git writes them: from the top of the repository, with "/", on every system.
export interface DocsInput {
  prefix: string; // the project inside its repository: "" or "apps/shop/"
  files: string[]; // everything in the repository; a symbolic link or a submodule counts as a file
  links?: string[]; // which of those are symbolic links: never read
  removed: string[]; // what Git knows was deleted
  read: (file: string) => Promise<string>;
}

const ROOT_DOC = /^(README|AGENTS|CLAUDE)\.md$/i;
// file: from the project folder. The Documentation view of Memory lists the same files (plan 0075).
export const isDoc = (file: string) => ROOT_DOC.test(file) || (/^docs\/.*\.mdx?$/i.test(file) && !/(^|\/)change-?log/i.test(file));

// The line says itself that it is not there (yet, or any more).
const SAID = /\b(planned|not (yet )?built|not yet|yet to|coming|later|todo|will be|future|does not exist|doesn't exist|removed|deleted|no longer|used to|gepland|nog niet|komt nog|bestaat niet|verwijderd|niet meer)\b/i;
// Made by a build or kept out of Git in nearly every project, also where no .gitignore can tell.
const MADE = /(^|\/)(node_modules|dist|build|out|coverage|target|\.next|\.turbo|\.vercel|\.git|\.DS_Store|\.env(\.[\w.]+)?)(\/|$)/;
// A tool that makes a site of the docs folder makes its own pages and headings, so a link there can be right without a file.
const SITE = /^(mkdocs\.ya?ml|zensical\.toml|(docs\/(source\/)?)?(conf\.py|myst\.yml|mint\.json|docs\.json)|(docs\/|website\/)?docusaurus\.config\.\w+|(docs\/)?\.vitepress\/config\.\w+|(docs\/)?book\.toml|docs\/(package\.json|_config\.yml|theme\.config\.\w+|astro\.config\.\w+))$/;

const clean = (s: string, max = 120) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").slice(0, max);

export async function checkDocs(o: DocsInput): Promise<DocsFinding[]> {
  const files = new Set(o.files);
  const folders = foldersOf(o.files);
  // A path inside a submodule or a symbolic link cannot be seen, so it counts as there.
  const has = (p: string) => files.has(p) || folders.has(p) || parentsOf(p).some((d) => files.has(d));
  const removed = new Set(o.removed);
  const removedFolders = foldersOf(o.removed);
  const gone = (p: string) => (removed.has(p) || (p !== "." && removedFolders.has(p))) && !has(p);
  const links = new Set(o.links);
  const inProject = (f: string) => f.slice(o.prefix.length);
  const mine = o.files.filter((f) => f.startsWith(o.prefix));
  const site = mine.some((f) => SITE.test(inProject(f)));
  const docs = mine.filter((f) => isDoc(inProject(f)) && !links.has(f));
  const tools = docs.length ? await readTools(o) : undefined;
  const texts = new Map<string, Promise<string>>();
  const read = (f: string) => texts.get(f) ?? texts.set(f, o.read(f).catch(() => "")).get(f)!;
  const anchors = new Map<string, Set<string>>();

  const out = new Map<string, DocsFinding>();
  for (const file of docs) {
    const root = ROOT_DOC.test(inProject(file));
    const here = posix.dirname(file);
    const add = (rule: DocsRule, target: string, line: number, path?: string) => {
      const key = `${rule}\0${file}\0${target}`;
      if (!out.has(key)) out.set(key, { rule, file, line, target, ...(path !== undefined && { path }) });
    };
    const { lines, blocks } = parse(await read(file));

    for (const l of lines) {
      for (const href of l.fence === undefined ? linksIn(l.prose) : []) {
        if (/^([a-z][a-z\d+.-]*:|\/|\{|<|\$)/i.test(href)) continue; // another site, the root of a site, a template
        const [before, anchor] = [href.replace(/#.*$/s, ""), /#(.*)$/s.exec(href)?.[1]];
        const path = before.replace(/\?.*$/s, "");
        const to = path ? posix.join(here, decoded(path)).replace(/\/$/, "") : file;
        if (to.startsWith("..")) continue; // ../../issues leads to a page of GitHub
        const found = [to, `${to}.md`, `${to}.mdx`, posix.join(to, "index.md"), posix.join(to, "README.md")].find((p) => files.has(p));
        const strict = root || !site;
        if (!found && !has(to)) {
          if (strict || gone(to) || gone(`${to}.md`)) add("link", href, l.n, to);
        } else if (anchor && strict && found && /\.mdx?$/i.test(found) && !links.has(found)) {
          if (!anchors.has(found)) anchors.set(found, anchorsOf(await read(found)));
          if (!anchors.get(found)!.has(decoded(anchor).toLowerCase())) add("anchor", href, l.n);
        }
      }
      if (SAID.test(l.text)) continue;
      const code = l.fence === undefined ? l.code : [l.text];
      if (root && tools && (l.fence === undefined || /^(sh|bash|shell|zsh|console|terminal|)$/i.test(l.fence)))
        for (const c of code) {
          const missing = missingScript(c, tools);
          if (missing) add("command", missing, l.n);
        }
      for (const word of l.fence === undefined ? code : l.text.split(/[\s"'`,;(){}=]+/)) {
        const t = word.trim().replace(/:\d+(:\d+)?$/, "").replace(/[.,:]$/, "");
        if (!isPath(t)) continue;
        const places = [...new Set([posix.join(o.prefix, t), posix.join(here, t), posix.normalize(t)])].map((p) => p.replace(/\/$/, ""));
        if (places.some((p) => p.startsWith("..") || has(p))) continue;
        const was = places.find(gone);
        if (was) add("removed", t, l.n, was);
      }
    }
    if (root) for (const b of blocks) for (const m of layout(b, (p) => has(posix.join(o.prefix, p)))) add("layout", m.path, m.n, posix.join(o.prefix, m.path));
  }
  // A path in a folder list that was deleted is one finding, not two.
  const list = [...out.values()];
  return list.filter((f) => f.rule !== "removed" || !list.some((x) => x !== f && x.rule === "layout" && x.file === f.file && x.path === f.path));
}

const FIX: Record<DocsRule, string> = {
  link: "Point the link to where the page is now, or take it out.",
  anchor: "Point the link to the heading as it is now, or leave the part after # out.",
  layout: "Take it out of the list or use its new name. If it is planned, say so on that line.",
  removed: "Look what replaced it in the code and correct the text around it too, or take it out.",
  command: "Use the script that does this now (see package.json), or take it out.",
};
const said: Record<DocsRule, (file: string, target: string) => string> = {
  link: (f, t) => `${f} links to ${t}, which does not exist`,
  anchor: (f, t) => `${f} links to ${t}, but that heading does not exist`,
  layout: (f, t) => `${f} lists ${t}, which does not exist`,
  removed: (f, t) => `${f} names ${t}, which was deleted`,
  command: (f, t) => `${f} says to run ${t}, which is no script of this project`,
};
// The line is not in the key: an ignore survives an edit higher up in the file.
export const docsIssue = (f: DocsFinding, prefix = ""): Issue => {
  const file = f.file.slice(prefix.length);
  return { key: `docs:${f.rule}:${file}:${clean(f.target)}`, source: "docs", severity: "warning", title: said[f.rule](file, clean(f.target)), place: { file, line: f.line }, area: "memory", fix: FIX[f.rule] };
};

// ---------------------------------------------------------------------------
// Paths

const parentsOf = (p: string): string[] => {
  const out: string[] = [];
  for (let d = posix.dirname(p); d !== "." && d !== "/"; d = posix.dirname(d)) out.push(d);
  return out;
};
const foldersOf = (files: string[]) => {
  const out = new Set<string>(["."]);
  for (const f of files) for (let d = posix.dirname(f); d !== "." && !out.has(d); d = posix.dirname(d)) out.add(d);
  return out;
};
// A path in the text: no address, route, package (@x/y), glob or placeholder; with a "/" or an extension.
const isPath = (t: string) => t.length > 2 && t.length < 200 && /^[\w.][\w.@()[\]+-]*(\/[\w.@()[\]+-]+)*\/?$/.test(t) && (t.includes("/") || /\.[a-z]\w{0,5}$/i.test(t)) && !MADE.test(t);
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// ---------------------------------------------------------------------------
// Markdown: only what the rules need

type Line = { n: number; text: string; prose: string; code: string[]; fence?: string }; // fence: the language of the code block it is in
type Block = { n: number; text: string }[];

function parse(text: string): { lines: Line[]; blocks: Block[] } {
  const lines: Line[] = [];
  const blocks: Block[] = [];
  let open: { mark: string; lang: string } | undefined;
  let comment = false;
  const all = text.split(/\r?\n/);
  // Frontmatter is for tools, not for readers.
  const start = all[0]?.trim() === "---" ? Math.max(0, all.findIndex((l, i) => i > 0 && l.trim() === "---") + 1) : 0;
  for (let i = start; i < all.length; i++) {
    let l = all[i];
    const f = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([^\s`{]*)/.exec(l);
    if (open) {
      if (f && f[1].startsWith(open.mark) && /^[\s>]*[`~]+\s*$/.test(l)) open = undefined;
      else {
        lines.push({ n: i + 1, text: l, prose: "", code: [], fence: open.lang });
        blocks.at(-1)!.push({ n: i + 1, text: l });
      }
      continue;
    }
    if (f && !comment) {
      open = { mark: f[1], lang: f[2] };
      blocks.push([]);
      continue;
    }
    // Comments are not shown, so nothing in them is checked.
    if (comment) {
      const end = l.indexOf("-->");
      if (end < 0) continue;
      l = l.slice(end + 3);
      comment = false;
    }
    l = l.replace(/<!--.*?-->/g, " ");
    const from = l.indexOf("<!--");
    if (from >= 0) {
      l = l.slice(0, from);
      comment = true;
    }
    const code: string[] = [];
    const prose = l.replace(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (m, _t, c: string) => (code.push(c.trim()), " ".repeat(m.length)));
    lines.push({ n: i + 1, text: l, prose, code });
  }
  return { lines, blocks };
}

function linksIn(prose: string): string[] {
  const inline = [...prose.matchAll(/\]\(\s*(?:<([^>]+)>|([^()\s]+(?:\([^()\s]*\)[^()\s]*)*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)].map((m) => m[1] ?? m[2]);
  const defined = [...prose.matchAll(/^\s{0,3}\[(?!\^)[^\]]+\]:\s*<?([^\s>]+)>?(?:\s+["'(].*)?\s*$/g)].map((m) => m[1]); // [^1]: is a footnote
  const html = [...prose.matchAll(/<(?:a|img|source|video|audio)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)].map((m) => m[1]);
  const sets = [...prose.matchAll(/\ssrcset=["']([^"']+)["']/gi)].flatMap((m) => m[1].split(",").map((s) => s.trim().split(/\s+/)[0]));
  return [...inline, ...defined, ...html, ...sets].filter(Boolean);
}

// The anchors GitHub makes of the headings, and the ones written by hand.
export function anchorsOf(text: string): Set<string> {
  const out = new Set(["", "top", "readme"]);
  const seen = new Map<string, number>();
  const { lines } = parse(text);
  const heading = (h: string) => {
    for (const s of new Set([slug(h), slug(h.replace(/:[\w+-]+:/g, ""))])) {
      const n = seen.get(s) ?? 0;
      seen.set(s, n + 1);
      out.add(n ? `${s}-${n}` : s);
    }
  };
  lines.forEach((l, i) => {
    if (l.fence !== undefined) return;
    for (const m of l.text.matchAll(/\s(?:id|name)=["']([^"']+)["']/g)) out.add(m[1].toLowerCase());
    for (const m of l.text.matchAll(/\{\s*#([\w:.-]+)[^}]*\}/g)) out.add(m[1].toLowerCase());
    const hash = /^\s{0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(l.text);
    const under = lines[i + 1]?.n === l.n + 1 && lines[i + 1].fence === undefined && /^\s{0,3}(=+|-+)\s*$/.test(lines[i + 1].text) && l.text.trim();
    if (hash) heading(hash[1]);
    else if (under) heading(under);
    for (const m of l.text.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi)) heading(m[1]);
  });
  return out;
}
const slug = (h: string) =>
  h
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\{\s*#[^}]*\}/g, "")
    .replace(/[*`]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");

// ---------------------------------------------------------------------------
// A folder list in a code block, flat or as a tree. Only when most of it is there it is about this project.

function layout(block: Block, has: (path: string) => boolean): { path: string; n: number }[] {
  const tree = block.some((l) => /[├└]|\|--|\+--/.test(l.text));
  const rows: { path: string; n: number; text: string }[] = [];
  const stack: { depth: number; path: string }[] = [];
  let other = 0;
  for (const { text, n } of block) {
    if (!text.trim() || /^[\s│|]*$/.test(text)) continue;
    const m = /^([\s│|├└─+`\\-]*)([\w.@()[\]][\w.@()[\]/+-]*)(\s{2,}\S.*|\s+(?:#|\/\/|←|<-|→|—|–|-)\s*.*|\s*)$/.exec(text);
    if (!m) {
      if (!/^[\s│|├└─+`\\-]*(\.\.\.|…)/.test(text)) other++;
      continue;
    }
    const [, lead, name] = m;
    if (/^\.{3}/.test(name)) continue;
    while (stack.length && stack.at(-1)!.depth >= lead.length) stack.pop();
    const own = name.replace(/\/+$/, "");
    // The first line of a tree is often the project itself ("my-app/"), which is no folder in it.
    const top = tree && !lead && !stack.length && !rows.length && (own === "." || !has(own));
    const path = top ? "" : posix.join(stack.at(-1)?.path ?? "", own);
    stack.push({ depth: lead.length, path });
    if (!top) rows.push({ path, n, text });
  }
  const folders = rows.filter((r) => r.path.includes("/") || /\/(\s|$)/.test(r.text) || tree);
  const missing = rows.filter((r) => !has(r.path) && !MADE.test(r.path));
  const wrong = missing.filter((r) => !SAID.test(r.text)); // a line that says it is planned counts for neither side
  const there = rows.length - missing.length;
  if (rows.length < 3 || rows.length < (rows.length + other) * 0.7 || folders.length < rows.length / 2 || there < 2 * wrong.length) return [];
  return wrong.filter((r) => !/NNNN|XXXX/.test(r.path));
}

// ---------------------------------------------------------------------------
// Commands

type Tools = { scripts: Set<string>; packages: string[] };
async function readTools(o: DocsInput): Promise<Tools | undefined> {
  const found = o.files.filter((f) => posix.basename(f) === "package.json" && !o.links?.includes(f));
  if (!found.length) return undefined;
  const tools: Tools = { scripts: new Set(), packages: [] };
  for (const text of await Promise.all(found.map((f) => o.read(f).catch(() => "")))) {
    try {
      const p = JSON.parse(text);
      for (const s of Object.keys(p.scripts ?? {})) tools.scripts.add(s);
      tools.packages.push(...Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies }));
    } catch {
      return undefined; // one that cannot be read may hold the script
    }
  }
  return tools;
}

// Commands of the package managers themselves. test and start are not here: they run a script.
const OWN = new Set(
  "access add approve-builds audit bin bugs build-native c cache cat-file ci completion config constraints create dedupe deploy deprecate diff dist-tag dlx docs doctor edit env exec explain explore fetch find-dupes fund generate-lock-entry get global help hook i import info init install install-completion install-test licenses link list ll login logout ls node npm nuke org outdated owner pack patch patch-commit patch-remove ping pkg plugin pm prefix profile prune publish query rb rebuild recursive remove repo restart rm root run sbom search self-update server set set-script setup shrinkwrap star stars stop store team token un uninstall unlink unplug unpublish unstar up update upgrade upgrade-interactive version versions view why whoami with workspace workspaces x yarn catalog".split(" "),
);
const USUAL = new Set(["dev", "build", "start", "test", "lint", "format", "typecheck", "type-check", "check", "preview", "e2e"]);

// The command when its script is nowhere in the project; nothing when that is not sure.
function missingScript(code: string, tools: Tools): string | undefined {
  const m = /^\s*(?:[$>]\s+)?(pnpm|npm|yarn|bun)\s+(run\s+)?([\w:-]+(?:\.[\w:-]+)*)(?=$|[\s;&|)])/.exec(code);
  if (!m) return undefined;
  const [, pm, run, name] = m;
  if (name.startsWith("-") || tools.scripts.has(name)) return undefined;
  if (!run && (pm === "npm" ? !["test", "start"].includes(name) : OWN.has(name) || (pm === "bun" && ["test", "build"].includes(name)))) return undefined;
  if (pm === "bun" && /\.\w+$/.test(name)) return undefined; // bun run file.ts
  // Without run it can be a tool of an installed package: pnpm tsc, pnpm playwright.
  if (!run && !USUAL.has(name) && (name === "tsc" || tools.packages.some((p) => p.includes(name)))) return undefined;
  if (name === "start" && pm === "npm" && !run) return undefined; // npm start also runs server.js
  return `${pm} ${run ? "run " : ""}${name}`;
}
