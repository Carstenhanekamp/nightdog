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
  expect(html("- a\n  goes on\n- b\n\n> one\n> two\n\nafter")).toBe("<div><span aria-hidden=\"true\"></span><span>a goes on</span></div><div><span aria-hidden=\"true\"></span><span>b</span></div><div>one two</div><p>after</p>");
  expect(html("> [!NOTE]\n> ```sh\n> pnpm dev\n>   x\n> ```\n> Then.\n> - a\n> - b\n\n## Next")).toBe("<div>[!NOTE]</div><pre>pnpm dev\n  x</pre><div>Then.</div><div>- a</div><div>- b</div><h2>Next</h2>");
  expect(html("> ```\n> x\nafter")).toBe("<pre>x</pre><p>after</p>");
  expect(html("[TO FILL IN]")).toBe("<p><span>[TO FILL IN]</span></p>");
});

it("never puts HTML or an image of a document on the page", () => {
  expect(html('<p align="center">\n<img src="https://x.example/a.png" alt="A cat" onerror="x()">\n</p>\n\n<script>alert(1)</script>\n\n<!-- hidden\n\nstill -->\n\n![Shot](b.png) `<b>`')).toBe("<p> <span>A cat</span> </p><p>alert(1)</p><p><span>Shot</span> <code>&lt;b&gt;</code></p>");
});

it("shows a placeholder, a type and an escaped mark as text", () => {
  expect(html("Make `x` for <name>, `<a>` or Promise<User>, mail <me@example.com>, \\<page\\> \\*so\\* a<br>b\n")).toBe("<p>Make <code>x</code> for &lt;name&gt;, <code>&lt;a&gt;</code> or Promise&lt;User&gt;, mail &lt;me@example.com&gt;, &lt;page&gt; *so* a<br/>b</p>");
  expect(html("<!-- a\nb --> After\n")).toBe("<p>After</p>");
  expect(html("packages/*/src and apps/*/src, docs/**/*.md and src/**/*.ts, ***both***")).toBe("<p>packages/*/src and apps/*/src, docs/**/*.md and src/**/*.ts, <strong><em>both</em></strong></p>");
  expect(html("- ```sh\n  npm i\n  ```\nNext ```x``` y\n")).toBe("<pre>npm i</pre><p>Next <code>x</code> y</p>");
  expect(html("---\n\nText\n\n---\n")).toBe("<hr/><p>Text</p><hr/>");
  expect(html("\uFEFF---\ntitle: x\n---\nText [w](https://x.example/a_(b))", () => () => {})).toBe('<p>Text <span role="link" tabindex="0" title="https://x.example/a_(b)">w</span></p>');
});

it("stays quick on a page made to be slow", () => {
  const n = 20_000;
  const pages = ["[a](x", '<img alt="', '<img alt="" ', '[a](x"', "[", "![", "<a", "<a ", "[a[b]", "*a ", "**a", "_a ", "`", "<!--", "\\", "| ", "> ", "- ", "[a](b) ", "***a", "((", " #"].map((p) => p.repeat(n / p.length));
  pages.push("#" + " ".repeat(n) + "a\u2028b" + " ".repeat(n) + "c", "# a" + " ".repeat(n) + "b", Array.from({ length: 200 }, (_, i) => "`".repeat(i + 1)).join(" "), "|a|\n" + "|-".repeat(n / 2) + "x", "- ".repeat(n / 2) + "```");
  for (const p of pages) {
    const start = performance.now();
    html(p, () => () => {});
    expect(performance.now() - start, p.slice(0, 20)).toBeLessThan(1500);
  }
});

it("links only where the app can go", () => {
  const ids = ["README.md", "docs/setup.md", "docs/a/index.md", "docs/my page.md"];
  expect(linkedItem("docs/setup.md#x", "README.md", ids)).toBe("docs/setup.md");
  expect(linkedItem("../README.md", "docs/setup.md", ids)).toBe("README.md");
  expect(linkedItem("a/", "docs/setup.md", ids)).toBe("docs/a/index.md");
  expect(linkedItem("my%20page", "docs/setup.md", ids)).toBe("docs/my page.md");
  for (const href of ["#x", "/docs/setup.md", "https://x.example/README.md", "javascript:alert(1)", "../../../etc/passwd", "%E0%A4%A"]) expect(linkedItem(href, "docs/setup.md", ids)).toBeUndefined();
  const out = html("[a](docs/setup.md) [b](lib/x.ts) [**c**](https://x.example) <https://y.example> [d](javascript:alert(1))", (h) => (/^https:|setup/.test(h) ? () => {} : undefined));
  expect(out).toBe('<p><span role="link" tabindex="0" title="docs/setup.md">a</span> <span>b</span> <span role="link" tabindex="0" title="https://x.example"><strong>c</strong></span> <span role="link" tabindex="0" title="https://y.example">https://y.example</span> <span>d</span></p>');
});
