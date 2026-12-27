import { fromMarkdown, toMarkdown } from "@nightdog/adapters/lexical";
import { LEVELS } from "./richText.ts";

// The text of a Markdown or MDX file for the rich text editor, and back (plan 0080, part 2). A paragraph the editor would write
// with another meaning (code, a table, an image, a nested list, a footnote) is a fixed block there: a `<!-- code 1 -->` line that
// goes back as it was written, as MDX already does.
// shortcut: a paragraph with a code block right under it, without a blank line, is one fixed block; split it when that is common.

const FIXED = /^<!-- (?:code|table|image|line|list|quote|text) (\d+) -->$/;
const FENCED = /^[ \t]*(?:`{3}|~{3})/m;
const RULE = /^(?:(?:[-*_][ \t]*){3,}|=+[ \t]*)$/;
const TABLE = /^(?=.*-)(?=.*\|)[\s|:-]+$/;

// Paragraphs and the blank lines between them, as groups of lines: joined with "\n" they are the text again.
function groupsOf(text: string): { text: string; blank: boolean }[] {
  const groups: { lines: string[]; blank: boolean }[] = [];
  let fence: string | undefined;
  for (const line of text.split("\n")) {
    const blank = !fence && !line.trim();
    const last = groups.at(-1);
    if (last && last.blank === blank) last.lines.push(line);
    else groups.push({ lines: [line], blank });
    const mark = /^[ \t]*(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1];
    if (!fence) fence = mark;
    else if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = undefined;
  }
  return groups.map((g) => ({ text: g.lines.join("\n"), blank: g.blank }));
}

const outsideCode = (s: string, fn: (part: string) => string) =>
  s
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join("");

// `*x*` and `__x__` in the one way the editor writes them.
const usual = (s: string) =>
  outsideCode(s, (part) => part.replace(/(^|[^*\\\w])\*([^\s*_](?:[^*_\n]*[^\s*_\\])?)\*(?![*\w])/g, "$1_$2_").replace(/(^|[^_\\\w])__([^\s_](?:[^_\n]*[^\s_\\])?)__(?![_\w])/g, "$1**$2**"));

// The same but for what does not change the meaning: the bullet, the numbers, blank lines and backslashes.
const loose = (s: string) =>
  s
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => l.replace(/^[-*+] /, "- ").replace(/^\d+[.)] /, "1. ").replace(/\\([!-/:-@[-`{-~])/g, "$1"))
    .join("\n");
// A backslash the editor adds means it reads the character as text, where Markdown gives it a meaning (`[^1]`, `> - x`).
const escapes = (s: string) => {
  let found = "";
  outsideCode(s, (part) => ((found += (part.match(/\\[!-/:-@[-`{-~]/g) ?? []).filter((e) => !"_{<".includes(e[1])).join("")), part));
  return found;
};

function editable(s: string): boolean {
  const lines = s.split("\n");
  const item = (l: string) => /^(?:[-*+] |\d+[.)] |>)/.test(l);
  if (FENCED.test(s)) return false;
  if (lines.some((l, i) => /^[ \t]/.test(l) || RULE.test(l) || TABLE.test(l) || (i > 0 && item(lines[i - 1]) && !item(l) && !/^#{1,6} /.test(l)))) return false;
  let plain = true;
  outsideCode(s, (part) => ((plain &&= !/!\[|(?:^|[^\\])<[A-Za-z/!$_]/.test(part)), part));
  if (!plain) return false;
  try {
    const { markdown, kept } = toMarkdown(fromMarkdown(s, undefined, LEVELS));
    return !kept.length && loose(markdown) === loose(s) && escapes(markdown) === escapes(s);
  } catch {
    return false;
  }
}

const kindOf = (s: string) =>
  FENCED.test(s) ? "code" : s.split("\n").some((l) => TABLE.test(l)) ? "table" : /!\[/.test(s) ? "image" : RULE.test(s) ? "line" : /^\s*(?:[-*+] |\d+[.)] )/.test(s) ? "list" : s.startsWith(">") ? "quote" : "text";

export interface FileText {
  view: string; // for the editor
  back: (view: string) => string; // the file's text; view itself gives it back unchanged
  peek: (line: string) => string | undefined; // the start of a fixed block, to recognise it by
}

// kept: the MDX of `<!-- mdx n -->` lines.
export function fileText(body: string, mdx: boolean, kept: string[] = []): FileText {
  const fixed: string[] = [];
  const known = new Map<string, string[]>(); // a paragraph in the editor: as the file has it
  const view = groupsOf(body)
    .map((g) => {
      if (g.blank || /^<!-- mdx \d+ -->$/.test(g.text)) return g.text;
      const same = usual(g.text);
      if (!editable(same)) return `<!-- ${kindOf(g.text)} ${fixed.push(g.text)} -->`;
      known.set(same, [...(known.get(same) ?? []), g.text]);
      return same;
    })
    .join("\n");
  const back = (text: string) => {
    const left = new Map([...known].map(([k, v]) => [k, [...v]]));
    return groupsOf(text)
      .map((g) => {
        if (g.blank) return g.text;
        const was = left.get(g.text)?.shift();
        if (was !== undefined) return was;
        if (/^<!-- \S+ \d+ -->$/m.test(g.text)) return g.text.replace(/^<!--.*-->$/gm, (l) => ((n) => (n ? fixed[Number(n) - 1] : l))(FIXED.exec(l)?.[1]));
        // Typed: a < or { is the character, never the start of a tag or an expression.
        return outsideCode(g.text, (part) => part.replace(/\\[\s\S]|<(?=[A-Za-z/!$_])|\{/g, (m) => (m[0] === "\\" || (m === "{" && !mdx) ? m : `\\${m}`)));
      })
      .join("\n");
  };
  const peek = (line: string) => {
    const [, n] = /^<!-- mdx (\d+) -->$/.exec(line) ?? [];
    const source = n ? kept[Number(n) - 1] : fixed[Number(FIXED.exec(line)?.[1]) - 1];
    return source?.split("\n").find((l, i) => l.trim() && !(i === 0 && FENCED.test(l)))?.trim().slice(0, 80);
  };
  return { view, back, peek };
}
