import { $createTextNode, $getRoot, type ElementNode } from "lexical";
import { expect, it } from "vitest";
import { fileText } from "./fileText.ts";
import { createRichText } from "./richText.ts";

// A post as people write them, with everything the editor does not know.
const BODY = `Intro with *one* and __two__ and \`<div>\` in snake_case.
Second line of it.

## Install

* first
* second with [a link](/blog)

1. one
1. two

\`\`\`js
const a = { b: 1 };

// *not* a paragraph
\`\`\`

| a | b |
|---|---|
| 1 | 2 |

![A photo](/photo.png)

- outer
  - inner

A claim.[^1]

[^1]: The source.

- [ ] to do

> - a list in a quote

---

<!-- mdx 1 -->


1. step

   \`\`\`sh
   npm i
   \`\`\`

2. next step

Use [the docs][docs], 2 * 3 or a hard\\
break.

[docs]: https://example.com

Last paragraph.`;

function edit(view: string, change: (blocks: ElementNode[]) => void) {
  const doc = createRichText({ onChange: () => {} });
  (doc.editor as unknown as { _headless: boolean })._headless = true;
  doc.load(view);
  doc.editor.update(() => change($getRoot().getChildren() as ElementNode[]), { discrete: true });
  return doc.markdown();
}

it("gives a file's text back unchanged, on its own and through the editor", () => {
  const { view, back } = fileText(BODY, true, ["<Note />"]);
  expect(back(view)).toBe(BODY);
  expect(back(edit(view, () => {}))).toBe(BODY);
});

it("changes only the paragraph that was edited", () => {
  const { view, back } = fileText(BODY, true, ["<Note />"]);
  const said = edit(view, (blocks) => blocks.at(-1)!.append($createTextNode(" More.")));
  expect(back(said)).toBe(`${BODY} More.`);
  const first = back(edit(view, (blocks) => blocks[0].append($createTextNode(" Yes."))));
  expect(first).toBe(BODY.replace("*one* and __two__", "_one_ and **two**").replace("snake_case", "snake\\_case").replace("Second line of it.", "Second line of it. Yes."));
});

it("shows as text what the editor can hold, and the rest as fixed blocks", () => {
  const { view, peek } = fileText(BODY, true, ["<Note />"]);
  const fixed = [...view.matchAll(/^<!-- (\S+) \d+ -->$/gm)].map((m) => m[1]);
  expect(fixed).toEqual(["code", "table", "image", "list", "text", "text", "list", "quote", "line", "mdx", "code", "text", "text"]);
  expect(view).toContain("* first\n* second with [a link](/blog)");
  expect(peek("<!-- code 1 -->")).toBe("const a = { b: 1 };");
  expect(peek("<!-- mdx 1 -->")).toBe("<Note />");
});

it("writes a typed < or { as the character, never as a tag or an expression", () => {
  const type = (mdx: boolean) => {
    const { view, back } = fileText("Text", mdx);
    return back(edit(view, (blocks) => blocks[0].append($createTextNode(" <b> {x} 1 < 2"))));
  };
  expect(type(true)).toBe("Text \\<b> \\{x} 1 < 2");
  expect(type(false)).toBe("Text \\<b> {x} 1 < 2");
});
