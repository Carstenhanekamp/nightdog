import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { anchorsOf, checkDocs, docsIssue, isDoc, type DocsInput } from "./docs.ts";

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
    expect(await short(check({ "README.md": tree }, { files: ["app/page.tsx", "lib/db.ts"] }))).toEqual(["layout README.md:5 app/cart.tsx"]);
  });

  it("reports a deleted path once, and only what Git knows", async () => {
    const o = { files: ["src/new.ts"], removed: ["src/old.ts", "worker/run.ts"] };
    expect(await short(check({ "docs/a.md": "Use `src/old.ts`, `src/old.ts` and `src/never.ts`.\n\nSee `worker/` too.\n" }, o))).toEqual(["removed docs/a.md:1 src/old.ts", "removed docs/a.md:3 worker/"]);
    expect(await short(check({ "docs/a.md": "`src/old.ts` bestaat niet meer.\n" }, o))).toEqual([]);
    expect(await short(check({ "docs/a.md": "Use `src/old.ts`.\n" }, { ...o, files: ["src/old.ts"] }))).toEqual([]); // it came back
    // In a folder list and deleted: one finding.
    expect(await short(check({ "README.md": "```\nsrc/new.ts  new\nsrc/old.ts  old\nsrc/  code\n```\n" }, o))).toEqual(["layout README.md:3 src/old.ts"]);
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
    expect(await short(check({ ...md, "package.json": '{"scripts":{"go":"x"}}', "a/package.json": '{"scripts":{"made":"x"}}' }))).toEqual(["command README.md:3 npm run lint:all"]);
    expect(await short(check({ ...md, "package.json": "{" }))).toEqual([]);
    expect(await short(check(md))).toEqual([]);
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
    expect(["CHANGELOG.md", "docs/changelog.md", "docs/CHANGELOG/1.md", ".rigora/plans/0001-x.md", "packages/a/README.md", "docs/a.txt"].some(isDoc)).toBe(false);
  });
});
