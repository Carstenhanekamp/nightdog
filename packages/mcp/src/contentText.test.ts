import { expect, it } from "vitest";
import { buildFile, editFile, fieldsOf, parseFile } from "./contentText.ts";

const POST = `---
# About this post
title: "Autumn: what's new"
description: 'It''s here'   # shown in search
date: 2026-10-01
updated: "2026-10-02"
author: Robin Example
views: 1.50
draft: false
tags: [news, "a, b"]
topics:
  # the first one counts
  - plants
  - 'garden tools' # sic
seo:
  title: Nested
summary: >
  Folded
  text
version: 1e3
empty:
---

import { Callout } from "../ui"
import x from 'x'

export const meta = {
  a: "}",

  b: \`\${"{"} \`,
}

# Hello

A paragraph with \`<code> {x}\` and a \\{brace\\}.

<Callout type="info" on={() => a < b}>
  Don't **stop**

  \`\`\`js
  </Callout> {
  \`\`\`
</Callout>

Inline {meta.a} here,
and more.

\`\`\`jsx
---
import y from "y"

<Callout>{y}
\`\`\`

{/* a comment

over lines */}

- one
- two

Last line.
`;

it("shows simple fields with their type, in order, and the rest as written", () => {
  const p = parseFile(POST, true)!;
  expect(fieldsOf(p)).toEqual([
    { name: "title", type: "text", value: "Autumn: what's new" },
    { name: "description", type: "text", value: "It's here" },
    { name: "date", type: "date", value: "2026-10-01" },
    { name: "updated", type: "date", value: "2026-10-02" },
    { name: "author", type: "text", value: "Robin Example" },
    { name: "views", type: "number", value: 1.5 },
    { name: "draft", type: "boolean", value: false },
    { name: "tags", type: "list", value: ["news", "a, b"] },
    { name: "topics", type: "list", value: ["plants", "garden tools"] },
    { name: "seo", type: "other", value: "title: Nested" },
    { name: "summary", type: "other", value: ">\n  Folded\n  text" },
    { name: "version", type: "other", value: "1e3" },
    { name: "empty", type: "text", value: "" },
  ]);
});

it("keeps MDX as blocks and leaves code alone", () => {
  const p = parseFile(POST, true)!;
  expect(p.view.split("\n\n")).toEqual([
    "<!-- mdx 1 -->",
    "<!-- mdx 2 -->",
    "# Hello",
    "A paragraph with `<code> {x}` and a \\{brace\\}.",
    "<!-- mdx 3 -->",
    "<!-- mdx 4 -->",
    '```jsx\n---\nimport y from "y"',
    "<Callout>{y}\n```",
    "<!-- mdx 5 -->",
    "- one\n- two",
    "Last line.",
  ]);
  expect(p.kept[2]).toMatch(/^<Callout[\s\S]*<\/Callout>$/);
  expect(p.kept[3]).toBe("Inline {meta.a} here,\nand more.");
});

const AWKWARD: [string, string][] = [
  ["a full post", POST],
  ["CRLF", POST.replace(/\n/g, "\r\n")],
  ["mixed line endings", POST.replace(/\n/g, (_, i: number) => (i % 3 ? "\n" : "\r\n"))],
  ["no final newline", POST.trimEnd()],
  ["blank lines around", `---\ntitle: a\n---\n\n\n  \nText  \n\n\n`],
  ["a byte order mark", `\uFEFF---\ntitle: a\n---\nText\n`],
  ["no frontmatter", "# Title\n\n---\n\nText\n"],
  ["only frontmatter", "---\ntitle: a\n---"],
  ["empty", ""],
  ["list at the margin", "---\ntags:\n- a\n- b\n\n# end\nx: [ a , b, ]\n---\nText"],
  ["code that is not closed", "Text\n\n```\n<A>\n\n{"],
];
it.each(AWKWARD)("gives the same file back without edits: %s", (_, text) => {
  for (const mdx of [true, false]) {
    const p = parseFile(text, mdx);
    expect(p).toBeDefined();
    const all = Object.fromEntries(fieldsOf(p!).map((f) => [f.name, f.value]));
    expect(editFile(p!, mdx, all, p!.view.replace(/\r\n/g, "\n"))).toBe(text);
  }
});

it.each([
  ["a tag that is not closed", "<Callout>\n\nText\n"],
  ["a brace that is not closed", "Text {a\n\nmore\n"],
  ["frontmatter that is not closed", "---\ntitle: a\n\nText\n"],
  ["frontmatter that is no list of keys", "---\n{ title: a }\n---\nText\n"],
  ["a key that stands twice", "---\na: 1\na: 2\n---\nText\n"],
  ["TOML", '+++\ntitle = "a"\n+++\nText\n'],
  ["a line like Nightdog's own", "Text\n\n```\n<!-- mdx 1 -->\n```\n"],
])("opens as plain text: %s", (_, text) => expect(parseFile(text, true)).toBeUndefined());

// The lines that are not in the other text.
const changed = (a: string, b: string) => b.split("\n").filter((l) => !a.split("\n").includes(l));

it("changes only the lines of a changed value, in their own style", () => {
  const p = parseFile(POST, true)!;
  const edit = (values: Record<string, unknown>) => changed(POST, editFile(p, true, values));
  expect(edit({ title: 'Say "hi"' })).toEqual(['title: "Say \\"hi\\""']);
  expect(edit({ description: "Don't" })).toEqual(["description: 'Don''t'   # shown in search"]);
  expect(edit({ date: "2026-12-27", updated: "2026-12-28" })).toEqual(["date: 2026-12-27", 'updated: "2026-12-28"']);
  expect(edit({ author: "Sam: writer" })).toEqual(['author: "Sam: writer"']);
  expect(edit({ author: "yes" })).toEqual(['author: "yes"']);
  expect(edit({ author: "a\nseo: x" })).toEqual(['author: "a\\nseo: x"']);
  expect(edit({ author: " x" })).toEqual(['author: " x"']);
  expect(edit({ author: "x # y" })).toEqual(['author: "x # y"']);
  expect(edit({ views: 2, draft: true })).toEqual(["views: 2", "draft: true"]);
  expect(edit({ tags: ["a, b", "new", "007"] })).toEqual(['tags: ["a, b", new, "007"]']);
  expect(edit({ topics: ["garden tools", "seeds: all"] })).toEqual(['  - "seeds: all"']);
  expect(edit({ topics: [] })).toEqual(["topics: []"]);
  expect(edit({ empty: "Now filled" })).toEqual(["empty: Now filled"]);
  expect(edit({})).toEqual([]);
  expect(editFile(parseFile(POST.replace(/\n/g, "\r\n"), true)!, true, { topics: ["new"] })).toContain("topics:\r\n  - new\r\nseo:\r\n");
});

it("refuses a value of another kind, a field that is only shown and one that is not there", () => {
  const p = parseFile(POST, true)!;
  for (const values of [{ draft: "no" }, { views: Number.NaN }, { date: "tomorrow" }, { date: "" }, { tags: [1] }, { title: null }, { seo: "x" }]) expect(() => editFile(p, true, values)).toThrow();
  expect(() => editFile(p, true, { slug: "x" })).toThrow(/no field slug/);
});

it("changes the text and puts the kept blocks back byte for byte", () => {
  const crlf = POST.replace(/\n/g, "\r\n");
  const p = parseFile(crlf, true)!;
  const next = editFile(p, true, {}, p.view.replace(/\r\n/g, "\n").replace("Last line.", "Last line.\n\nOne more."));
  expect(next).toBe(crlf.replace("Last line.\r\n", "Last line.\r\n\r\nOne more.\r\n"));
  expect(() => buildFile(p, {}, "Text <!-- mdx 1 --> here")).toThrow(/line of its own/);
  expect(() => buildFile(p, {}, "<!-- mdx 1 -->\n\n<!-- mdx 1 -->")).toThrow(/twice/);
  expect(() => buildFile(p, {}, "<!-- mdx 9 -->")).toThrow(/not a block of this file/);
  expect(() => editFile(p, true, {}, "Text with <b> in it")).toThrow(/not closed/);
  expect(editFile(parseFile("---\ntitle: a\n---", true)!, true, {}, "First\n")).toBe("---\ntitle: a\n---\n\nFirst\n");
});

it("does not hang on a file full of loose backticks", () => {
  const text = Array.from({ length: 1400 }, (_, i) => "`".repeat(i + 1)).join(" ");
  const start = Date.now();
  expect(parseFile(text, true)?.view).toBe(text);
  expect(Date.now() - start).toBeLessThan(5000);
});

it("keeps HTML in Markdown, and takes a brace there as text", () => {
  const p = parseFile("Text {a} and <https://example.com>\n\n<details>\nA\n\n**B**\n\n</details>\n\n<!-- more -->\n", false)!;
  expect(p.view).toBe("Text {a} and <https://example.com>\n\n<!-- mdx 1 -->\n\n**B**\n\n<!-- mdx 2 -->\n\n<!-- mdx 3 -->");
});
