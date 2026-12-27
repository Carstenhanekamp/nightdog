import { $isLinkNode, $toggleLink } from "@lexical/link";
import { $isListNode } from "@lexical/list";
import { fromMarkdown, toMarkdown, type Lexical } from "@nightdog/adapters/lexical";
import { $createParagraphNode, $createTabNode, $createTextNode, $getRoot, $isElementNode, $parseSerializedNode, REDO_COMMAND, UNDO_COMMAND, type ElementNode, type LexicalNode } from "lexical";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cleanUrl, createRichText, moveKept, pasteMarkdown, renumber, typedUrl } from "./richText.ts";

const post = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "fixtures", "payload", "post.json"), "utf8")).content as Lexical;
const POST = toMarkdown(post).markdown;

// Without a DOM: the editor's own rules, as @lexical/headless runs it.
function open(md: string) {
  const said: string[] = [];
  const doc = createRichText({ onChange: (m) => said.push(m) });
  (doc.editor as unknown as { _headless: boolean })._headless = true;
  doc.load(md);
  const edit = (fn: () => void) => doc.editor.update(fn, { discrete: true });
  const block = (i: number) => $getRoot().getChildAtIndex(i) as ElementNode;
  return { ...doc, said, edit, block };
}
const key = (d: ReturnType<typeof open>, i: number) => d.editor.getEditorState().read(() => $getRoot().getChildAtIndex(i)!.getKey());

it("gives Payload's document back as equal JSON when nothing was edited", () => {
  const d = open(POST);
  expect(d.markdown()).toBe(POST);
  expect(d.said).toEqual([]); // so opening a post never marks it as changed
  expect(fromMarkdown(d.markdown(), post)).toEqual(post);
});

// Every node type Payload's editor can store, and one no editor knows: each stays the original node.
const t = (text: string, format = 0) => ({ type: "text", text, format, detail: 0, mode: "normal", style: "", version: 1 });
const p = (...children: object[]) => ({ type: "paragraph", children, direction: "ltr", format: "", indent: 0, version: 1, textFormat: 0, textStyle: "" });
const odd = {
  root: {
    type: "root",
    children: [
      p(),
      { type: "block", version: 2, fields: { id: "b1", blockType: "banner", content: { root: {} } }, format: "" },
      p(t("Eerste")),
      { type: "relationship", relationTo: "posts", value: 7, version: 2, format: "" },
      { type: "upload", relationTo: "media", value: 5, version: 3, fields: null, id: "u1" },
      p(),
      { type: "list", listType: "bullet", start: 1, tag: "ul", children: [{ type: "listitem", value: 1, children: [{ type: "list", listType: "bullet", children: [] }] }] },
      { type: "horizontalrule", version: 1 },
      p({ type: "inlineBlock", fields: { x: 1 } }, t("met blok")),
      { type: "table", children: [{ type: "tablerow", children: [] }] },
      { type: "myOwnThing", custom: { deep: [1, 2] } },
      p(t("Laatste")),
    ],
  },
} as unknown as Lexical;

it("keeps every node it does not know, unedited and after an edit elsewhere", () => {
  const md = toMarkdown(odd).markdown;
  const d = open(md);
  expect(fromMarkdown(d.markdown(), odd)).toEqual(odd);
  d.edit(() => d.block(1).append($createTextNode(" zin")));
  const after = fromMarkdown(d.said.at(-1)!, odd).root.children!;
  expect(after[2]).toMatchObject({ type: "paragraph", children: [{ text: "Eerste zin" }] });
  expect(after.filter((_, i) => i !== 2)).toEqual(odd.root.children!.filter((_, i) => i !== 2));
});

it("gives back text written in another way than the editor would, and changes only the edited block", () => {
  for (const md of [
    "",
    "Een regel",
    "snake\\_case en 2 \\* 3 met **_vet en schuin_** en ~~niet doorgestreept~~\nnieuwe regel\n\n\\- geen lijst",
    "tekst \\<!-- upload 1 --> als tekst",
    "* een\n* twee\n\n+ drie\n\n1) vier",
    "- a\n\n- b\n\n- c\n\n## d",
    "# Kop\n\n###### Diep\n\n> citaat\n> tweede regel",
    "a\n\n\n\nb\n",
    "\n\na\n- lijst direct onder tekst",
    "**a****b** en `code` met **`x**y`**",
    "[a](/b) [tel](tel:+31612345678)",
    "midden <!-- upload 1 --> in een regel",
  ]) {
    const d = open(md);
    expect(d.markdown()).toBe(md);
    expect(d.said).toEqual([]);
    d.edit(() => void $getRoot().append($createParagraphNode().append($createTextNode("Nieuw"))));
    if (md.trim()) expect(d.said.at(-1)).toBe(`${md}\n\nNieuw`);
  }
});

it("moves and removes a fixed block, never twice, and undoes it", async () => {
  const d = open(POST);
  const upload = key(d, 3);
  moveKept(d.editor, upload, -1);
  expect(d.said.at(-1)!.split("\n\n").slice(2, 4)[0]).toBe("<!-- upload 1 -->");
  moveKept(d.editor, upload, 1);
  expect(d.said.at(-1)).toBe(POST);
  moveKept(d.editor, upload, 0);
  expect(d.said.at(-1)).not.toContain("upload");
  d.editor.dispatchCommand(UNDO_COMMAND, undefined);
  await Promise.resolve();
  expect(d.markdown()).toBe(POST);
  d.editor.dispatchCommand(REDO_COMMAND, undefined);
  await Promise.resolve();
  expect(d.markdown()).not.toContain("upload");
  d.editor.dispatchCommand(UNDO_COMMAND, undefined);
  await Promise.resolve();
  // A copy, and a line this post does not have.
  d.edit(() => void $getRoot().append(...["<!-- upload 1 -->", "<!-- upload 9 -->"].map((line) => $parseSerializedNode({ type: "kept", version: 1, line } as never))));
  expect(d.markdown().match(/<!-- upload \d -->/g)).toEqual(["<!-- upload 1 -->"]);
  expect(() => fromMarkdown(d.markdown(), post)).not.toThrow();
});

it("keeps what is typed or pasted within what is saved", () => {
  const d = open("Begin");
  const parse = (json: object) => $parseSerializedNode(json as never) as LexicalNode;
  const el = (type: string, children: object[], more = {}) => ({ type, version: 1, direction: null, format: "", indent: 0, children, ...more });
  d.edit(() => {
    $getRoot().append(
      parse(el("paragraph", [t("onderstreept ", 8), { ...t("rood", 1), style: "color:red" }], { format: "center" })),
      $createParagraphNode().append($createTextNode("a"), $createTabNode(), $createTextNode("b")),
      parse(el("heading", [t("kop"), { type: "linebreak", version: 1 }, t("regel twee")], { tag: "h2" })),
      parse(el("quote", [el("paragraph", [t("een")]), el("paragraph", [t("twee")])])),
      parse(el("list", [el("listitem", [t("x"), el("list", [el("listitem", [t("y")])], { listType: "bullet", start: 1, tag: "ul" })]), el("listitem", [t("z")]), el("listitem", [])], { listType: "check", start: 1, tag: "ul" })),
      $createParagraphNode().append($createTextNode("code met ` erin").setFormat("code")),
      $createParagraphNode().append($createTextNode("a**b").setFormat("code").toggleFormat("bold")),
      $createParagraphNode(),
    );
  });
  const md = d.said.at(-1)!;
  expect(md.split("\n\n")).toEqual(["Begin", "onderstreept **rood**", "a b", "## kop regel twee", "> een\n> twee", "- x\n- y\n- z", "code met \\` erin", "a\\*\\*b"]);
  expect(toMarkdown(fromMarkdown(md)).markdown).toBe(md); // Payload holds it, nothing left as a fixed block
});

it("pastes Markdown as what it means, and other text not at all", () => {
  const d = open("");
  let took = false;
  d.edit(() => (($getRoot().getFirstChild() as ElementNode).select(), (took = pasteMarkdown("## Kop\n\nTekst met **vet**.\n\n- een\n- twee"))));
  expect(took).toBe(true);
  expect(d.markdown()).toBe("## Kop\n\nTekst met **vet**.\n\n- een\n- twee");
  d.edit(() => ($getRoot().selectEnd(), (took = pasteMarkdown("gewone tekst <b>x</b>"))));
  expect(took).toBe(false);
});

it("takes only http, https, mailto and relative links, and leaves a stored one alone", () => {
  expect(cleanUrl("https://a.nl/x (1)")).toBe("https://a.nl/x%20%281%29");
  expect(["/blog", "#kop", "../x", "mailto:a@b.nl"].map(cleanUrl)).toEqual(["/blog", "#kop", "../x", "mailto:a@b.nl"]);
  expect(cleanUrl("//a.nl/x")).toBe("https://a.nl/x");
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "\u0001javascript:x", "data:text/html,x", "vbscript:x", "tel:1", ""]) expect(cleanUrl(bad)).toBeUndefined();
  expect(["voorbeeld.nl/a", "jij@voorbeeld.nl", "/a"].map(typedUrl)).toEqual(["https://voorbeeld.nl/a", "mailto:jij@voorbeeld.nl", "/a"]);
  const d = open("[bel](tel:+31) en meer");
  d.edit(() => (d.block(0).getLastChild()!.selectStart(), (d.block(0).getLastChild() as ReturnType<typeof $createTextNode>).select(4, 8), $toggleLink("javascript:alert(1)")));
  expect(d.markdown()).toBe("[bel](tel:+31) en meer");
  d.edit(() => ((d.block(0).getLastChild() as ReturnType<typeof $createTextNode>).select(4, 8), $toggleLink("/meer")));
  expect(d.said.at(-1)).toBe("[bel](tel:+31) en [meer](/meer)");
  expect(d.editor.getEditorState().read(() => d.block(0).getChildren().filter($isLinkNode).length)).toBe(2);
});

it("renumbers what was typed during a save to the order that was saved", () => {
  const sent = "<!-- upload 2 -->\n\na\n\n<!-- upload 3 -->";
  expect(renumber("<!-- upload 2 -->\n\nab\n\n<!-- upload 3 -->", sent)).toBe("<!-- upload 1 -->\n\nab\n\n<!-- upload 2 -->");
  expect(renumber("<!-- upload 2 -->\n\n<!-- upload 1 -->", "<!-- upload 2 -->\n\n<!-- upload 1 -->")).toBe("<!-- upload 1 -->\n\n<!-- upload 2 -->");
});

it("always leaves a line to type on", () => {
  const d = open("<!-- upload 1 -->");
  expect(d.editor.getEditorState().read(() => $getRoot().getChildren().map((n) => $isElementNode(n) && !$isListNode(n)))).toEqual([false, true]);
  expect(d.markdown()).toBe("<!-- upload 1 -->");
});
