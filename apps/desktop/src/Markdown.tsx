import type { ReactNode } from "react";

const mono = "font-(family-name:--font-mono)";
// New files get [TO FILL IN]; older ones still hold the Dutch [NOG INVULLEN].
export const UNFILLED = new Set(["[TO FILL IN]", "[NOG INVULLEN]"]);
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

// `code`, [links](x), images by their text, **bold**, *italic* and the [TO FILL IN] placeholder inside a line. HTML tags are left out:
// nothing of a document is ever put on the page as HTML.
const PARTS = /(`+)(?!`)(.+?)(?<!`)\1(?!`)|\[TO FILL IN\]|\[NOG INVULLEN\]|!\[([^\]]*)\]\([^)]*\)|\[((?:[^[\]]|\[[^\]]*\])+)\]\(\s*<?([^\s)>]+)>?[^)]*\)|<(https?:\/\/[^>\s]+)>|\*\*(.+?)\*\*|(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])|(?<!\w)_([^\s_](?:[^_]*[^\s_])?)_(?!\w)|<img\b[^>]*?\balt="([^"]*)"[^>]*>|<\/?[a-z][^>]*>|<!--.*?-->/gi;

function inline(text: string, linkOf?: LinkOf): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(PARTS)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const key = out.length;
    const [all, , code, image, label, href, address, bold, star, under, alt] = m;
    if (code !== undefined)
      out.push(
        <code key={key} className={`rounded-[4px] bg-surface px-1 text-[0.9em] ${mono}`}>
          {code.trim()}
        </code>,
      );
    else if (UNFILLED.has(all))
      out.push(
        <span key={key} className="text-warning-fg">
          {all}
        </span>,
      );
    else if (label !== undefined || address !== undefined) {
      const go = linkOf?.(href ?? address);
      const inside = label !== undefined ? inline(label) : [address];
      if (go)
        out.push(
          <a key={key} href={href ?? address} title={href ?? address} onClick={(e) => (e.preventDefault(), go())} onAuxClick={(e) => e.preventDefault()} className="rounded-[4px] text-fg underline decoration-fg-3 underline-offset-2 outline-none hover:decoration-fg focus-visible:ring-2 focus-visible:ring-accent-4">
            {inside}
          </a>,
        );
      else out.push(<span key={key}>{inside}</span>);
    } else if (bold !== undefined)
      out.push(
        <strong key={key} className="font-semibold">
          {inline(bold, linkOf)}
        </strong>,
      );
    else if (star !== undefined || under !== undefined) out.push(<em key={key}>{inline(star ?? under, linkOf)}</em>);
    else if (image || alt)
      out.push(
        <span key={key} className="text-fg-2">
          {image || alt}
        </span>,
      );
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const cells = (l: string) =>
  l
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
const HEAD = ["m-0 mb-4 text-2xl font-semibold tracking-tight", "m-0 mt-6 mb-2 text-(length:--text-md) font-semibold", "m-0 mt-4 mb-1.5 text-(length:--text-ui) font-semibold"];

// Enough Markdown for decisions, plans and documentation: headings, lists, checkboxes, tables, quotes, code blocks, paragraphs.
// Frontmatter and comments are left out.
export function Markdown({ text, linkOf }: { text: string; linkOf?: LinkOf }) {
  const out: ReactNode[] = [];
  let para: string[] = [];
  let code: { mark: string; lines: string[] } | undefined;
  let comment = false;
  const push = (node: (key: number) => ReactNode) => out.push(node(out.length));
  const flush = () => {
    const inside = inline(para.join(" "), linkOf);
    para = [];
    if (inside.some((n) => typeof n !== "string" || n.trim())) push((key) => <p key={key} className="m-0 mb-2.5 leading-relaxed text-fg">{inside}</p>);
  };
  const block = (lines: string[]) => push((key) => <pre key={key} className={`m-0 mb-3 overflow-x-auto rounded-(--radius-sm) bg-surface p-3 text-(length:--text-sm) ${mono}`}>{lines.join("\n")}</pre>);
  const lines = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const l = line.trim();
    const fence = /^(`{3,}|~{3,})/.exec(l)?.[1];
    if (code) {
      if (fence?.startsWith(code.mark) && l === fence) (block(code.lines), (code = undefined));
      else code.lines.push(line);
      continue;
    }
    if (comment || (l.startsWith("<!--") && !l.includes("-->"))) {
      comment = !l.includes("-->");
      continue;
    }
    if (fence) {
      flush();
      code = { mark: fence, lines: [] };
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)(?:\s+#+)?$/.exec(l);
    const check = /^[-*+] \[( |x)\]\s+(.*)$/i.exec(l);
    const numbered = /^(\d+)[.)]\s+(.*)$/.exec(l);
    const bullet = /^[-*+]\s+(.*)$/.exec(l);
    const quote = /^>\s?(.*)$/.exec(l);
    const indent = { marginLeft: Math.min(4, Math.floor((line.length - line.trimStart().length) / 2)) * 16 || undefined }; // a list in a list
    if (!l) flush();
    else if (h) {
      flush();
      const level = Math.min(3, h[1].length);
      const Tag = `h${level}` as "h1" | "h2" | "h3";
      push((key) => <Tag key={key} className={HEAD[level - 1]}>{inline(h[2], linkOf)}</Tag>);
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
      push((key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span role="img" aria-label={check[1] === " " ? "Open" : "Done"} className={`mt-1 grid size-3.5 shrink-0 place-items-center rounded-[4px] ${check[1] === " " ? "border-[1.5px] border-line" : "bg-fg"}`}>
            {check[1] !== " " && (
              <svg aria-hidden="true" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="var(--bg)" strokeWidth="2.4">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
            )}
          </span>
          <span className={`min-w-0 ${check[1] === " " ? "" : "text-fg-2 line-through decoration-line"}`}>{inline(check[2], linkOf)}</span>
        </div>
      ));
    } else if (numbered) {
      flush();
      push((key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span className="w-4 shrink-0 text-right text-fg-2 tabular-nums">{numbered[1]}.</span>
          <span className="min-w-0">{inline(numbered[2], linkOf)}</span>
        </div>
      ));
    } else if (bullet) {
      flush();
      push((key) => (
        <div key={key} style={indent} className="flex items-start gap-2.5 py-0.5">
          <span aria-hidden="true" className="mt-2 size-[5px] shrink-0 rounded-full bg-fg-3" />
          <span className="min-w-0">{inline(bullet[1], linkOf)}</span>
        </div>
      ));
    } else if (quote) {
      flush();
      push((key) => <div key={key} className="border-l-2 border-line py-0.5 pl-3 leading-relaxed text-fg-2">{inline(quote[1], linkOf)}</div>);
    } else para.push(l);
  }
  flush();
  if (code) block(code.lines);
  return <>{out}</>;
}
