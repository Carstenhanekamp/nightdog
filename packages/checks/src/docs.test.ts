import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDocs, docsIssue, isDoc, type DocsInput } from "./docs.ts";
import { anchorsOf } from "./docsText.ts";

// texts: path to content; every other name in `files` only exists.
const check = (texts: Record<string, string>, o: Partial<DocsInput> = {}) =>
  checkDocs({ prefix: "", removed: [], read: async (f) => texts[f] ?? "", ...o, files: [...Object.keys(texts), ...(o.files ?? [])] });
const short = async (r: ReturnType<typeof check>) => (await r).map((f) => `${f.rule} ${f.file}:${f.line} ${f.target}`);

const fixture = join(import.meta.dirname, "..", "..", "..", "fixtures", "docs-check");
const files = readdirSync(fixture, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(fixture.length + 1).replaceAll("\\", "/"));

describe("documentation", () => {
  it("finds one of each in the example project, and nothing else", async () => {
    const read = async (f: string) => readFileSync(join(fixture, ...f.split("/")), "utf8");
    expect((await short(checkDocs({ prefix: "", files, removed: ["lib/legacy.ts", "lib/cart.ts"], read }))).sort()).toEqual([
      "anchor README.md:10 docs/setup.md#second-step",
      "command README.md:6 pnpm seed",
      "layout AGENTS.md:8 worker",
      "layout AGENTS.md:10 dist-site", // covered by .gitignore, which only the caller can see
      "link README.md:4 docs/install.md",
      "removed AGENTS.md:13 lib/legacy.ts",
      "removed docs/setup.md:3 lib/legacy.ts",
    ].sort());
  });

  it("finds the two folders that were not there in this repository's own list", async () => {
    const list = "```\napps/desktop        Tauri\napps/server         same core as a service\npackages/core       data model\npackages/ui         tokens\nrecipes/            recipes\nskills/             skills\ndocs/               documentation\n```\n";
    const there = { files: ["apps/desktop/a.ts", "packages/core/a.ts", "packages/ui/a.ts", "recipes/a.json", "docs/a.txt"] };
    expect(await short(check({ "AGENTS.md": list }, there))).toEqual(["layout AGENTS.md:3 apps/server", "layout AGENTS.md:7 skills"]);
    expect(await short(check({ "AGENTS.md": list.replace("same core", "planned, not built yet: same core") }, there))).toEqual(["layout AGENTS.md:7 skills"]);
    // Mostly not there: an example, or another project.
    expect(await short(check({ "AGENTS.md": list }, { files: ["docs/a.txt", "apps/desktop/a.ts"] }))).toEqual([]);
    expect(await short(check({ "docs/a.md": list }, there))).toEqual([]); // docs/ explains how things can be
  });

  it("reads a folder tree", async () => {
    const tree = "```\nshop/\n├── app/\n│   ├── page.tsx     # the home page\n│   └── cart.tsx\n├── lib/\n│   └── db.ts\n└── ...\n```\n";
    expect(await short(check({ "README.md": tree }, { names: ["Shop"], files: ["app/page.tsx", "lib/db.ts"] }))).toEqual(["layout README.md:5 app/cart.tsx"]);
  });

  it("reports a deleted path once, and only what Git knows", async () => {
    const o = { files: ["src/new.ts"], removed: ["src/old.ts", "worker/run.ts"] };
    expect(await short(check({ "docs/a.md": "Use `src/old.ts`, `src/old.ts` and `src/never.ts`.\n\nSee `worker/` too.\n" }, o))).toEqual(["removed docs/a.md:1 src/old.ts", "removed docs/a.md:3 worker/"]);
    expect(await short(check({ "docs/a.md": "`src/old.ts` bestaat niet meer.\n" }, o))).toEqual([]);
    expect(await short(check({ "docs/a.md": "Use `src/old.ts`.\n" }, { ...o, files: ["src/old.ts"] }))).toEqual([]); // it came back
    // In a folder list and deleted: one finding.
    expect(await short(check({ "README.md": "```\nsrc/new.ts  new\nsrc/old.ts  loads\nsrc/  code\n```\n" }, o))).toEqual(["layout README.md:3 src/old.ts"]);
  });

  it("does not take capitals for the same name", async () => {
    expect(await short(check({ "README.md": "[a](docs/Setup.md)" }, { files: ["docs/setup.md"] }))).toEqual(["link README.md:1 docs/Setup.md"]);
  });

  it("reads Windows line endings", async () => {
    expect(await short(check({ "README.md": "# A\r\n\r\n[a](#a) [b](#b)\r\n\r\n```\r\ncode\r\n```\r\n[c](c.md)\r\n" }))).toEqual(["anchor README.md:3 #b", "link README.md:8 c.md"]);
  });

  it("leaves links to pages a docs site makes alone", async () => {
    const page = { "docs/a.md": "[made](reference/) [part](b.md#made) [gone](old.md)\n", "docs/b.md": "# B\n", "README.md": "[x](docs/reference/)\n" };
    expect(await short(check(page, { removed: ["docs/old.md"] }))).toHaveLength(4);
    expect(await short(check(page, { files: ["mkdocs.yml"], removed: ["docs/old.md"] }))).toEqual(["link docs/a.md:1 old.md", "link README.md:1 docs/reference/"]);
  });

  it("checks a project inside a repository against the whole repository", async () => {
    const texts = { "apps/shop/README.md": "[up](../../LICENSE) [lib](lib/a.ts) [no](lib/b.ts)\n\nSee `packages/old/a.ts` and `lib/old.ts`. Run `pnpm check`.\n", "package.json": '{"scripts":{"check":"x"}}', "README.md": "[other](nowhere.md)" };
    const found = await check(texts, { prefix: "apps/shop/", files: ["LICENSE", "apps/shop/lib/a.ts"], removed: ["packages/old/a.ts", "apps/shop/lib/old.ts"] });
    expect(found.map((f) => `${f.rule} ${f.target}`)).toEqual(["link lib/b.ts", "removed packages/old/a.ts", "removed lib/old.ts"]);
    expect(docsIssue(found[0], "apps/shop/")).toMatchObject({ key: "docs:link:README.md:lib/b.ts", source: "docs", severity: "warning", place: { file: "README.md", line: 1 }, title: "README.md links to lib/b.ts, which does not exist" });
  });

  it("knows a command by any package.json, and is quiet when one cannot be read", async () => {
    const md = { "README.md": "```sh\npnpm go\nnpm run lint:all && pnpm dev\n$ yarn made\n```\n" };
    expect(await short(check({ ...md, "package.json": '{"scripts":{"go":"x"}}', "a/package.json": '{"scripts":{"made":"x"}}' }))).toEqual(["command README.md:3 npm run lint:all", "command README.md:3 pnpm dev"]);
    expect(await short(check({ ...md, "package.json": "{" }))).toEqual([]);
    expect(await short(check(md))).toEqual([]);
  });

  // Each was a false finding once (review of plan 0074). lib/a.ts, middleware.ts and tailwind.config.ts were deleted.
  const quiet: Record<string, string> = {
    "a renamed file": "`middleware.ts` was renamed to `proxy.ts`.",
    "instead of": "Use `proxy.ts` instead of `middleware.ts`.",
    "there is no": "There is no `tailwind.config.ts`.",
    "do not create": "Do not create a `tailwind.config.ts`.",
    "never commit": "Never commit `middleware.ts`.",
    "Dutch": "`middleware.ts` is hernoemd naar `proxy.ts`.",
    "said on the next line": "The old module `lib/a.ts` and its tests were\nremoved in version 2.",
    "said by the heading": "## Removed in v2\n\n- `lib/a.ts`",
    "right in a package": "Every package has a `src/index.ts`.",
    "a version": "Requires `pnpm 9`, `yarn 4` and `pnpm v9.1.0` in a `pnpm workspace`.",
    "output": "```\nyarn run v1.22.19\nyarn error Command failed\nnpm run failed\n```",
    "another project": "```sh\nnpx create-acme-app my-app\ncd my-app\nnpm run start:dev\n```\n\n```sh\ngit clone https://x.example/y && cd y\npnpm zap\n```",
    "scripts it shows": '```json\n{ "scripts": { "format": "x" } }\n```\n\nThen run `npm run format`.',
    "no such script": "There is no `pnpm test` in this project.",
    "a fence on one line": "[Usage](#usage)\n```pnpm install```\n## Usage",
    "a fence that ends with its list": "[Usage](#usage)\n\n- one\n\n  ```sh\n  x\n\n## Usage",
    "a comment in code": "[Usage](#usage) `<!--` x\n\n## Usage",
    "generic heading": "[x](#uselistt) [y](#the-head-element) [z](#get-usersid) [q](#arrayt)\n\n### `useList<T>()`\n### The `<head>` element\n### `GET /users/<id>`\n### Array\\<T\\>",
    "marks in a heading": "[x](#hello_there-world) [y](#usage) [z](#qa) [q](#foo) [r](#see-httpsxy)\n\n## _Hello_there_ world\n## __Usage__\n## Q&amp;A\n## [Foo][1]\n## See <https://x.y>",
    "headings elsewhere": '[x](#in-quote) [y](#in-list) [z](#features) [a](#own) [b](#two)\n\n> ## In quote\n\n- ## In list\n\n<h2 align="center">\n\nFeatures\n\n</h2>\n<a name=own></a>\n<a\nid="two"></a>',
    "escaped and shown links": "\\[a](b.md)\n\n<pre>\n[a](b.md)\n</pre>\n\n    [a](b.md)\n\n`one\n[a](b.md) two` <code>[a](b.md)</code>",
    "a part of a page": "[a](README.md#:~:text=x) [b](README.md#L10) [c](README.md?plain=1#L10)",
    "placeholders": "[x](NNNN-slug.md) [docs](path/to/docs.md) [img](your-image.png) [text](url) `pnpm run your-script`",
    "a name with marks": "[a](docs/my\\_file.md) [b](docs/a&amp;b.md)",
    "a tree of something else": "```\nmy-feature/\n├── components/\n├── hooks/\n├── lib/\n└── types.ts\n```",
    "a line that says it comes": "```\ncomponents/  x\nhooks/  x\nlib/  x\nuploads/  uploads, created at runtime\nx.config.ts  # optional\n```",
    "an ignore file": "```gitignore\ncomponents/\nhooks/\nlib/\ntmp/\n```",
    "not links": "[x](www.example.com) [y](me@example.com) f[i](j) [TODO](fix) [z](docs/my_file.md:12)",
    "links in a heading": "[x](#foo-bar) [y](#foobar-x) [z](#10---x)\n\n## [Foo](https://x/(y)) bar\n## [`foobar` x](https://y)\n## [[1.0] - x](https://x)",
    "words with a slash": "Call `api/orders`; the `client/server` split.",
    "said right above the list": "The following files were removed:\n\n- `lib/a.ts`\n- x\n  - `lib/a.ts`",
    "said in bold above the list": "**Removed**\n\n- `lib/a.ts`",
    "said two headings up": "## Removed\n\n### Files\n\n- `lib/a.ts`",
    "struck out": "~~`lib/a.ts`~~ and _DEPRECATED_: `lib/a.ts`",
    "an arrow": "`lib/a.ts` → `lib/b.ts`, `lib/a.ts` -> `lib/b.ts`",
    "a move": "`lib/a.ts` was merged into `lib/b.ts`. We migrated from `lib/a.ts` to that.\n\n```sh\ngit mv lib/a.ts lib/b.ts\n```\n\n```diff\n- lib/a.ts\n```",
    "a planned folder in a tree": "```\n.\n├── components/\n├── hooks/\n├── lib/\n├── packages/\n└── new/   # planned\n    └── x.ts\n```",
    "a comment right under a text": "- [A](README.md)\n<!--\n- [B](b.md)\n\n```\n-->\n\nText [x](#later)\n<!--\n\n[B](b.md)\n-->\n## Later",
    "a new project over several blocks": "## Start\n\n```sh\nmkdir my-app; cd my-app\n```\n\nThen\n\n```sh\nnpm run zap\n```\n\n## Or\n\nCreate one with `npm create foo@latest`. Then run `npm run zap`.",
    "words in a heading that are no tag": "[a](#tomap-mapstring-number) [b](#shop) [c](#routemethodhandler) [d](#a--b)\n\n### toMap(): Map<string, number>\n# Shop [![CI][ci]][ci-url]\n### route\\[method](handler)\n### a &rarr; b",
    "a file to make": "Create `lib/a.ts` with your data.",
    "tools": "`pnpm svelte-kit sync`, `pnpm ncu`, `pnpm acme`, `pnpm rollup`, `yarn policies`",
  };
  it("stays quiet about what is no mistake", async () => {
    const o = { files: ["proxy.ts", "components/a.tsx", "hooks/a.ts", "lib/b.ts", "packages/a/src/index.ts", "docs/my_file.md", "docs/a&b.md"], removed: ["middleware.ts", "tailwind.config.ts", "lib/a.ts", "src/index.ts", "api/orders/route.ts", "client/server/a.ts"], bins: ["rollup"] };
    const pkg = { "package.json": '{"name":"shop","scripts":{"dev":"x"},"devDependencies":{"@sveltejs/kit":"1","npm-check-updates":"1"}}', "packages/cli/package.json": '{"name":"@corp/cli","bin":{"acme":"x"}}' };
    const wrong: Record<string, string[]> = {};
    for (const [name, text] of Object.entries(quiet)) {
      const found = await short(check({ "README.md": `${text}\n`, ...pkg }, o));
      if (found.length) wrong[name] = found;
    }
    expect(wrong).toEqual({});
  });

  it("still speaks where the words only look like an excuse", async () => {
    const o = { files: ["lib/b.ts"], removed: ["lib/a.ts"] };
    const pkg = { "package.json": '{"scripts":{"dev":"x"}}' };
    for (const [text, found] of [
      ["`lib/a.ts` is used to load orders.", "removed README.md:1 lib/a.ts"],
      ["`lib/a.ts` holds the orders. Never use the raw client. [Old](https://x.example/removed)", "removed README.md:1 lib/a.ts"],
      ["These are the files:\n\n- `lib/a.ts`\n\nRemoved:\n\n- x", "removed README.md:3 lib/a.ts"],
      ["## Removed\n\nx\n\n## Now\n\nRun `node lib/a.ts`", "removed README.md:7 lib/a.ts"],
      ["```sh\ngit clone x\n```\n\n## Work\n\n`pnpm zap`", "command README.md:7 pnpm zap"],
      ["Never edit `lib/a.ts` by hand.", "removed README.md:1 lib/a.ts"],
      ["One paragraph is\nabout `lib/a.ts#L10`.", "removed README.md:2 lib/a.ts"],
      ["```sh\npnpm install && pnpm zap\n```", "command README.md:2 pnpm zap"],
      ["Some text\n[a](nope.md 'with a title')", "link README.md:2 nope.md"],
      ["<img\n  src='nope.png'>", "link README.md:1 nope.png"],
    ])
      expect(await short(check({ "README.md": text, ...pkg }, o)), text).toEqual([found]);
  });

  it("knows what Claude Code reads along", async () => {
    expect(await short(check({ "CLAUDE.md": "@AGENTS.md\n\nSee @docs/deploy.md, and mail me@docs.md. `@docs/x.md`", "AGENTS.md": "x" }))).toEqual(["link CLAUDE.md:3 @docs/deploy.md"]);
  });

  it("asks more of a name in docs/, and sees a site by its links", async () => {
    const o = { removed: ["server.js", "lib/a.ts", "docs/gone.md", "docs/setup.md"], files: ["docs/one.md", "docs/two.mdx", "docs/three.md", "docs/setup-js.md"] };
    const site = "[1](./one) [2](./two) [3](three) [x](./examples/basic) [y](#made) [z](gone.md) [s](./setup.md)";
    expect(await short(check({ "docs/a.md": `\`server.js\` and \`lib/a.ts\`\n\n${site}` }, o))).toEqual(["removed docs/a.md:1 lib/a.ts", "link docs/a.md:3 gone.md"]);
  });

  it("does not check a page about a moment for deleted files", async () => {
    const o = { removed: ["lib/a.ts"] };
    expect(await short(check({ "docs/adr/0001-x.md": "`lib/a.ts`", "docs/release-notes.md": "`lib/a.ts`", "docs/planning.md": "`lib/a.ts`" }, o))).toEqual(["removed docs/planning.md:1 lib/a.ts"]);
  });

  it("says nothing about a page it cannot read", async () => {
    const read = async (f: string) => (f === "README.md" ? "[a](docs/a.md#one)" : Promise.reject(new Error("no")));
    expect(await checkDocs({ prefix: "", files: ["README.md", "docs/a.md"], removed: [], read })).toEqual([]);
  });

  it("stays quick on a page made to be slow", async () => {
    const lines = ["](a (", "<!-- -", "](<", "[a](", "`a", "``a`", "[a[", "<a ", "\\", "* ", "> ", "_a "].map((p) => p.repeat(4900 / p.length));
    lines.push("# a" + " ".repeat(4900) + "#x", "x".repeat(400_000));
    for (const l of lines) {
      const start = performance.now();
      await check({ "README.md": `${l}\n`.repeat(100), "docs/a.md": "[x](../README.md#nope)" });
      expect(performance.now() - start, l.slice(0, 10)).toBeLessThan(3000);
    }
    for (const l of ["`a`", "[a](b.md)", "[a](#x)\n# y", "- a", "> a", "<h2>a", "<a", "`", "```", "| a |", "a", "$ pnpm zap", "`lib/a.ts`"]) {
      const start = performance.now();
      await check({ "README.md": `${l}\n`.repeat(900_000 / (l.length + 1)), "package.json": "{}" }, { removed: ["lib/a.ts"] });
      expect(performance.now() - start, l).toBeLessThan(5000);
    }
    const deep = Array.from({ length: 900 }, (_, i) => `${" ".repeat(i)}├── a${i}`).join("\n");
    const start = performance.now();
    await check({ "README.md": "```\n" + deep + "\n```" });
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("never follows a symbolic link", async () => {
    expect(await short(check({ "README.md": "[a](docs/a.md#x)", "docs/a.md": "[b](b.md)" }, { links: ["docs/a.md"] }))).toEqual([]);
  });

  it("makes the anchors GitHub makes", () => {
    const made = anchorsOf('# A & B\n## `code` [link](x.md)\n## Twice\n## Twice\n## Contributors ✨\nUnder\n---\n<a id="Own"></a>\n');
    expect(["a--b", "code-link", "twice", "twice-1", "contributors-", "under", "own"].filter((a) => !made.has(a))).toEqual([]);
    expect(anchorsOf("```\n# not\n```\n").has("not")).toBe(false);
  });

  it("puts no line break or hidden character of a document in a title or key", () => {
    const i = docsIssue({ rule: "link", file: "README.md", line: 1, target: `a\u202e\n${"x".repeat(500)}` });
    expect(i.title.length).toBeLessThan(200);
    expect(i.title + i.key).not.toMatch(/[\u202e\n]/);
    expect(i.fix).not.toContain("x");
  });

  it("knows what documentation is", () => {
    expect(["README.md", "readme.md", "AGENTS.md", "CLAUDE.md", "docs/a.md", "docs/x/b.mdx"].every(isDoc)).toBe(true);
    expect(["CHANGELOG.md", "docs/changelog.md", "docs/CHANGELOG/1.md", ".nightdog/plans/0001-x.md", "packages/a/README.md", "docs/a.txt"].some(isDoc)).toBe(false);
  });
});
