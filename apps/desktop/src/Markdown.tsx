import type { ReactNode } from "react";

const mono = "font-(family-name:--font-mono)";
// New files get [TO FILL IN]; older ones still hold the Dutch [NOG INVULLEN].
const UNFILLED = new Set(["[TO FILL IN]", "[NOG INVULLEN]"]);
// What a link does here; nothing for one that leads nowhere in the app, which stays plain text.
export type LinkOf = (href: string) => (() => void) | undefined;

// The page in the list a link leads to, seen from the page it stands in. A link may leave the extension out.
export function linkedItem(href: string, from: string, ids: string[]): string | undefined {
  if (/^([a-z][a-z\d+.-]*:|\/|#)/i.test(href)) return undefined;
  try {
    const path = decodeURIComponent(new URL(href, `https://x/${from.split("/").map(encodeURIComponent).join("/")}`).pathname.slice(1)).replace(/\/$/, "");
    return [path, `${path}.md`, `${path}.mdx`, `${path}/index.md`, `${path}/README.md`].find((p) => ids.includes(p));
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Inside a line. Read by hand, with a limit on how far each mark looks for its end: this runs on every key press, and one regular
// expression for all of it froze on a page made for that. Nothing of a document is ever put on the page as HTML.

const FAR = 2000; // characters a mark looks ahead
const LABEL = 500;
// Tags that lay out a README. Any other <name> is text: a placeholder, a generic type, a component.
const TAG = /<\/?(a|abbr|b|big|blockquote|br|center|code|dd|del|details|div|dl|dt|em|font|h[1-6]|hr|i|iframe|img|ins|kbd|li|ol|p|picture|pre|q|s|samp|script|small|source|span|strike|strong|style|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|video)(?:\s[^<>]{0,2000}|\/)?>/iy;
const ADDRESS = /<(https?:\/\/[^\s<>]{1,2000})>/iy;
const TARGET = /\(\s{0,9}(?:<([^<>\n]{1,2000})>|((?:[^\s()<>]|\([^\s()<>]{0,500}\)){1,2000}))(?:\s{1,9}(?:"[^"]{0,500}"|'[^']{0,500}'))?\s{0,9}\)/y;
const at = (re: RegExp, text: string, i: number) => ((re.lastIndex = i), re.exec(text));

// The ] that closes the [ at i, or -1.
function labelEnd(text: string, i: number): number {
  for (let depth = 0, end = Math.min(text.length, i + LABEL); i < end; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) return i;
  }
  return -1;
}
// Where the emphasis that starts at i ends, or -1. A mark inside a path or a glob (src/*/a.ts, snake_case) is no emphasis.
function markEnd(text: string, i: number, mark: string): number {
  if (/[\w/*_\\]/.test(text[i - 1] ?? " ") || /[\s/*_]/.test(text[i + mark.length] ?? " ")) return -1;
  for (let j = text.indexOf(mark, i + mark.length + 1); j > 0 && j < i + FAR; j = text.indexOf(mark, j + 1))
    if (!/[\s\\]/.test(text[j - 1]) && text[j - 1] !== mark[0] && !(mark.length > 1 ? /[*]/ : /[\w*]/).test(text[j + mark.length] ?? " ")) return j;
  return -1;
}

function inline(text: string, linkOf?: LinkOf, depth = 0): ReactNode[] {
  if (depth > 5) return [text];
  const out: ReactNode[] = [];
  const unclosed = new Set<number>(); // lengths of ` that have no end in the rest of the line
  let plain = "";
  const add = (node: (key: number) => ReactNode) => {
    if (plain) out.push(plain);
    plain = "";
    out.push(node(out.length));
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? "")) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      const run = "`".repeat(n);
      let end = unclosed.has(n) ? -1 : text.indexOf(run, i + n);
      while (end >= 0 && text[end + n] === "`") {
        while (text[end] === "`") end++; // a longer run is no end
        end = text.indexOf(run, end);
      }
      if (end < 0) {
        unclosed.add(n);
        plain += run;
        i += n;
        continue;
      }
      const code = text.slice(i + n, end).trim();
      add((key) => (
        <code key={key} className={`rounded-[4px] bg-surface px-1 text-[0.9em] ${mono}`}>
          {code}
        </code>
      ));
      i = end + n;
      continue;
    }
    if (c === "[" || (c === "!" && text[i + 1] === "[")) {
      const open = c === "[" ? i : i + 1;
      const end = labelEnd(text, open);
      const label = text.slice(open + 1, end);
      if (end > 0 && c === "[" && UNFILLED.has(`[${label}]`)) {
        add((key) => (
          <span key={key} className="text-warning-fg">
            [{label}]
          </span>
        ));
        i = end + 1;
        continue;
      }
      const target = end > 0 && text[end + 1] === "(" ? at(TARGET, text, end + 1) : null;
      if (target) {
        i = end + 1 + target[0].length;
        if (c === "!") {
          if (label)
            add((key) => (
              <span key={key} className="text-fg-2">
                {label}
              </span>
            ));
          continue;
        }
        const href = target[1] ?? target[2];
        add((key) => <Link key={key} href={href} go={linkOf?.(href)}>{inline(label, undefined, depth + 1)}</Link>);
        continue;
      }
    }
    if (c === "<") {
      const address = at(ADDRESS, text, i);
      if (address) {
        add((key) => <Link key={key} href={address[1]} go={linkOf?.(address[1])}>{address[1]}</Link>);
        i += address[0].length;
        continue;
      }
      const comment = text.startsWith("<!--", i) ? text.indexOf("-->", i) : -1;
      if (comment > 0) {
        i = comment + 3;
        continue;
      }
      const tag = at(TAG, text, i);
      if (tag) {
        i += tag[0].length;
        const name = tag[1].toLowerCase();
        const alt = name === "img" ? /\salt=(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]) : undefined;
        if (name === "br") add((key) => <br key={key} />);
        else if (alt?.[1] || alt?.[2])
          add((key) => (
            <span key={key} className="text-fg-2">
              {alt[1] ?? alt[2]}
            </span>
          ));
        continue;
      }
    }
    if (c === "*" || c === "_") {
      let n = 1;
      while (text[i + n] === c) n++;
      const mark = text.slice(i, i + n);
      const end = n <= 3 ? markEnd(text, i, mark) : -1;
      if (end > 0) {
        const inside = inline(text.slice(i + n, end), linkOf, depth + 1);
        add((key) =>
          n === 1 ? (
            <em key={key}>{inside}</em>
          ) : (
            <strong key={key} className="font-semibold">
              {n === 3 ? <em>{inside}</em> : inside}
            </strong>
          ),
        );
        i = end + n;
      } else {
        plain += mark;
        i += n;
      }
      continue;
    }
    plain += c;
    i++;
  }
  if (plain) out.push(plain);
  return out;
}

// No address in the page itself, so nothing (a menu, dragging) can make the app's window leave for it.
function Link({ href, go, children }: { href: string; go?: () => void; children: ReactNode }) {
  if (!go) return <span>{children}</span>;
  return (
    <span role="link" tabIndex={0} title={href} onClick={go} onKeyDown={(e) => e.key === "Enter" && go()} className="cursor-pointer rounded-[4px] text-fg underline decoration-fg-3 underline-offset-2 outline-none hover:decoration-fg focus-visible:ring-2 focus-visible:ring-accent-4">
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Lines

function cells(l: string): string[] {
  const out = [""];
  const row = l.replace(/^\|/, "");
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && row[i + 1] === "|") out[out.length - 1] += row[++i];
    else if (row[i] !== "|") out[out.length - 1] += row[i];
    else if (i < row.length - 1) out.push(""); // the last | only closes the row
  }
  return out.map((c) => c.trim());
}
// Frontmatter is for tools; a page that starts with a line across it has none.
const body = (text: string) => text.replace(/^\uFEFF/, "").replace(/^---\r?\n(?=---|[\w-]+:)(?:[\s\S]*?\r?\n)?---[^\S\n]*(?:\n|$)/, "");
const HEAD = ["m-0 mb-4 text-2xl font-semibold tracking-tight", "m-0 mt-6 mb-2 text-(length:--text-md) font-semibold", "m-0 mt-4 mb-1.5 text-(length:--text-ui) font-semibold"];

// Enough Markdown for decisions, plans and documentation: headings, lists, checkboxes, tables, quotes, code blocks, paragraphs.
// Frontmatter and comments are left out.
export function Markdown({ text, linkOf }: { text: string; linkOf?: LinkOf }) {
  const out: ReactNode[] = [];
  let para: string[] = [];
  let code: { mark: string; indent: number; lines: string[]; quoted: boolean } | undefined;
  const inQuote = (l: string) => l.replace(/^\s*(?:>\s?)+/, "");
  let comment = false;
  let quoting = false;
  const push = (node: (key: number) => ReactNode) => out.push(node(out.length));
  let item: ((inside: ReactNode[], key: number) => ReactNode) | undefined; // the list item or quote the lines in para belong to
  const flush = () => {
    const inside = inline(para.join(" "), linkOf);
    para = [];
    if (item) {
      const show = item;
      item = undefined;
      push((key) => show(inside, key));
    } else if (inside.some((n) => typeof n !== "string" || n.trim())) push((key) => <p key={key} className="m-0 mb-2.5 leading-relaxed text-fg">{inside}</p>);
  };
  const block = (lines: string[]) => push((key) => <pre key={key} className={`m-0 mb-3 overflow-x-auto rounded-(--radius-sm) bg-surface p-3 text-(length:--text-sm) ${mono}`}>{lines.join("\n")}</pre>);
  const lines = body(text).split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    // The end of a quote ends its code too.
    if (code?.quoted && !/^\s*>/.test(line)) (block(code.lines), (code = undefined));
    if (code) {
      if (code.quoted) line = inQuote(line);
      const end = line.trim();
      if (end.startsWith(code.mark) && end === end[0].repeat(end.length)) (block(code.lines), (code = undefined));
      else code.lines.push(line.slice(Math.min(code.indent, line.length - line.trimStart().length)));
      continue;
    }
    if (comment) {
      if (!line.includes("-->")) continue;
      line = line.slice(line.indexOf("-->") + 3);
      comment = false;
    }
    const l = line.trim();
    if (l.startsWith("<!--") && !l.includes("-->")) {
      comment = true;
      continue;
    }
    const fence = /^(?:(?:[-*+]|\d+[.)]|>)\s+)*(`{3,}|~{3,})([^`]*)$/.exec(l);
    if (fence) {
      flush();
      const quoted = l.startsWith(">");
      code = { mark: fence[1], indent: (quoted ? inQuote(line) : line).indexOf(fence[1]), lines: [], quoted };
      continue;
    }
    const hashes = /^#{1,6}(?=\s)/.exec(l)?.[0];
    const h = hashes ? [hashes, l.slice(hashes.length).trim().replace(/\s#+$/, "").trim()] : undefined;
    const check = /^[-*+] \[( |x)\]\s+(.*)$/i.exec(l);
    const numbered = /^(\d+)[.)]\s+(.*)$/.exec(l);
    const bullet = /^[-*+]\s+(.*)$/.exec(l);
    const quote = /^>\s?(.*)$/.exec(l);
    const indent = { marginLeft: Math.min(4, Math.floor((line.length - line.trimStart().length) / 2)) * 16 || undefined }; // a list in a list
    if (!l) flush();
    else if (h) {
      flush();
      const level = Math.min(3, h[0].length);
      const Tag = `h${level}` as "h1" | "h2" | "h3";
      push((key) => <Tag key={key} className={HEAD[level - 1]}>{inline(h[1], linkOf)}</Tag>);
    } else if (l.startsWith("|") && /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(lines[n + 1]?.trim() ?? "")) {
      flush();
      const head = cells(l);
      const rows: string[][] = [];
      for (n++; lines[n + 1]?.trim().startsWith("|"); n++) rows.push(cells(lines[n + 1].trim()));
      push((key) => (
        <div key={key} className="mb-3 overflow-x-auto rounded-(--radius-sm) border border-line">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                {head.map((c, i) => (
                  <th key={i} className="bg-surface px-2.5 py-1.5 align-top font-medium">
                    {inline(c, linkOf)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {head.map((_, c) => (
                    <td key={c} className="px-2.5 py-1.5 align-top leading-relaxed">
                      {inline(r[c] ?? "", linkOf)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ));
    } else if (/^([-*_])(\s*\1){2,}$/.test(l)) {
      flush();
      push((key) => <hr key={key} className="my-4 border-0 border-t border-line" />);
    } else if (check) {
      flush();
      para.push(check[2]);
      item = (inside, key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span role="img" aria-label={check[1] === " " ? "Open" : "Done"} className={`mt-1 grid size-3.5 shrink-0 place-items-center rounded-[4px] ${check[1] === " " ? "border-[1.5px] border-line" : "bg-fg"}`}>
            {check[1] !== " " && (
              <svg aria-hidden="true" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="var(--bg)" strokeWidth="2.4">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
            )}
          </span>
          <span className={`min-w-0 ${check[1] === " " ? "" : "text-fg-2 line-through decoration-line"}`}>{inside}</span>
        </div>
      );
    } else if (numbered) {
      flush();
      para.push(numbered[2]);
      item = (inside, key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span className="w-4 shrink-0 text-right text-fg-2 tabular-nums">{numbered[1]}.</span>
          <span className="min-w-0">{inside}</span>
        </div>
      );
    } else if (bullet) {
      flush();
      para.push(bullet[1]);
      item = (inside, key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span aria-hidden="true" className="mt-2 size-[5px] shrink-0 rounded-full bg-fg-3" />
          <span className="min-w-0">{inside}</span>
        </div>
      );
    } else if (quote) {
      if (!quoting || !quote[1] || /^([-*+]|\d+[.)])\s/.test(quote[1])) flush(); // a list in a quote: a line each
      quoting = true;
      if (!quote[1]) continue;
      para.push(quote[1]);
      item = (inside, key) => <div key={key} className="mb-2.5 border-l-2 border-line py-0.5 pl-3 leading-relaxed text-fg-2">{inside}</div>;
      continue;
    } else para.push(l);
    quoting = false;
  }
  flush();
  if (code) block(code.lines);
  return <>{out}</>;
}
