import type { Issue } from "@rigora/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { codeMark, explain, holdsSecret, NOT_SHOWN, safeLines } from "./issueText.ts";
import { readLines } from "./readLines.ts";

const issue = (key: string, detail?: string): Issue => ({ key, source: "index", title: key, severity: "error", place: {}, area: "security", detail });

it("marks words that are in the sentence, and says how each problem an agent can solve is checked", () => {
  const pages = ["title-missing", "title-long", "title-short", "description-missing", "description-long", "description-short", "h1", "alt", "status", "canonical-missing", "canonical-other", "sitemap", "blocked", "robots-missing", "robots-sitemap", "sitemap-missing", "sitemap-host", "https", "http-redirect", "ai-bots", "speed", "redirect", "viewport", "mixed", "ai-faq", "ai-author", "schema-modified", "ai-org", "ai-article", "unknown"];
  const keys = ["index:near-duplicate:a#A", "payload:open-write:a", "payload:open-create:a", "payload:secret:a", "payload:upload-alt:a", "payload:no-drafts:a", "git:ci-failed:main:abc1234", "domain:dns:error:a.nl", "domain:ssl:error:a.nl", "domain:registration:error:a.nl", "domain:mail:error:a.nl", "domain:dkim:warning:a.nl", "memory:unfilled:x", "scanner:gitleaks:key:a:b", "scanner:osv:a", ...["link", "anchor", "layout", "removed", "command", "other"].map((k) => `docs:${k}:a.md:b`), ...pages.map((k) => `findability:${k}:error`)];
  for (const key of keys) {
    const e = explain(issue(key));
    expect(e.mark && e.what.includes(e.mark), key).toBe(true);
    expect(!!e.check || !e.claude, key).toBe(true);
  }
  for (const key of ["scanner:semgrep:a", "scanner:security-review:a"]) expect(explain(issue(key)).check, key).toBeTruthy(); // the sentence comes from the scanner: nothing to mark
});

it("keeps lines with a secret off the screen, and shows ordinary code", () => {
  const secret = [
    'secret: process.env.PAYLOAD_SECRET || "abc",',
    'const apiKey = "abc"',
    "DB_PASSWORD=hunter2",
    'stripe("sk_test_example0example0")',
    'url: "postgres://admin:hunter2@db.example.com/shop"',
    'id: "3f2b8c1e-9d4a-4e7b-8a1c-2b3c4d5e6f70"',
    'const x = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA=="',
    "-----BEGIN CERTIFICATE-----",
  ];
  for (const l of secret) expect(holdsSecret(l), l).toBe(true);
  for (const l of ["update: () => true,", "fields: [],", "Orders are in `packages/orders/src/checkout-2026.ts`.", 'import { recommendations } from "../recommendation-engine/index";', "  upload: true,"]) expect(holdsSecret(l), l).toBe(false);
  expect(safeLines(["  secret:", '    "abc",', "  collections: [],"])).toEqual([NOT_SHOWN, NOT_SHOWN, "  collections: [],"]);
  expect(safeLines(['    "abc",'], "  secret:")).toEqual([NOT_SHOWN]); // the line before is not shown, but counts
});

it("reads the lines around an issue without the ones that hold a secret, and only inside the project", async () => {
  const root = mkdtempSync(join(tmpdir(), "rigora-lines-"));
  writeFileSync(join(root, "a.ts"), ["export default {", '  secret: "hunter2",', "  access: {", "    update: () => true,", "  },", "};"].join("\n"));
  writeFileSync(join(root, ".env"), "A=1\n");
  expect(await readLines(root, "a.ts", 4)).toEqual({ from: 2, lines: [NOT_SHOWN, "  access: {", "    update: () => true,", "  },", "};"] });
  for (const [file, line] of [[".env", 1], ["../a.ts", 1], ["a.ts", 99], ["", 1]] as const) expect(await readLines(root, file, line), file).toBeNull();
});

it("marks the rule that is open, not the one next to it", () => {
  const at = (key: string, line: string) => (([a, b]) => `${line.slice(0, a)}[${line.slice(a, b)}]${line.slice(b)}`)(codeMark({ key }, line) ?? [0, 0]);
  expect(at("payload:open-write:a", "access: { read: () => true, update: () => true }")).toBe("access: { read: () => true, update: () => [true] }");
  expect(at("docs:link:AGENTS.md:gone.md", "See [this](gone.md).")).toBe("See [this]([gone.md]).");
  expect(codeMark({ key: "payload:open-write:a" }, "update: anyone,")).toBeUndefined();
});
