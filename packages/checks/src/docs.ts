import type { Issue } from "@nightdog/protocol";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { hasAnchor, linksIn, parseDocs, type Block } from "./docsText.ts";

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
  names?: string[]; // what the project's own folder is called: the first line of a folder tree
  files: string[]; // everything in the repository; a symbolic link or a submodule counts as a file
  links?: string[]; // which of those are symbolic links: never read
  removed: string[]; // what Git knows was deleted
  bins?: string[]; // the commands installed packages bring
  read: (file: string) => Promise<string>; // fails when it cannot be read
}

const ROOT_DOC = /^(README|AGENTS|CLAUDE)\.md$/i;
// file: from the project folder. The Documentation view of Memory lists the same files (plan 0075).
export const isDoc = (file: string) => ROOT_DOC.test(file) || (/^docs\/.*\.mdx?$/i.test(file) && !/(^|\/)change-?log/i.test(file));
// Pages about a moment: what they name was there then, so a deleted file in them is no error.
const MOMENT = /(^|[/_-])(adrs?|decisions?|plans?|rfcs?|history|releases?|release-?notes?|migrat\w*|upgrad\w*|archived?)([/_.-]|$)/i;

// The text says itself that it is not there. These words count for the whole paragraph:
const LEFT = String.raw`planned|(?:not|yet to) (?:be )?(?:built|made)|not yet|will be|(?:does|do) not exist|(?:doesn|don)['’]t exist|removed|deleted|dropped|gone|no longer|(?<!\b(?:is|are|be|was|were|been)\s)used to|renamed|moved (?:to|into|from)|replaced|replaces|formerly|previously|deprecated|obsolete|gepland|nog niet|nog geen|komt nog|bestaat niet|verwijderd|niet meer|hernoemd|verplaatst|vervangen|voorheen|(?:migrated|switched|converted|ported) (?:from|to)|moved away|(?:merged|split) into|superseded`;
// and these, which are in many a text, only for their own sentence.
const NOT = String.raw`coming|later|todo|future|instead of|rather than|(?:is|are) now|now called|old|(?:is|are|has|have|with|contains?) no|without|create|rm|another repo\w*|other repo\w*|(?:do not|don['’]t|must not|should not|avoid) (?:\w+ )?(?:create|creating|add|adding|commit|committing|use|using|run|running|recreate|introduce|call|write|need)|never|vroeger|oude|in plaats van|geen|nooit|zonder`;
const [WHOLE, ANY] = [new RegExp(String.raw`\b(?:${LEFT})\b`, "i"), new RegExp(String.raw`\b(?:${LEFT}|${NOT})\b`, "i")];
const NEVER_EDIT = /\bnever (edit|change|touch|modify)\b/gi; // names a file that should be there
const words = (text: string) => text.replace(/\]\([^()]*\)/g, "]").replace(/[_*]+/g, "").replace(NEVER_EDIT, " ");
const says = (text: string) => ANY.test(words(text));
const sentence = (text: string, at: number) => text.slice(Math.max(0, at - 400), at).split(/[.!?]\s/).at(-1)! + text.slice(at, at + 400).split(/[.!?](?:\s|$)/)[0];
const MOVES = /^\s*(?:[$>]\s)?\s*(git (mv|rm)|mv|rm|touch|mkdir)\s/; // what it names is not there before, or not after
const LISTED = /\b(optional|optionally|generated|created|creates?|at runtime|if needed|when needed|example|soon|optioneel|gemaakt)\b/i;
// Made by a build or kept out of Git in nearly every project, also where no .gitignore can tell.
const MADE = /(^|\/)(node_modules|dist|build|out|coverage|target|te?mp|logs?|uploads|\.next|\.turbo|\.vercel|\.git|\.DS_Store|\.env(\.[\w.]+)?)(\/|$)/;
const PLACEHOLDER = /NNNN|XXXX|YYYY|(^|\/)(path\/to|your|my|some|foo|bar|example)([/_.-]|$)|^(file|page|image|script-name)(\.\w+)?$|…/i;
// A tool that makes a site of the docs folder makes its own pages and headings, so a link there can be right without a file.
const SITE = [
  /(^|\/)(docusaurus|rspress)\.config\.\w+$/,
  /^(docs\/|docs\/source\/|website\/)?(mkdocs\.ya?ml|zensical\.toml|_config\.yml|\.vitepress\/config|\.vuepress\/|book\.toml|hugo\.(toml|ya?ml)|\.gitbook\.ya?ml|retype\.yml|mint\.json|docs\.json|myst\.yml)/,
  /^(docs\/(source\/)?)?conf\.py$/,
  /(^|\/)docs\/(.*\/)?(package\.json|Gemfile|index\.html|config\.toml|conf\.py|mkdocs\.yml|antora\.yml|\.?eleventy(\.config)?\.\w+|(theme|astro|next|quartz|source)\.config\.\w+|sidebars\.\w+|_sidebar\.md|[^/]*\.mdx)$/i,
  /^source\.config\.\w+$/,
];
// Bare names that every project and every example has, or that a script writes.
const COMMON = /^(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|(config|settings|data|index|main|app)\.\w+|[^/]+\.(png|jpe?g|gif|webp|svg|mp4|webm|pdf|csv|log|txt))$/i;
const MAX_TEXT = 1024 * 1024; // a page this long is no page

const clean = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").slice(0, max);

export async function checkDocs(o: DocsInput): Promise<DocsFinding[]> {
  const files = new Set(o.files);
  const folders = foldersOf(o.files);
  // A path inside a submodule or a symbolic link cannot be seen, so it counts as there.
  const has = (p: string) => files.has(p) || folders.has(p) || parentsOf(p).some((d) => files.has(d));
  const removed = new Set(o.removed);
  const removedFolders = foldersOf(o.removed);
  const gone = (p: string) => (removed.has(p) || (p !== "." && removedFolders.has(p))) && !has(p);
  // "src/index.ts" of a text about every package: right somewhere, so not wrong.
  // On a site ./setup can be setup-js.md or setup.en.md.
  const variants = new Map<string, boolean>();
  const hasVariant = (to: string) => variants.get(to) ?? variants.set(to, o.files.some((f) => f.startsWith(to.replace(/\.mdx?$/, "")) && /^[-.][^/]+$/.test(f.slice(to.replace(/\.mdx?$/, "").length)))).get(to)!;
  let byName: Map<string, string[]> | undefined;
  const elsewhere = (t: string) => {
    if (!byName) {
      byName = new Map();
      for (const f of [...o.files, ...folders]) byName.get(posix.basename(f))?.push(f) ?? byName.set(posix.basename(f), [f]);
    }
    return has(t) || !!byName.get(posix.basename(t))?.some((f) => f.endsWith(`/${t}`));
  };
  const links = new Set(o.links);
  const inProject = (f: string) => f.slice(o.prefix.length);
  const mine = o.files.filter((f) => f.startsWith(o.prefix));
  const docs = mine.filter((f) => isDoc(inProject(f)) && !links.has(f));
  if (!docs.length) return [];
  const tools = await readTools(o);
  const names = new Set([".", "root", "repo", "repository", "project", ...(o.names ?? []), ...(tools?.name ? [tools.name] : [])].map(bare));
  const texts = new Map<string, Promise<string | undefined>>();
  const read = (f: string) => texts.get(f) ?? texts.set(f, o.read(f).then((t) => (t.length > MAX_TEXT || t.includes("\0") ? undefined : t), () => undefined)).get(f)!;
  const anchors = new Map<string, (anchor: string) => boolean>();

  const pages: { file: string; blocks: Block[]; links: { href: string; line: number }[] }[] = [];
  for (const file of docs) {
    const text = await read(file);
    if (text === undefined) continue;
    const blocks = parseDocs(text);
    pages.push({ file, blocks, links: blocks.flatMap((b) => (b.fence === undefined ? linksIn(b) : [])) });
  }
  // Links such as ./setup for setup.md work on no other place than a site, so a few of them show there is one, whatever makes it.
  const bareLinks = new Set(pages.filter((p) => !ROOT_DOC.test(inProject(p.file))).flatMap((p) => p.links.map((l) => posix.join(posix.dirname(p.file), decoded(l.href.replace(/[?#].*$/s, "")))).filter((to) => !has(to) && (files.has(`${to}.md`) || files.has(`${to}.mdx`)))));
  const site = bareLinks.size >= 3 || mine.some((f) => SITE.some((s) => s.test(inProject(f))));

  const out = new Map<string, DocsFinding>();
  for (const { file, blocks, links: pageLinks } of pages) {
    const root = ROOT_DOC.test(inProject(file));
    const moment = !root && MOMENT.test(inProject(file).slice("docs/".length));
    const here = posix.dirname(file);
    const add = (rule: DocsRule, target: string, line: number, path?: string) => {
      const key = `${rule}\0${file}\0${target}`;
      if (!out.has(key)) out.set(key, { rule, file, line, target, ...(path !== undefined && { path }) });
    };
    // Scripts of a package.json the page shows are the reader's.
    const shown = new Set(blocks.flatMap((b) => (b.fence !== undefined && /^jsonc?$/i.test(b.fence) ? [...b.text.matchAll(/"([\w:.-]{1,60})"\s{0,9}:\s{0,9}"/g)].map((m) => m[1]) : [])));
    const command = (code: string, line: number, sure: boolean, excused = false) => {
      if (!root || !tools) return true;
      // One after another: after cd to a folder that is not here, or a fresh project, the rest is about that.
      for (const part of code.split(/&&|\|\||;/)) {
        const cd = /^\s*(?:[$>]\s+)?cd\s+["']?([^\s"']+)/.exec(part)?.[1];
        if (cd && ![posix.join(o.prefix, cd), posix.join(here, cd)].some((p) => has(p.replace(/\/$/, "")))) return false;
        if (/\bgit\s+clone\b|\b(npx|pnpx|bunx|dlx|npm|pnpm|yarn|bun)\s+(create|init|(\S+\s+){0,2}create-)/.test(part)) return false;
        const missing = missingScript(part, tools, sure);
        if (missing && !excused && !shown.has(missing.name)) add("command", missing.said, line);
      }
      return true;
    };
    const place = (word: string, line: number) => {
      const t = word.trim().replace(/(:\d+([:-]\d+)?|#L\d+(-L?\d+)?)$/, "").replace(/[.,:]$/, "");
      // In docs/ a bare name such as server.js is nearly always the reader's own.
      if (moment || (!root && !t.includes("/")) || !isPath(t) || PLACEHOLDER.test(t) || COMMON.test(t)) return;
      const places = [...new Set([posix.join(o.prefix, t), posix.join(here, t), posix.normalize(t)])].map((p) => p.replace(/\/$/, ""));
      if (places.some((p) => p.startsWith("..") || has(p))) return;
      // Two words with a "/" and no more can be anything (client/server), unless the folder they are in is still here.
      const was = places.find((p) => gone(p) && (/\.\w+$|\/$/.test(t) || has(posix.dirname(p))));
      if (was && !elsewhere(posix.normalize(t).replace(/\/$/, ""))) add("removed", t.replace(/^\.\//, ""), line, was);
    };

    for (const { href, line } of pageLinks) {
      if (/^([a-z][a-z\d+.-]*:|\/|\{|<|\$)/i.test(href)) continue; // another site, the root of a site, a template
      const anchor = /#(.*)$/s.exec(href)?.[1];
      const path = href.replace(/[?#].*$/s, "").replace(/(\.\w+):\d+$/, "$1");
      if (/^www\.|^[^/]*@|%s/.test(path)) continue;
      const to = path ? posix.join(here, decoded(path)).replace(/\/$/, "") : file;
      if (to.startsWith("..")) continue; // ../../issues leads to a page of GitHub
      const found = [to, `${to}.md`, `${to}.mdx`, posix.join(to, "index.md"), posix.join(to, "README.md"), to.replace(/\.html$/, ".md")].find((p) => files.has(p));
      const strict = root || !site;
      if (!found && !has(to)) {
        if (!/[./]/.test(path) && !/^[A-Z]+$/.test(path) && !gone(to)) continue; // one word: [x](y) is often no link at all
        if (!PLACEHOLDER.test(path) && !MADE.test(to) && (strict || ((gone(to) || gone(`${to}.md`)) && !hasVariant(to)))) add("link", href, line, to);
      } else if (anchor && strict && found && /\.mdx?$/i.test(found) && !links.has(found) && !/^(L\d|:~:|(user-content-)?fn)/.test(anchor)) {
        const page = await read(found);
        if (page === undefined) continue;
        if (!anchors.has(found)) anchors.set(found, hasAnchor(page));
        if (!anchors.get(found)!(decoded(anchor).replace(/^user-content-/, ""))) add("anchor", href, line);
      }
    }

    let ours = true; // until the text goes on about another project, up to the next heading
    for (const b of blocks) {
      if (b.isHeading) ours = true;
      const excused = says(b.heading) || says(b.intro) || WHOLE.test(words(b.above));
      if (b.fence !== undefined) {
        const lines = b.text.split("\n");
        const shell = /^(sh|bash|shell|zsh|console|terminal|)$/i.test(b.fence);
        lines.forEach((l, i) => {
          if (l.length > 2000) return;
          const about = l.replace(/\S*[/.]\S*/g, " "); // the words, not a path like lib/old.ts
          if (excused || says(about)) return;
          if (shell && ours && !/^\s*#/.test(l)) ours = command(l, b.line + i, !!b.fence || /^\s*\$\s/.test(l));
          if (/^(diff|patch)$/i.test(b.fence!) || MOVES.test(l)) return;
          for (const word of l.split(/[\s"'`,;(){}=]+/)) place(word, b.line + i);
        });
        if (root && /^(text|txt|plain|plaintext|tree|ascii|sh|bash|shell|console|md|markdown|)$/i.test(b.fence))
          for (const m of layout(lines, names, (p) => has(posix.join(o.prefix, p)))) if (!excused) add("layout", m.path, b.line + m.at, posix.join(o.prefix, m.path));
        continue;
      }
      // @docs/x.md in CLAUDE.md is a link: Claude Code reads that file along.
      if (/^CLAUDE\.md$/i.test(inProject(file)))
        for (const m of b.prose.matchAll(/(?<=^|\s)@((?:\.{0,2}\/)?\w[\w./-]{0,200}\.md)\b/g)) {
          const to = posix.join(here, m[1]);
          if (!to.startsWith("..") && !has(to) && !PLACEHOLDER.test(m[1]) && !MADE.test(to)) add("link", m[0], b.line + b.prose.slice(0, m.index).split("\n").length - 1, to);
        }
      if (excused || WHOLE.test(words(b.prose))) continue;
      for (const c of b.code) {
        // `a` → `b`, and ~~`a`~~
        const said = says(sentence(b.prose, c.at));
        if (ours) ours = command(c.text, c.line, true, said);
        if (said || /^\s*(→|->|=>)/.test(b.prose.slice(c.at, c.at + 400)) || b.prose.slice(c.at - 2, c.at) === "~~") continue;
        if (!MOVES.test(c.text)) for (const word of c.text.split(/\s+/)) place(word, c.line);
      }
    }
  }
  // A path in a folder list that was deleted is one finding, not two.
  const list = [...out.values()];
  const listed = new Set(list.filter((f) => f.rule === "layout").map((f) => `${f.file}\0${f.path}`));
  return list.sort((a, b) => (a.file === b.file ? a.line - b.line : 0)).filter((f) => f.rule !== "removed" || !listed.has(`${f.file}\0${f.path}`));
}

const FIX: Record<DocsRule, string> = {
  link: "Point the link to where the page is now, or take it out.",
  anchor: "Point the link to the heading as it is now, or leave the part after # out.",
  layout: "Take it out of the list or use its new name. If it is planned, say so on that line.",
  removed: "Look what replaced it in the code and correct the text around it too, or take it out.",
  command: "Use the script that does this now (see package.json), or take it out.",
};
const TITLE: Record<DocsRule, (file: string, target: string) => string> = {
  link: (f, t) => `${f} links to ${t}, which does not exist`,
  anchor: (f, t) => `${f} links to ${t}, but that heading does not exist`,
  layout: (f, t) => `${f} lists ${t}, which does not exist`,
  removed: (f, t) => `${f} names ${t}, which was deleted`,
  command: (f, t) => `${f} says to run ${t}, which is no script of this project`,
};
// The line is not in the key: an ignore survives an edit higher up in the file. A cut target gets a mark of its own.
export const docsIssue = (f: DocsFinding, prefix = ""): Issue => {
  const file = f.file.slice(prefix.length);
  const target = f.target.length > 120 ? `${clean(f.target, 110)}~${createHash("sha256").update(f.target).digest("hex").slice(0, 8)}` : clean(f.target, 120);
  return { key: `docs:${f.rule}:${clean(file, 300)}:${target}`, source: "docs", severity: "warning", title: TITLE[f.rule](clean(file, 120), clean(f.target, 120)), place: { file, line: f.line }, area: "memory", fix: FIX[f.rule] };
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
const bare = (name: string) => name.toLowerCase().replace(/^@[^/]*\//, "").replace(/[^a-z\d.]/g, "");

// ---------------------------------------------------------------------------
// A folder list in a code block, flat or as a tree. Only when most of it is there it is about this project.

function layout(lines: string[], names: Set<string>, has: (path: string) => boolean): { path: string; at: number }[] {
  const tree = lines.some((l) => /[├└]|\|--|\+--/.test(l));
  const rows: { path: string; at: number; excused: boolean }[] = [];
  const stack: { depth: number; path: string; excused?: boolean }[] = [];
  let other = 0;
  if (lines.length > 1000) return [];
  for (const [at, text] of lines.entries()) {
    if (!text.trim() || /^[\s│|]*$/.test(text)) continue;
    const m = text.length > 500 ? null : /^([\s│|├└─+`\\-]*)([\w.@()[\]][\w.@()[\]/+-]*)(\s{2,}\S.*|\s+(?:#|\/\/|←|<-|→|—|–|-)\s*.*|\s*)$/.exec(text);
    if (!m) {
      if (tree && !rows.length && !stack.length) return []; // <feature>/
      if (!/^[\s│|├└─+`\\-]*(\.\.\.|…)/.test(text)) other++;
      continue;
    }
    const [, lead, name] = m;
    if (/^\.{3}/.test(name)) continue;
    while (stack.length && stack.at(-1)!.depth >= lead.length) stack.pop();
    if (stack.length > 30) return [];
    const own = name.replace(/\/+$/, "") || ".";
    // The first line of a tree is often the project itself. Any other name that is not here makes it a tree of something else.
    const top = tree && !lead && !stack.length && !rows.length && (own === "." || !has(own));
    if (top && !names.has(bare(own))) return [];
    const path = top ? "" : posix.join(stack.at(-1)?.path ?? "", own);
    // A folder that is planned has planned files.
    const excused = !!stack.at(-1)?.excused || (!top && (says(m[3]) || LISTED.test(m[3])));
    stack.push({ depth: lead.length, path, excused });
    if (!top) rows.push({ path, at, excused });
  }
  const folders = rows.filter((r) => r.path.includes("/") || /\/$/.test(lines[r.at].trim().split(/\s/).find((w) => w.includes(posix.basename(r.path))) ?? "") || tree);
  const missing = rows.filter((r) => !has(r.path) && !MADE.test(r.path) && !/^\(|(^|\/)next-env\.d\.ts$/.test(r.path));
  const wrong = missing.filter((r) => !r.excused); // a line that says it is planned counts for neither side
  const there = rows.length - missing.length;
  if (rows.length < 3 || rows.length < (rows.length + other) * 0.7 || folders.length < rows.length / 2 || there < 2 * wrong.length) return [];
  return wrong.filter((r) => !PLACEHOLDER.test(r.path));
}

// ---------------------------------------------------------------------------
// Commands

type Tools = { name?: string; scripts: Set<string>; packages: string[]; bins: Set<string> };
export async function readTools(o: Pick<DocsInput, "files" | "links" | "prefix" | "read" | "bins">): Promise<Tools | undefined> {
  const found = o.files.filter((f) => posix.basename(f) === "package.json" && !o.links?.includes(f));
  if (!found.includes(`${o.prefix}package.json`) && !found.includes("package.json")) return undefined; // only examples have one
  if (o.files.some((f) => /(^|\/)package\.(ya?ml|json5)$/.test(f))) return undefined;
  const tools: Tools = { scripts: new Set(), packages: [], bins: new Set(o.bins) };
  for (const [i, text] of (await Promise.all(found.map((f) => o.read(f).catch(() => "")))).entries()) {
    try {
      const p = JSON.parse(text);
      for (const s of Object.keys(p.scripts ?? {})) tools.scripts.add(s);
      for (const b of typeof p.bin === "string" ? [String(p.name ?? "").replace(/^@[^/]*\//, "")] : Object.keys(p.bin ?? {})) tools.bins.add(b);
      tools.packages.push(...Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies, ...p.peerDependencies }));
      if (found[i] === `${o.prefix}package.json` && typeof p.name === "string") tools.name = p.name;
    } catch {
      return undefined; // one that cannot be read may hold the script
    }
  }
  return tools;
}

// Commands of the package managers themselves. test and start are not here: they run a script.
const OWN = new Set(
  "access add approve-builds audit autoclean bin bugs build-native c cache cat-file catalog change check-files ci clean completion config constraints create dedupe deploy deprecate diff dist-tag dlx docs doctor edit env exec explain explore feedback fetch find find-dupes fmt fund generate-lock-entry get global help hook i ignored-builds import info init install install-completion install-test it la lane licenses link list ll ln login logout ls node npm nuke org outdated owner pack pack-app patch patch-commit patch-remove peers ping pkg plugin pm policies prefix profile prune publish purge query rb rebuild recursive remove repl repo restart rm root rt run runtime sbom search self-update server set set-script setup shrinkwrap stage star stars stop store t team token tst un undeprecate uninstall unlink unplug unpublish unstar up update upgrade upgrade-interactive version versions view why whoami with workspace workspaces x yarn".split(" "),
);
const USUAL = new Set(["dev", "build", "start", "test", "lint", "format", "typecheck", "type-check", "check", "preview", "e2e"]);
// Words after a package manager's name that make no command: `pnpm workspace`, `yarn berry`.
const NOUN = /^(monorepos?|workspaces?|lockfiles?|berry|classic|projects?|repo(sitory)?|packages?|users?|modules?|scripts?|commands?|cli|registry|versions?|error|warn|success|only|and|or|is|not)$/;
const TOOL: Record<string, string> = { ncu: "npm-check-updates", tsgo: "@typescript/native-preview", tsc: "typescript" };

// The command when its script is nowhere in the project; nothing when that is not sure.
// sure: written as a command. In a block without a language it can be the output of one.
function missingScript(code: string, tools: Tools, sure: boolean): { name: string; said: string } | undefined {
  const m = /^\s*(?:[$>]\s+)?(pnpm|npm|yarn|bun)\s+(run\s+)?([\w:-]+(?:\.[\w:-]+)*)(?=$|[\s|)])/.exec(code);
  if (!m) return undefined;
  const [, pm, run, name] = m;
  if (/^(-|v?\d)/.test(name) || NOUN.test(name) || PLACEHOLDER.test(name) || tools.scripts.has(name)) return undefined;
  if (!sure && !USUAL.has(name) && !/[:-]/.test(name)) return undefined;
  if (!run && (pm === "npm" ? !["test", "start"].includes(name) : OWN.has(name) || (pm === "yarn" && name === "check") || (pm === "bun" && ["test", "build"].includes(name)))) return undefined;
  if (pm === "bun" && /\.\w+$/.test(name)) return undefined; // bun run file.ts
  // Without run it can be a tool of an installed package: pnpm tsc, pnpm playwright, pnpm svelte-kit.
  if (!run && !USUAL.has(name) && !name.includes(":")) {
    const parts = [name, ...name.split("-")].filter((p) => p.length > 2);
    if (name === "tsc" || tools.bins.has(name) || tools.packages.some((p) => p === TOOL[name] || p.split(/[@/]/).includes(name) || parts.some((x) => p.includes(x)))) return undefined;
  }
  if (name === "start" && pm === "npm" && !run) return undefined; // npm start also runs server.js
  return { name, said: `${pm} ${run ? "run " : ""}${name}` };
}
