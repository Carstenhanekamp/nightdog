import { $createLinkNode, $isLinkNode, $toggleLink } from "@lexical/link";
import { $isListNode, INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, REMOVE_LIST_COMMAND } from "@lexical/list";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, type HeadingTagType } from "@lexical/rich-text";
import { $setBlocksType } from "@lexical/selection";
import { Button } from "@nightdog/ui";
import { $createParagraphNode, $createTextNode, $findMatchingParent, $getRoot, $getSelection, $insertNodes, $isElementNode, $isNodeSelection, $isRangeSelection, FORMAT_TEXT_COMMAND, type LexicalNode, type TextFormatType } from "lexical";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createRichText, KeptNode, type RichTextDoc, typedUrl } from "./richText.ts";

const theme = {
  paragraph: "m-0 mb-3 last:mb-0",
  heading: { h1: "m-0 mt-5 mb-2 text-2xl font-semibold first:mt-0", h2: "m-0 mt-5 mb-2 text-xl font-semibold first:mt-0", h3: "m-0 mt-4 mb-1.5 text-lg font-semibold first:mt-0", h4: "m-0 mt-4 mb-1.5 font-semibold first:mt-0", h5: "m-0 mt-4 mb-1.5 font-medium first:mt-0", h6: "m-0 mt-4 mb-1.5 font-medium text-fg-2 first:mt-0" },
  quote: "m-0 mb-3 border-l-2 border-line pl-3 text-fg-2",
  list: { ul: "m-0 mb-3 list-disc pl-5", ol: "m-0 mb-3 list-decimal pl-5", listitem: "mb-1" },
  link: "underline underline-offset-2",
  text: { bold: "font-semibold", italic: "italic", code: "rounded-[4px] bg-surface px-1 font-(family-name:--font-mono) text-[0.9em]" },
  blockCursor: "pointer-events-none absolute block after:absolute after:-top-0.5 after:block after:w-5 after:border-t after:border-fg after:content-['']",
};

type Style = "p" | "quote" | HeadingTagType | "bullet" | "number";
type Active = { style: Style; bold: boolean; italic: boolean; code: boolean; url?: string; empty: boolean };
const LEVEL: Record<HeadingTagType, string> = { h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", h4: "Heading 4", h5: "Heading 5", h6: "Heading 6" };

const $linkAt = (n: LexicalNode) => $findMatchingParent(n, $isLinkNode);
function $active(): Active {
  const s = $getSelection();
  const root = $getRoot();
  const only = root.getChildrenSize() === 1 ? root.getFirstChild() : null;
  const empty = $isElementNode(only) && only.getType() === "paragraph" && !only.getTextContentSize();
  if (!$isRangeSelection(s)) return { style: "p", bold: false, italic: false, code: false, empty };
  const at = s.anchor.getNode();
  const top = at.getTopLevelElement();
  const style = $isHeadingNode(top) ? top.getTag() : $isQuoteNode(top) ? "quote" : $isListNode(top) ? (top.getListType() === "number" ? "number" : "bullet") : "p";
  return { style, bold: s.hasFormat("bold"), italic: s.hasFormat("italic"), code: s.hasFormat("code"), url: $linkAt(at)?.getURL(), empty };
}

const icon = (d: string) => (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

// A rich text field (plan 0080): what you type is what is saved, over the same Markdown string as before.
// ask: the request for the user's agent, offered while the text is empty.
// peek: what a fixed block says, in a file (else it says "in Payload").
export function RichText({ value, label, large = false, onChange, ask, peek }: { value: unknown; label: string; large?: boolean; onChange: (markdown: string) => void; ask?: () => void; peek?: (line: string) => string | undefined }) {
  const text = typeof value === "string" ? value : "";
  const root = useRef<HTMLDivElement>(null);
  const doc = useRef<RichTextDoc>(undefined);
  const said = useRef(text); // what the editor and the form agree on
  const latest = useRef(onChange);
  latest.current = onChange;
  const peeks = useRef(peek);
  peeks.current = peek;
  const [on, setOn] = useState<Active>({ style: "p", bold: false, italic: false, code: false, empty: !text.trim() });
  const [linking, setLinking] = useState<string>();
  const [problem, setProblem] = useState(false);
  const [stop, setStop] = useState(0); // the toolbar is one stop for Tab; the arrow keys move within it
  const id = useId();

  useLayoutEffect(() => {
    const d = createRichText({ theme: { ...theme, ...(peek && { kept: (line: string) => peeks.current?.(line) ?? "as written" }) }, onChange: (md) => latest.current((said.current = md)), onError: console.error });
    doc.current = d;
    d.editor.setRootElement(root.current);
    d.load(said.current);
    const show = () =>
      d.editor.getEditorState().read(
        () => {
          const next = $active();
          setOn((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
          const s = $getSelection();
          for (const n of $getRoot().getChildren()) if (n instanceof KeptNode) d.editor.getElementByKey(n.getKey())?.toggleAttribute("data-selected", $isNodeSelection(s) && s.has(n.getKey()));
        },
        { editor: d.editor },
      );
    show();
    const off = d.editor.registerUpdateListener(show);
    return () => (off(), d.dispose(), d.editor.setRootElement(null));
  }, []);
  // Another text from outside (Revert, a version, a save): never during typing, where both already agree. In the
  // layout phase, so nothing is typed between the render and this.
  useLayoutEffect(() => {
    if (text === said.current) return;
    said.current = text;
    doc.current?.load(text);
  }, [text]);

  const run = (fn: () => void) => {
    const editor = doc.current?.editor;
    if (!editor) return;
    editor.update(() => {
      if (!$getSelection()) $getRoot().selectEnd();
      fn();
    });
    editor.focus();
  };
  const setStyle = (s: Style) => run(() => $setBlocksType($getSelection(), () => (s === "p" ? $createParagraphNode() : s === "quote" ? $createQuoteNode() : $createHeadingNode(s as HeadingTagType))));
  const format = (f: TextFormatType) => run(() => void doc.current!.editor.dispatchCommand(FORMAT_TEXT_COMMAND, f));
  const list = (kind: "bullet" | "number") => run(() => void doc.current!.editor.dispatchCommand(on.style === kind ? REMOVE_LIST_COMMAND : kind === "bullet" ? INSERT_UNORDERED_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND, undefined));
  const link = (typed: string) => {
    const url = typed.trim() ? typedUrl(typed) : null;
    if (url === undefined) return setProblem(true);
    run(() => {
      const s = $getSelection();
      if (!$isRangeSelection(s)) return;
      const now = $linkAt(s.anchor.getNode());
      if (now && s.isCollapsed()) {
        if (url) return void now.setURL(url);
        for (const c of now.getChildren()) now.insertBefore(c);
        now.remove();
      } else if (url && s.isCollapsed()) $insertNodes([$createLinkNode(url).append($createTextNode(typed.trim()))]);
      else $toggleLink(url);
    });
    setLinking(undefined);
  };

  const tools: { label: string; pressed: boolean; press: () => void; face: ReactNode }[] = [
    { label: "Bold", pressed: on.bold, press: () => format("bold"), face: <b aria-hidden="true">B</b> },
    { label: "Italic", pressed: on.italic, press: () => format("italic"), face: <i aria-hidden="true">I</i> },
    { label: "Code", pressed: on.code, press: () => format("code"), face: icon("m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5l3.5 3.5-3.5 3.5") },
    { label: "Link", pressed: on.url !== undefined, press: () => (setProblem(false), setLinking(linking === undefined ? (on.url ?? "") : undefined)), face: icon("M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7") },
    { label: "Bulleted list", pressed: on.style === "bullet", press: () => list("bullet"), face: icon("M6 4h8M6 8h8M6 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1") },
    { label: "Numbered list", pressed: on.style === "number", press: () => list("number"), face: icon("M7 4h7M7 8h7M7 12h7M2 3l1-.5v3M2 10.2c.3-.8 1.8-.8 1.8.1 0 .8-1.8 1.4-1.8 2.2h1.9") },
  ];
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("select, button")];
    const next = (items.indexOf(document.activeElement as HTMLElement) + by + items.length) % items.length;
    setStop(next);
    items[next].focus();
  };
  const levels = (["h2", "h3", "h4"] as HeadingTagType[]).concat(on.style in LEVEL && !["h2", "h3", "h4"].includes(on.style) ? [on.style as HeadingTagType] : []);

  return (
    <div className={large ? "flex flex-1 flex-col" : "rounded-(--radius-sm) border border-line bg-bg focus-within:ring-2 focus-within:ring-accent-4"}>
      <div className={large ? "sticky top-0 z-10 -mx-2 border-y border-line bg-bg px-1 py-1" : "border-b border-line px-1 py-1"}>
        <div role="toolbar" aria-label={`Formatting of ${label}`} aria-controls={id} onKeyDown={arrows} className="flex flex-wrap items-center gap-0.5">
          <select
            aria-label="Text style"
            tabIndex={stop === 0 ? 0 : -1}
            onFocus={() => setStop(0)}
            value={on.style === "bullet" || on.style === "number" ? "p" : on.style}
            onChange={(e) => setStyle(e.target.value as Style)}
            className="mr-1 h-(--size-button) rounded-(--radius-sm) bg-transparent px-1.5 text-(length:--text-ui) text-fg-2 outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent-4"
          >
            <option value="p">Text</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                {LEVEL[l]}
              </option>
            ))}
            <option value="quote">Quote</option>
          </select>
          {tools.map((t, i) => (
            <button
              key={t.label}
              type="button"
              aria-label={t.label}
              title={t.label}
              aria-pressed={t.pressed}
              tabIndex={stop === i + 1 ? 0 : -1}
              onFocus={() => setStop(i + 1)}
              onMouseDown={(e) => e.preventDefault()} // the selection in the text stays
              onClick={t.press}
              className={`grid size-(--size-button) place-items-center rounded-(--radius-sm) text-(length:--text-ui) outline-none focus-visible:ring-2 focus-visible:ring-accent-4 ${t.pressed ? "bg-surface-hover text-fg" : "text-fg-2 hover:bg-surface"}`}
            >
              {t.face}
            </button>
          ))}
        </div>
        {linking !== undefined && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 pb-0.5">
            <input
              autoFocus
              aria-label="Link address"
              aria-invalid={problem}
              value={linking}
              onChange={(e) => (setLinking(e.target.value), setProblem(false))}
              onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), link(linking)) : e.key === "Escape" && (setLinking(undefined), doc.current?.editor.focus()))}
              placeholder="https:// or /page"
              spellCheck={false}
              autoCapitalize="off"
              className="h-(--size-input) min-w-40 flex-1 rounded-(--radius-sm) border border-line bg-bg px-2.5 font-(family-name:--font-mono) text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4"
            />
            <Button onPress={() => link(linking)}>{on.url && !linking.trim() ? "Remove link" : "Set link"}</Button>
            {problem && (
              <span role="alert" className="w-full text-(length:--text-sm) text-error-fg">
                Use an http, https or mailto address, or a path on the site.
              </span>
            )}
          </div>
        )}
      </div>
      <div className={`relative flex flex-1 flex-col ${large ? "pt-4" : ""}`}>
        <div
          ref={root}
          id={id}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={label}
          aria-placeholder="Start typing"
          onClick={(e) => (e.target as HTMLElement).closest?.("a") && e.preventDefault()}
          className={`relative flex-1 break-words outline-none select-text ${large ? "min-h-80 text-(length:--text-md) leading-relaxed" : "min-h-32 px-2.5 py-2 text-(length:--text-ui) leading-relaxed"}`}
        />
        {on.empty && (
          <div className={`pointer-events-none absolute inset-x-0 text-fg-2 ${large ? "top-4 text-(length:--text-md) leading-relaxed" : "top-0 px-2.5 py-2 text-(length:--text-ui) leading-relaxed"}`}>
            Start typing
            {ask && (
              <>
                , or{" "}
                <button type="button" onClick={ask} className="pointer-events-auto rounded-[4px] underline underline-offset-2 outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-4">
                  ask your agent
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
