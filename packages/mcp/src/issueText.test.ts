import type { Issue } from "@nightdog/protocol";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { codeMark, explain, holdsSecret, isEnvFile, looksLikeKey, NOT_SHOWN, safeError, secretLines } from "./issueText.ts";
import { readLines } from "./readLines.ts";

const issue = (key: string, detail?: string): Issue => ({ key, source: "index", title: key, severity: "error", place: {}, area: "security", detail });

it("marks words that are in the sentence, and says how each problem an agent can solve is checked", () => {
  const pages = ["title-missing", "title-long", "title-short", "description-missing", "description-long", "description-short", "h1", "alt", "status", "canonical-missing", "canonical-other", "sitemap", "blocked", "robots-missing", "robots-sitemap", "sitemap-missing", "sitemap-host", "https", "http-redirect", "ai-bots", "speed", "redirect", "viewport", "mixed", "ai-faq", "ai-author", "schema-modified", "ai-org", "ai-article", "unknown"];
  const keys = ["index:near-duplicate:a#A", "payload:open-write:a", "payload:open-create:a", "payload:secret:a", "payload:upload-alt:a", "payload:no-drafts:a", ...["rls-off", "rls-off-users", "policy-open", "policy-users", "policy-insert", "public-secret", "no-sign-in", "ai-open", "login-limit"].map((k) => `access:${k}:a.ts#b`), "git:ci-failed:main:abc1234", "domain:dns:error:a.nl", "domain:ssl:error:a.nl", "domain:registration:error:a.nl", "domain:mail:error:a.nl", "domain:dkim:warning:a.nl", "memory:unfilled:x", "scanner:gitleaks:key:a:b", "scanner:osv:a", "scanner:semgrep:a", "scanner:security-review:a", ...["link", "anchor", "layout", "removed", "command", "other"].map((k) => `docs:${k}:a.md:b`), ...pages.map((k) => `findability:${k}:error`)];
  for (const key of keys) {
    const e = explain(issue(key));
    expect(e.mark && e.what.includes(e.mark), key).toBe(true);
    expect(!!e.check || !e.claude, key).toBe(true);
  }
  // The scanner's own words are not Nightdog's, and stay away when they may hold a secret.
  expect(explain(issue("scanner:semgrep:a", "eval with user input"))).toMatchObject({ what: "A piece of code looks like a known mistake.", said: "eval with user input" });
  expect(explain(issue("scanner:security-review:a", 'Signs in with the password "hunter2"')).said).toBeUndefined();
});

it("keeps lines with a secret off the screen, and shows ordinary code", () => {
  const secret = [
    'secret: process.env.PAYLOAD_SECRET || "abc",',
    'const apiKey = "abc"',
    "DB_PASSWORD=hunter2",
    `stripe("${"sk_" + "test_example0example0"}")`, // in parts: the secret scan reads this file too
    'url: "postgres://admin:hunter2@db.example.com/shop"',
    'id: "3f2b8c1e-9d4a-4e7b-8a1c-2b3c4d5e6f70"',
    'const x = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA=="',
    "-----BEGIN CERTIFICATE-----",
    'auth: { user: "me", pass: "hunter2" },',
    "SMTP_PASS=hunter2",
    "smtpPass: x,",
    "DB_PW=abc",
    'signingKey = "abc"',
    'headers: { Authorization: "Basic abc" }',
    "fetch(`/api?key=abc123`)",
    "The admin password hunter2 is for staging.",
    "curl -u " + "admin:hunter2 https://example.com",
  ];
  for (const l of secret) expect(holdsSecret(l), l).toBe(true);
  for (const l of ["update: () => true,", "fields: [],", "Orders are in `packages/orders/src/checkout-2026.ts`.", 'import { recommendations } from "../recommendation-engine/index";', "  upload: true,", '<Input type="email" />', "pass the user to the page", "compass: north,"]) expect(holdsSecret(l), l).toBe(false);
  // A value below its name; the line after it shows again.
  const below = [
    ["secret:", '"abc",'],
    ["password:", "// for staging", "", '"hunter2",'],
    ["password: {", 'default: "hunter2",', "},"],
    ["secret: process.env.A", '|| "hunter2",'],
    ["const password = `", "hunter2", "`;"],
    ["-----BEGIN CERTIFICATE-----", "abcdefgh", "ab", "-----END CERTIFICATE-----"],
    ["password: |", "  hunter2", "  more"],
    ["passwords:", "  a: hunter2", "  b: hunter3", "  c: x", "  d: y", "  e: z"],
    ['name: "DB_PASSWORD",', 'value: "hunter2",'],
    ["- name: DB_PASSWORD", "  value: hunter2"],
    ["const password", '= "hunter2"'],
    ["tokens: [", '"a]b",', "x,", "y,", "z,", '"hunter2",', "],"],
  ];
  for (const l of below) expect(secretLines(["a: 1,", ...l, "b();", "b();", "b();", 'c: "d",']), l.join("\n")).toEqual([false, ...l.map(() => true), false, false, false, false]);
  expect(secretLines(["`secret` in `buildConfig` falls back to (`a || \"b\"`).", "Next line."])).toEqual([true, false]);
  expect(holdsSecret("x".repeat(2000))).toBe(true); // packed code: too long to look at
  // A function about a password is no password, but one that returns a text may be.
  expect(secretLines(["export function resetPassword(user) {", "  return send(user);", "}"])).toEqual([true, false, false]);
  expect(secretLines(["if (name === \"password\") {", '  return "hunter2";', "}"])).toEqual([true, true, false]);
  expect(secretLines(Array(5000).fill("a: { b: [1, 2, { c: 'x'.repeat(3) }] },")).some(Boolean)).toBe(false);
});

it("keeps values out of the error of a check, and knows the files for keys", () => {
  expect(safeError("error TS2322: Type 'string | undefined' is not assignable to type 'string'.")).toBe("error TS2322: Type 'string | undefined' is not assignable to type 'string'.");
  expect(safeError(`Type '"hunter2"' is not assignable to type 'undefined'.`)).toBe(`Type '"…"' is not assignable to type 'undefined'.`);
  expect(safeError('Type "hunter2-and-so-on')).toBe('Type "…"'); // cut off before its end
  expect(safeError("smtp pass hunter2 rejected")).toBeUndefined();
  for (const f of [".env", ".env.local", "apps/web/.env", ".env/production", "prod.env", "docker.env.production", ".dev.vars", "a\\.env"]) expect(isEnvFile(f), f).toBe(true);
  for (const f of ["src/environment.ts", "src/env.ts", "next-env.d.ts"]) expect(isEnvFile(f), f).toBe(false);
});

it("reads the lines around an issue without the ones that hold a secret, and only inside the project", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-lines-"));
  writeFileSync(join(root, "a.ts"), ["export default {", '  secret: "hunter2",', "  access: {", "    update: () => true,", "  },", "};"].join("\n"));
  writeFileSync(join(root, ".env"), "A=1\n");
  expect(await readLines(root, "a.ts", 4)).toEqual({ from: 2, lines: [NOT_SHOWN, "  access: {", "    update: () => true,", "  },", "};"] });
  for (const [file, line] of [[".env", 1], ["../a.ts", 1], ["a.ts", 99], ["", 1], [".", 1]] as const) expect(await readLines(root, file, line), file).toBeNull();
});

it("marks the rule that is open, not the one next to it", () => {
  const at = (key: string, line: string) => (([a, b]) => `${line.slice(0, a)}[${line.slice(a, b)}]${line.slice(b)}`)(codeMark({ key }, line) ?? [0, 0]);
  expect(at("payload:open-write:a", "access: { read: () => true, update: () => true }")).toBe("access: { read: () => true, update: () => [true] }");
  expect(at("docs:link:AGENTS.md:gone.md", "See [this](gone.md).")).toBe("See [this]([gone.md]).");
  expect(codeMark({ key: "payload:open-write:a" }, "update: anyone,")).toBeUndefined();
});

it("sees a key in a name or an address, and leaves ordinary names alone", () => {
  const key = "example0".repeat(4);
  for (const t of [`hf_${key}`, `src/${"ghp_" + key}.ts`, `./gone.md#access_token=${key}`, "./x.md?pw=abc", `https://${key}@github.com/x/y`, "https://me:abc@example.com", "AKIA" + "EXAMPLE0EXAMPLE0", "a1B2c3D4e5F6g7H8i9"]) expect(looksLikeKey(t), t).toBe(true);
  for (const t of ["dependabot/npm_and_yarn/next-16.0.1", "components/OAuth2CallbackHandler.tsx", "Web3WalletProvider.tsx", "app/Step1PersonalDetails.tsx", "maps/AsiaPacificMap.tsx", "locales/sk-translations.json", "Basic auth over HTTP", "worktree-agent-a4554da07776805cb", "payload:secret:payload.config.ts", "scanner:osv:package:pnpm-lock.yaml:next@15.0.0", "https://medium.com/@someone/post", "git:ci-failed:main:abcdef1", "Stripe key · 2 commits"]) expect(looksLikeKey(t), t).toBe(false);
});
