// Markdown as GitHub reads it, only as far as the documentation check needs it (plan 0074). Everything has a limit: a page made to be
// slow must not stop the app, and the time is linear in its length.

// A paragraph, list item, heading or table row, or a code block (fence: its language).
export interface Block {
  line: number; // of its first line, from 1
  text: string;
  heading: string; // the heading it stands under, or its own
  above: string; // the headings that one stands under
  intro: string; // "These were removed:" or **Removed**, right before the list or code block it is about
  fence?: string;
  prose: string; // the text with code, comments and escaped brackets blanked; every place stays the same
  code: { text: string; line: number; at: number }[]; // at: its place in prose
  isHeading?: boolean;
}

const LONG = 5000; // a longer line is data, not text
const indentOf = (l: string) => {
  let n = 0;
  for (const c of l) {
    if (c === " ") n++;
    else if (c === "\t") n += 4 - (n % 4);
    else break;
  }
  return n;
};
const MARK = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(?=\S)/;
const FENCE = /^(`{3,})\s*([^`]*)$|^(~{3,})\s*(.*)$/;

export function parseDocs(text: string): Block[] {
  const out: Block[] = [];
  const all = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const headings: { level: number; text: string }[] = [];
  let heading = "";
  let above = "";
  // Each counts for what stands deeper: a paragraph for the list after it, an item for the items in it.
  let intros: { level: number; text: string }[] = [];
  const introAt = (level: number) => (intros = intros.filter((x) => x.level < level)).map((x) => x.text).join("\n");
  let block: { line: number; lines: string[]; level: number } | undefined;
  const close = (depth = 0) => {
    if (!block) return;
    const t = block.lines.join("\n");
    const { prose, code } = scan(t);
    if (depth) {
      while (headings.length && headings.at(-1)!.level >= depth) headings.pop();
      above = headings.map((h) => h.text).join("\n");
      headings.push({ level: depth, text: (heading = t.replace(/^[\s>#]*/, "")) });
      intros = [];
    }
    const intro = introAt(block.level);
    if (/:\s*$|^\s*(\*\*|__)[^*_]{1,200}(\*\*|__)\s*$/.test(t.slice(-300))) intros.push({ level: block.level, text: t.slice(-1000) });
    const line = lineFrom(t, block.line);
    out.push({ line: block.line, text: t, heading, above, intro, prose, code: code.map((c) => ({ ...c, line: line(c.at) })), ...(depth && { isHeading: true }) });
    block = undefined;
  };
  // Frontmatter is for tools, not for readers.
  let i = all[0]?.trim() === "---" && /^[\w-]+:|^---\s*$/.test(all[1] ?? "") ? Math.max(0, all.findIndex((l, n) => n > 0 && l.trim() === "---") + 1) : 0;
  let offsets: number[] = []; // where the text of the open list items starts
  let blank = true;
  for (; i < all.length; i++) {
    let line = all[i].length > LONG ? "" : all[i];
    const quote = /^\s{0,3}>/.test(line);
    const rest = quote ? line.replace(/^(\s{0,3}>\s?)+/, "") : line;
    if (!rest.trim()) {
      close();
      blank = true;
      continue;
    }
    const indent = indentOf(rest);
    if (blank || MARK.test(rest)) offsets = offsets.filter((n) => n <= indent);
    let inner = rest;
    for (let m = MARK.exec(inner), at = 0; m; m = MARK.exec(inner)) {
      if (m[1].length - at >= 4 && !offsets.length) break; // code by its indent
      close();
      at = rest.length - inner.length + m[0].length;
      offsets.push(at);
      inner = inner.slice(m[0].length);
    }
    const base = offsets.filter((n) => n <= indent).at(-1) ?? 0;
    const content = inner === rest ? rest.trimStart() : inner;
    if (inner === rest && indent - base >= 4) {
      // Code by its indent; under a paragraph it only goes on with that.
      if (blank) continue;
    } else {
      const f = FENCE.exec(content);
      if (f) {
        close();
        const mark = f[1] ?? f[3];
        const from = i + 1;
        const lines: string[] = [];
        const list = inner === rest ? base : (offsets.at(-1) ?? 0);
        for (i++; i < all.length; i++) {
          const l = all[i].length > LONG ? "" : all[i];
          if (quote && !/^\s{0,3}>/.test(l)) break; // the end of the quote or the list item ends its code
          const own = quote ? l.replace(/^(\s{0,3}>\s?)+/, "") : l;
          if (list && own.trim() && indentOf(own) < list) break;
          const t = own.trim();
          if (t.startsWith(mark) && t === mark[0].repeat(t.length)) break;
          lines.push(own);
        }
        const ended = i < all.length && all[i].replace(/^[\s>]+/, "").startsWith(mark);
        if (!ended) i--;
        out.push({ line: from + 1, text: lines.join("\n"), heading, above, intro: introAt(list - 0.25), fence: (f[2] ?? f[4] ?? "").trim().split(/[\s{,:]/)[0], prose: "", code: [] });
        blank = true;
        continue;
      }
      // Blocks that a blank line does not end.
      const raw = /^<(!--|pre\b|script\b|style\b)/i.exec(content)?.[1].toLowerCase();
      if (raw) {
        close();
        const end = raw === "!--" ? "-->" : `</${raw}`;
        const start = i;
        if (!content.toLowerCase().includes(end)) while (++i < all.length && !all[i].toLowerCase().includes(end));
        if (i > start || raw !== "!--") {
          if (i >= all.length) break;
          if (raw !== "!--") continue;
          line = all[i].slice(all[i].indexOf("-->") + 3);
          if (!line.trim()) continue;
        }
      }
    }
    blank = false;
    const hash = /^\s{0,3}(#{1,6})(\s|$)/.exec(inner)?.[1].length ?? 0;
    if (hash || /^\s*\|/.test(inner)) close(); // a heading or a table row stands on its own
    (block ??= { line: i + 1, lines: [], level: inner === rest ? base - 0.5 : indent }).lines.push(line);
    if (hash || /^\s*\|/.test(inner)) close(hash);
    else if (/^\s{0,3}(=+|-{2,})\s*$/.test(inner) && block.lines.length > 1) {
      block.lines.pop();
      close(/=/.test(inner) ? 1 : 2);
    }
  }
  close();
  return out;
}
// The line of each place in a text, asked from the first to the last.
const lineFrom = (t: string, line: number) => {
  let next = t.indexOf("\n");
  return (to: number) => {
    for (; next >= 0 && next < to; next = t.indexOf("\n", next + 1)) line++;
    return line;
  };
};

// Left to right, so a comment in code is code and code in a comment is a comment.
function scan(text: string): { prose: string; code: { text: string; at: number }[] } {
  const code: { text: string; at: number }[] = [];
  const unclosed = new Set<number | string>();
  let prose = "";
  let open = 0; // a "]" without its "[" makes no link: \[a](b.md)
  const hide = (to: number) => (prose += text.slice(prose.length, to).replace(/[^\n]/g, " "));
  while (prose.length < text.length) {
    const i = prose.length;
    const c = text[i];
    if (c === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      const end = unclosed.has(n) ? -1 : closing(text, i + n, n);
      if (end < 0) {
        unclosed.add(n);
        prose += text.slice(i, i + n);
      } else {
        code.push({ text: text.slice(i + n, end).replace(/\s+/g, " ").trim(), at: i });
        hide(end + n);
      }
    } else if (c === "\\" && /[[\]`<]/.test(text[i + 1] ?? "")) hide(i + 2);
    else if (c === "<") {
      const mark = text.startsWith("<!--", i) ? "-->" : /^<(code|pre|kbd)\b/i.exec(text.slice(i, i + 6))?.[1].toLowerCase();
      const close = mark === "-->" ? mark : mark && `</${mark}>`;
      const end = close && !unclosed.has(close) ? text.toLowerCase().indexOf(close, i) : -1;
      if (close && end < 0) unclosed.add(close);
      if (close && end >= 0) hide(end + close.length);
      else prose += c;
    } else if (c === "[") {
      open++;
      prose += c;
    } else if (c === "]") {
      prose += open ? c : " ";
      open = Math.max(0, open - 1);
    } else {
      let to = i + 1;
      while (to < text.length && !"`\\<[]".includes(text[to])) to++;
      prose += text.slice(i, to);
    }
  }
  return { prose, code };
}
function closing(text: string, from: number, n: number): number {
  for (let i = text.indexOf("`", from); i >= 0; i = text.indexOf("`", i)) {
    let len = 1;
    while (text[i + len] === "`") len++;
    if (len === n) return i;
    i += len;
  }
  return -1;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", "#39": "'" };
const plain = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/&(#?\w{2,20});/g, (all, e: string) => ENTITY[e] ?? all);

export function linksIn(b: Block): { href: string; line: number }[] {
  const found: { href: string; at: number }[] = [];
  const all = (re: RegExp, pick: (m: RegExpExecArray) => (string | undefined)[]) => {
    for (const m of b.prose.matchAll(re)) for (const href of pick(m)) if (href) found.push({ href: plain(href), at: m.index });
  };
  all(/\]\(\s{0,9}(?:<([^<>\n]{1,1000})>|((?:[^()\s<]|\([^()\s]{0,300}\)){1,1000}))(?:\s{1,9}(?:"[^"]{0,500}"|'[^']{0,500}'|\([^()]{0,500}\)))?\s{0,9}\)/g, (m) => [m[1] ?? m[2]]);
  all(/^[\s>]{0,9}\[(?!\^)[^\]\n]{1,300}\]:[ \t]{0,9}<?([^\s<>]{1,1000})>?(?:[ \t]+["'(].{0,500})?[ \t]*$/gm, (m) => [m[1]]); // [^1]: is a footnote
  all(/<(?:a|img|source|video|audio)\s([^<>]{1,2000})>/gi, (m) => {
    const at = (name: string) => new RegExp(`(?:^|\\s)${name}\\s?=\\s?(?:"([^"]*)"|'([^']*)')`, "i").exec(m[1]);
    const [src, href, set] = [at("src"), at("href"), at("srcset")];
    return [src?.[1] ?? src?.[2], href?.[1] ?? href?.[2], ...(set?.[1] ?? set?.[2] ?? "").split(",").map((s) => s.trim().split(/\s/)[0])];
  });
  const line = lineFrom(b.prose, b.line);
  return found.sort((x, y) => x.at - y.at).map((f) => ({ href: f.href, line: line(f.at) }));
}

// ---------------------------------------------------------------------------
// The anchors GitHub makes of the headings, and the ones written by hand.

export function anchorsOf(text: string): Set<string> {
  const out = new Set(["", "top", "readme"]);
  const seen = new Map<string, number>();
  const heading = (h: string) => {
    for (const s of new Set([slug(h), slug(h.replace(/:[\w+-]{1,40}:/g, ""))])) {
      const n = seen.get(s) ?? 0;
      seen.set(s, n + 1);
      out.add(n ? `${s}-${n}` : s);
    }
  };
  const words = parseDocs(text).filter((b) => b.fence === undefined);
  for (const b of words) {
    for (const m of b.text.matchAll(/\s(?:id|name)\s?=\s?(?:"([^"]{1,300})"|'([^']{1,300})'|([\w:.-]{1,300}))/gi)) out.add((m[1] ?? m[2] ?? m[3]).toLowerCase().replace(/^user-content-/, ""));
    for (const m of b.text.matchAll(/\{\s{0,9}(?:\/\*\s?)?#([\w:.-]{1,300})/g)) out.add(m[1].toLowerCase());
    const own = b.text.replace(/^(\s|>|[-*+]\s|\d{1,9}[.)]\s)*/, "");
    if (/^#{1,6}\s/.test(own)) heading(own.replace(/^#+/, "").trim().replace(/\s#+$/, ""));
    else if (b.isHeading) heading(own);
  }
  // <h2>, over several lines and also with blank lines in it.
  const html = words.map((b) => b.text).join("\n");
  for (const m of html.matchAll(/<h([1-6])\b[^<>]{0,500}>/gi)) {
    const from = m.index + m[0].length;
    const inside = html.slice(from, from + 1000);
    const end = inside.search(/<\/h[1-6]>/i);
    if (end >= 0) heading(inside.slice(0, end).replace(/\s+/g, " "));
  }
  return out;
}
// Map<string, number> is no tag, so GitHub shows it.
const TAG = /(?<!\\)<\/?[a-z][\w-]{0,50}(?:\s{1,9}[\w:@.-]{1,50}(?:\s?=\s?(?:"[^"]{0,500}"|'[^']{0,500}'|[^\s"'=<>`]{1,500}))?){0,20}\s{0,9}\/?>/gi;
// The words of the heading as they are shown.
function shown(h: string): string {
  let out = "";
  let from = 0;
  const outside = (s: string) =>
    plain(
      s
        .replace(/!\[[^[\]]{0,500}\](?:\([^()]{0,1000}\)|\[[^[\]]{0,300}\])/g, "")
        .replace(/(?<!\\\[[^[\]]{0,200})\](?:\((?:[^()]|\([^()]{0,300}\)){0,1000}\)|\[[^[\]]{0,300}\])/g, "") // the slug has no "[" anyway
        .replace(/<(https?:[^<>\s]{1,1000})>/gi, "$1")
        .replace(/<!--.{0,500}?-->/g, "")
        .replace(TAG, "")
        .replace(/\{\s{0,9}(?:\/\*\s?)?#[^{}]{0,300}\}/g, "")
        .replace(/(?<!\\)\*/g, "")
        .replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp);)#?\w{2,20};/g, "") // &rarr; is a mark, and marks are not in a slug
        .replace(/(?<![\w\\])_{1,3}(?=\S)|(?<=[^\s\\])_{1,3}(?!\w)/g, ""),
    );
  for (let i = h.indexOf("`"); i >= 0; i = h.indexOf("`", i)) {
    let n = 1;
    while (h[i + n] === "`") n++;
    const end = closing(h, i + n, n);
    if (end < 0) {
      i += n;
      continue;
    }
    out += outside(h.slice(from, i)) + h.slice(i + n, end);
    i = from = end + n;
  }
  return out + outside(h.slice(from));
}
const slug = (h: string) =>
  shown(h.slice(0, 1000))
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc}\s-]/gu, "")
    .replace(/\s/g, "-");

// Compared without its marks too: a heading that differs only there is one GitHub reads in a way we do not know.
const loose = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");
export function hasAnchor(text: string): (anchor: string) => boolean {
  const all = anchorsOf(text);
  const alike = new Set([...all].map(loose));
  return (anchor) => all.has(anchor.toLowerCase()) || alike.has(loose(anchor.toLowerCase())); // one of only marks is alike to ""
}
