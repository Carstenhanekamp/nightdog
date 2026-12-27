import { createEmptyHistoryState, registerHistory } from "@lexical/history";
import { $isLinkNode, LinkNode } from "@lexical/link";
import { $isListItemNode, $isListNode, ListItemNode, ListNode, registerList } from "@lexical/list";
import { $isHeadingNode, HeadingNode, QuoteNode, registerRichText } from "@lexical/rich-text";
import { fromMarkdown, toMarkdown, type LexNode } from "@nightdog/adapters/lexical";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isDecoratorNode,
  $isElementNode,
  $isRangeSelection,
  $parseSerializedNode,
  COMMAND_PRIORITY_LOW,
  createEditor,
  DecoratorNode,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  LineBreakNode,
  mergeRegister,
  ParagraphNode,
  PASTE_COMMAND,
  RootNode,
  TabNode,
  TextNode,
  type EditorConfig,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

// The rich text editor's document (plan 0080, decision 0122): Lexical, over the Markdown string that Content reads and
// saves. What Markdown here cannot hold (a photo, a block, a table) is a `<!-- type n -->` line in that string and one
// fixed item in the editor: it can move or go, and its line goes back exactly.

const KEPT = /^<!-- \S+ \d+ -->$/;
const BOLD = 1, ITALIC = 2, CODE = 16;
export const LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"]; // every level, so a stored heading keeps its own; the save picks what the collection allows
const LOAD = "nightdog-load";

type SerializedKept = SerializedLexicalNode & { line: string };
export class KeptNode extends DecoratorNode<null> {
  __line: string;
  static getType() {
    return "kept";
  }
  static clone(n: KeptNode) {
    return new KeptNode(n.__line, n.__key);
  }
  static importJSON(json: SerializedKept) {
    return new KeptNode(json.line);
  }
  constructor(line: string, key?: string) {
    super(key);
    this.__line = line;
  }
  exportJSON(): SerializedKept {
    return { ...super.exportJSON(), type: "kept", version: 1, line: this.__line };
  }
  exportDOM() {
    return { element: null }; // nothing for another app or field: only Payload knows what it is
  }
  isInline() {
    return false;
  }
  getTextContent() {
    return "";
  }
  updateDOM() {
    return false;
  }
  createDOM(config: EditorConfig, editor: LexicalEditor) {
    const key = this.getKey();
    const type = /^<!-- (\S+) \d+ -->$/.exec(this.__line)?.[1] ?? "text";
    const name = type === "mdx" ? "MDX" : type.charAt(0).toUpperCase() + type.slice(1);
    const el = document.createElement("div");
    el.className = "my-2 flex min-h-9 select-none flex-wrap items-center gap-x-1 rounded-(--radius-sm) border border-line bg-surface px-3 text-(length:--text-ui) text-fg-2 data-selected:ring-2 data-selected:ring-accent-4";
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", `${name}, fixed block`);
    const text = document.createElement("span");
    text.className = "min-w-0 flex-1 basis-32 truncate";
    text.textContent = `${name} · ${config.theme.kept?.(this.__line) ?? "in Payload"}`; // kept: what a fixed block is, when not Payload's
    el.append(text);
    for (const [label, by] of [["Move up", -1], ["Move down", 1], ["Remove", 0]] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", `${label}: ${name}`);
      button.className = "h-(--size-button) shrink-0 rounded-full px-2.5 font-medium outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-4";
      button.addEventListener("click", () => {
        moveKept(editor, key, by);
        if (by) button.focus(); // moving the element drops the focus
        else editor.focus();
      });
      el.append(button);
    }
    el.addEventListener("keydown", (e) => !e.metaKey && !e.ctrlKey && e.stopPropagation()); // Enter on a button is a click, not a new line; save and undo go on
    return el;
  }
}
const $isKept = (n: unknown): n is KeptNode => n instanceof KeptNode;

// by: -1 up, 1 down, 0 remove.
export function moveKept(editor: LexicalEditor, key: string, by: -1 | 0 | 1) {
  editor.update(
    () => {
      const n = $getNodeByKey(key);
      if (!n) return;
      if (by < 0) n.getPreviousSibling()?.insertBefore(n);
      else if (by > 0) n.getNextSibling()?.insertAfter(n);
      else n.remove();
    },
    { discrete: true },
  );
}

// Payload keeps a link's address in `fields`, Lexical in `url`.
const toEditor = (n: LexNode): LexNode => ({
  ...n,
  ...(n.type === "link" ? { url: (n.fields as { url: string }).url, rel: null, target: null, title: null, fields: undefined } : {}),
  ...(n.children ? { children: n.children.map(toEditor) } : {}),
});
function toPayload(n: LexicalNode): LexNode {
  const json = n.exportJSON() as unknown as LexNode;
  if ($isLinkNode(n)) json.fields = { url: n.getURL() };
  if ($isElementNode(n)) json.children = n.getChildren().map(toPayload);
  if ($isListNode(n)) json.children = json.children!.filter((_, i) => n.getChildAtIndex(i)!.getTextContent().trim()); // an empty item is one still to be typed
  return json;
}

// The nodes of one block of the Markdown. Throws on a `<!-- … -->` that is not alone on its line.
const nodesOf = (md: string): LexNode[] => (KEPT.test(md.trim()) ? [{ type: "kept", version: 1, line: md.trim() }] : fromMarkdown(md, undefined, LEVELS).root.children!.map(toEditor));

const markdownOf = (n: LexNode) => toMarkdown({ root: { type: "root", children: [n] } });
const letters = (s: string) => s.replace(/\s+/g, " ").trim();
const textOf = (n: LexNode): string => (n.type === "linebreak" ? "\n" : typeof n.text === "string" ? n.text : (n.children ?? []).map(textOf).join(n.type === "list" ? "\n" : ""));

// One top-level block as Markdown; undefined for an empty one. Markdown that would read back as other text (`**` in
// code inside bold) becomes a plain paragraph: the words matter more than the marks.
function $blockMarkdown(n: LexicalNode): string | undefined {
  if ($isKept(n)) return n.__line;
  if (!n.getTextContent().trim()) return undefined;
  const json = toPayload(n);
  const { markdown, kept } = markdownOf(json);
  const text = letters(textOf(json));
  if (!kept.length && letters(fromMarkdown(markdown, undefined, LEVELS).root.children!.map(textOf).join("\n")) === text) return markdown;
  return markdownOf({ type: "paragraph", children: [{ type: "text", text, format: 0 }] }).markdown;
}

// Links that may be typed or pasted: http, https, mailto and relative. undefined: another scheme.
export function cleanUrl(typed: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const url = typed.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  if (!url) return undefined;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase();
  if (scheme && !["http", "https", "mailto"].includes(scheme)) return undefined;
  return (/^[/\\]{2}/.test(url) ? `https:${url.replace(/\\/g, "/")}` : url).replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}
// As typed in the link field: a bare domain or address gets its scheme.
export const typedUrl = (typed: string) => {
  const s = typed.trim();
  return cleanUrl(/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(s) ? `mailto:${s}` : /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(s) ? `https://${s}` : s);
};

// Blocks inside a block (from a paste) become its text; sep: what stands between them.
function $flatten(n: ElementNode, sep: () => LexicalNode) {
  for (const child of n.getChildren()) {
    if (!$isElementNode(child) || child.isInline() || $isListNode(child)) continue;
    if (child.getPreviousSibling()) child.insertBefore(sep());
    for (const c of child.getChildren()) child.insertBefore(c);
    const next = child.getNextSibling();
    if (next && !($isElementNode(next) && !next.isInline())) child.insertBefore(sep()); // a next block brings its own
    child.remove();
  }
  if (!$isListItemNode(n)) {
    if (n.getFormatType()) n.setFormat("");
    if (n.getIndent()) n.setIndent(0);
  }
}
const space = () => $createTextNode(" ");
const inOneLine = (n: LexicalNode) => {
  const top = n.getParents().find((p) => $isHeadingNode(p) || $isListItemNode(p));
  return !!top;
};

// Whatever is typed or pasted ends as something the Markdown can hold, so what you see is what is saved.
function registerRules(editor: LexicalEditor, known: { lines: Set<string>; urls: Set<string> }) {
  return mergeRegister(
    editor.registerNodeTransform(TextNode, (n) => {
      const format = n.getFormat() & (BOLD | ITALIC | (/`|<!-- \S+ \d+ -->/.test(n.getTextContent()) ? 0 : CODE));
      if (format !== n.getFormat()) n.setFormat(format);
      if (n.getStyle()) n.setStyle("");
    }),
    editor.registerNodeTransform(TabNode, (n) => void n.replace(space())),
    editor.registerNodeTransform(LineBreakNode, (n) => void (inOneLine(n) && n.replace(space()))),
    editor.registerNodeTransform(ParagraphNode, (n) => $flatten(n, $createLineBreakNode)),
    editor.registerNodeTransform(QuoteNode, (n) => $flatten(n, $createLineBreakNode)),
    editor.registerNodeTransform(HeadingNode, (n) => $flatten(n, space)),
    editor.registerNodeTransform(ListNode, (n) => void (n.getListType() === "check" && n.setListType("bullet"))),
    // Lists are flat here; the items of a list inside an item come after it.
    editor.registerNodeTransform(ListItemNode, (n) => {
      $flatten(n, space);
      const inner = n.getChildren().filter($isListNode);
      let after: LexicalNode = n;
      for (const list of inner) {
        for (const item of list.getChildren()) after = after.insertAfter(item);
        list.remove();
      }
      if (inner.length && !n.getChildrenSize()) n.remove();
    }),
    editor.registerNodeTransform(LinkNode, (n) => {
      if (known.urls.has(n.getURL())) return; // as it is in Payload
      const url = cleanUrl(n.getURL());
      if (url === n.getURL()) return;
      if (url) return void n.setURL(url);
      for (const c of n.getChildren()) n.insertBefore(c);
      n.remove();
    }),
    // A fixed block stands once, at the top level: cut and paste moves it, a copy or an unknown line goes.
    editor.registerNodeTransform(KeptNode, (n) => {
      const top = n.getTopLevelElement();
      if (top && !top.is(n)) top.insertAfter(n);
      if (!known.lines.has(n.__line) || $getRoot().getChildren().some((o) => $isKept(o) && !o.is(n) && o.__line === n.__line)) n.remove();
    }),
    // There is always a line to type on.
    editor.registerNodeTransform(RootNode, (n) => {
      if (!n.getChildrenSize() || $isDecoratorNode(n.getLastChild())) n.append($createParagraphNode());
    }),
  );
}

// Plain text that is Markdown (from an agent, a file): pasted as what it means.
const MARKDOWN = /^(#{1,6} |> |[-*+] |\d+[.)] )|\*\*\S[^\n]*\*\*|\[[^\]\n]+\]\([^)\s]+\)/m;
export function pasteMarkdown(text: string) {
  if (!MARKDOWN.test(text)) return false;
  try {
    const nodes = nodesOf(text.trim());
    const selection = $getSelection();
    if (!nodes.length || !$isRangeSelection(selection)) return false;
    $insertNodes(nodes.map((n) => $parseSerializedNode(n as unknown as SerializedLexicalNode)));
    return true;
  } catch {
    return false; // a `<!-- … -->` in the middle of a line: pasted as the text it is
  }
}

export type RichTextDoc = { editor: LexicalEditor; load: (markdown: string) => void; markdown: () => string; dispose: () => void };

// theme: the classes of the editor's elements. onChange: only when the Markdown differs from what was loaded or said last.
export function createRichText({ theme, onChange, onError = (e) => { throw e; } }: { theme?: object; onChange: (markdown: string) => void; onError?: (e: Error) => void }): RichTextDoc {
  const editor = createEditor({
    namespace: `nightdog-${Math.random().toString(36).slice(2)}`, // one editor's fixed blocks mean nothing in another
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, KeptNode],
    theme,
    onError,
  });
  const known = { lines: new Set<string>(), urls: new Set<string>() };
  const history = createEmptyHistoryState();
  // The Markdown of the loaded blocks that this editor would write in another way: an untouched one goes back exactly.
  let sources: { norm: string[]; source: string }[] = [];
  let loaded = { norm: "", source: "" };
  let last = "";

  const blocks = () => editor.getEditorState().read(() => $getRoot().getChildren().flatMap((n) => $blockMarkdown(n) ?? []), { editor });
  const markdown = () => {
    const now = blocks();
    if (now.join("\n\n") === loaded.norm) return loaded.source;
    const left = [...sources];
    const out: string[] = [];
    for (let i = 0; i < now.length; ) {
      const k = left.findIndex((s) => s.norm.every((m, j) => now[i + j] === m));
      const [used] = k < 0 ? [] : left.splice(k, 1);
      out.push(used?.source ?? now[i]);
      i += used?.norm.length ?? 1;
    }
    return out.join("\n\n");
  };

  const load = (md: string) => {
    // A blank line ends a block; more of them stay with the block before.
    const chunks: string[] = [];
    let blank = "";
    for (const c of md.split("\n\n")) {
      if (c.trim()) (chunks.push(blank + c), (blank = ""));
      else if (chunks.length) chunks[chunks.length - 1] += `\n\n${c}`;
      else blank += `${c}\n\n`;
    }
    known.lines.clear();
    known.urls.clear();
    const keys: string[][] = [];
    editor.update(
      () => {
        const root = $getRoot().clear();
        for (const c of chunks) {
          let nodes: LexNode[];
          try {
            nodes = nodesOf(c);
          } catch {
            nodes = [{ type: "kept", version: 1, line: c }]; // text this editor cannot read stays, as a fixed block
          }
          const urls = (n: LexNode) => (n.type === "link" && known.urls.add(String(n.url)), n.children?.forEach(urls));
          for (const n of nodes) (n.type === "kept" && known.lines.add(String(n.line)), urls(n));
          const made = nodes.map((n) => $parseSerializedNode(n as unknown as SerializedLexicalNode));
          root.append(...made);
          keys.push(made.map((n) => n.getKey()));
        }
        if (!root.getChildrenSize()) root.append($createParagraphNode());
      },
      { discrete: true, tag: LOAD },
    );
    editor.getEditorState().read(
      () => {
        sources = [];
        chunks.forEach((source, i) => {
          const norm = keys[i].flatMap((k) => ((n) => (n ? ($blockMarkdown(n) ?? []) : []))($getNodeByKey(k)));
          const before = sources.at(-1);
          if (!norm.length && before) before.source += `\n\n${source}`; // two lists in a row are one list here
          else sources.push({ norm, source });
        });
        sources = sources.filter((s) => s.norm.length && s.norm.join("\n\n") !== s.source);
      },
      { editor },
    );
    loaded = { norm: blocks().join("\n\n"), source: md };
    last = md;
    Object.assign(history, { current: { editor, editorState: editor.getEditorState() }, undoStack: [], redoStack: [] });
  };

  const dispose = mergeRegister(
    registerRichText(editor),
    registerList(editor),
    registerHistory(editor, history, 300),
    registerRules(editor, known),
    // A heading and a list item are one line: Shift+Enter starts a new block there, as Enter does.
    editor.registerCommand(INSERT_LINE_BREAK_COMMAND, () => {
      const s = $getSelection();
      const node = $isRangeSelection(s) ? s.anchor.getNode() : undefined;
      return !!node && ($isHeadingNode(node) || $isListItemNode(node) || inOneLine(node)) && editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
    }, COMMAND_PRIORITY_LOW),
    editor.registerCommand(PASTE_COMMAND, (e) => {
      const data = "clipboardData" in e ? e.clipboardData : null;
      if (!data || data.types.includes("text/html") || data.types.includes("application/x-lexical-editor") || !pasteMarkdown(data.getData("text/plain"))) return false;
      e.preventDefault();
      return true;
    }, COMMAND_PRIORITY_LOW),
    editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => {
      if (tags.has(LOAD) || (!dirtyElements.size && !dirtyLeaves.size)) return;
      const md = markdown();
      if (md !== last) onChange((last = md));
    }),
  );
  return { editor, load, markdown, dispose };
}

// After a save Payload's fixed blocks are numbered again from 1, in the order that was sent. Text typed during that
// save still has the old numbers: without this a photo could take another one's place.
export function renumber(typed: string, sent: string): string {
  const all = /^<!-- (\S+) (\d+) -->$/gm;
  const now = new Map([...sent.matchAll(all)].map((m, i) => [m[2], i + 1]));
  return typed.replace(all, (line, type, n) => (now.has(n) ? `<!-- ${type} ${now.get(n)} -->` : line));
}
