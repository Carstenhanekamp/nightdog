import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { linkedItem, Markdown, type LinkOf } from "./Markdown.tsx";

const html = (text: string, linkOf?: LinkOf) => renderToStaticMarkup(<Markdown text={text} linkOf={linkOf} />).replace(/ (class|style)="[^"]*"/g, "");

it("reads what documentation uses", () => {
  expect(html("---\ntitle: x\n---\n# A `b`\n\nOne **two `three`** *four* _five_ snake_case_name 2 * 3 * 4\n")).toBe("<h1>A <code>b</code></h1><p>One <strong>two <code>three</code></strong> <em>four</em> <em>five</em> snake_case_name 2 * 3 * 4</p>");
  expect(html("| A | B |\n|---|:-:|\n| `x \\| y` | 2 |\n| 3 |\nafter")).toBe("<div><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><code>x | y</code></td><td>2</td></tr><tr><td>3</td><td></td></tr></tbody></table></div><p>after</p>");
  expect(html("~~~\n# not a heading\n```\n~~~\n")).toBe("<pre># not a heading\n```</pre>");
  expect(html("## Two\n#### Four\n---\n> said\n")).toBe("<h2>Two</h2><h3>Four</h3><hr/><div>said</div>");
  expect(html("- a\n1. b\n- [x] c\n")).toMatch(/a<\/span>.*1\.<\/span>.*Done.*c<\/span>/);
  expect(html("[TO FILL IN]")).toBe("<p><span>[TO FILL IN]</span></p>");
});

it("never puts HTML or an image of a document on the page", () => {
  expect(html('<p align="center">\n<img src="https://x.example/a.png" alt="A cat" onerror="x()">\n</p>\n\n<script>alert(1)</script>\n\n<!-- hidden\n\nstill -->\n\n![Shot](b.png) `<b>`')).toBe("<p> <span>A cat</span> </p><p>alert(1)</p><p><span>Shot</span> <code>&lt;b&gt;</code></p>");
});

it("links only where the app can go", () => {
  const ids = ["README.md", "docs/setup.md", "docs/a/index.md", "docs/my page.md"];
  expect(linkedItem("docs/setup.md#x", "README.md", ids)).toBe("docs/setup.md");
  expect(linkedItem("../README.md", "docs/setup.md", ids)).toBe("README.md");
  expect(linkedItem("a/", "docs/setup.md", ids)).toBe("docs/a/index.md");
  expect(linkedItem("my%20page", "docs/setup.md", ids)).toBe("docs/my page.md");
  for (const href of ["#x", "/docs/setup.md", "https://x.example/README.md", "javascript:alert(1)", "../../../etc/passwd", "%E0%A4%A"]) expect(linkedItem(href, "docs/setup.md", ids)).toBeUndefined();
  const out = html("[a](docs/setup.md) [b](lib/x.ts) [**c**](https://x.example) <https://y.example> [d](javascript:alert(1))", (h) => (/^https:|setup/.test(h) ? () => {} : undefined));
  expect(out).toBe('<p><a href="docs/setup.md" title="docs/setup.md">a</a> <span>b</span> <a href="https://x.example" title="https://x.example"><strong>c</strong></a> <a href="https://y.example" title="https://y.example">https://y.example</a> <span>d</span>)</p>');
});
