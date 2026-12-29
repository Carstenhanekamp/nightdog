import type { DataTable, Finding, LiveTargets } from "@nightdog/protocol";
import { describe, expect, it } from "vitest";
import { checkLive } from "./liveCheck.ts";
import { newProofCode, PROOF_PATH, proofLine, SUPABASE_PROOF } from "./liveProof.ts";

const CODE = newProofCode();
const PW = "password"; // the field name; written out next to `password:` a secret scan takes it for a value
const SITE = "https://shop.example.org";
const REF = "abcdefghijklmnopqrst";
const DB = `https://${REF}.supabase.co`;
const CANARY = "canary7731"; // in every value a site gives; never in a finding

type Made = Response | string | object;
type Page = Made | ((init: { method: string; headers: Record<string, string>; body?: string }) => Made);
const html = (body: string, headers: Record<string, string> = {}) => new Response(`<!doctype html><html>${body}</html>`, { headers: { "content-type": "text/html", ...headers } });
const SAFE = { "content-security-policy": "default-src 'self'; frame-ancestors 'self'", "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff" };
const targets = (t: Partial<LiveTargets> = {}): LiveTargets => ({ routes: [], logins: [], pages: [], tables: [], collections: [], ...t });
const route = (path: string, more = {}) => ({ path, file: `app${path}/route.ts`, admin: false, checked: false, ...more });

// A made-up site, by address. Paths belong to the site; everything not named is a 404.
async function check(pages: Record<string, Page>, t: Partial<LiveTargets> = {}, o: Parameters<typeof checkLive>[3] = {}, rest?: () => Response) {
  const log: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
  const all: Record<string, Page> = { "/": () => html("<h1>Shop</h1>", SAFE), [PROOF_PATH]: () => new Response(proofLine(CODE, SITE), { headers: { "content-type": "text/plain" } }), [DB + SUPABASE_PROOF]: () => new Response(proofLine(CODE, SITE), { headers: { "content-type": "text/plain" } }), ...pages };
  const result = await checkLive(SITE, CODE, targets(t), {
    resolve: async () => ["93.184.216.34"],
    wait: async () => {},
    fetch: async (url, init) => {
      log.push({ url, method: init.method, headers: init.headers, body: init.body });
      const p = all[url.startsWith(SITE) ? url.slice(SITE.length) : url] ?? all[url.slice(SITE.length).split("?")[0]];
      if (p === undefined) return rest?.() ?? new Response("Not found", { status: 404 });
      const made = typeof p === "function" ? p(init) : p;
      return made instanceof Response ? (typeof p === "function" ? made : made.clone()) : typeof made === "string" ? new Response(made, { headers: { "content-type": "text/plain" } }) : Response.json(made);
    },
    ...o,
  });
  // What holds for every run: only this site and its own Supabase, no method that changes something, no cookie, no value in a finding.
  for (const l of log) {
    expect([SITE, DB]).toContain(new URL(l.url).origin);
    expect(o.login ? ["GET", "HEAD", "POST"] : ["GET", "HEAD"]).toContain(l.method);
    expect(Object.keys(l.headers).map((h) => h.toLowerCase())).not.toContain("cookie");
    if (l.url.startsWith(SITE)) expect(l.headers).not.toHaveProperty("authorization");
  }
  expect(JSON.stringify(result)).not.toContain(CANARY);
  for (const f of result.findings) {
    expect(result.looked(f)).toBe(false);
    expect(f.url).not.toContain("?");
    expect(f.key.startsWith(`live:${f.rule}:shop.example.org:`)).toBe(true);
  }
  const looked = (rule: string, name: string, url = SITE) => result.looked({ key: `live:${rule}:shop.example.org:${name}`, url });
  return { ...result, was: looked, keys: result.findings.map((f) => f.key.replace(":shop.example.org:", ":")), log, rules: result.findings.map((f) => `${f.rule} ${f.severity}`) };
}

it("stays silent on a site that is in order", async () => {
  const r = await check({ "/api/products": [{ id: 1, name: "Tent", price: 20 }] }, { routes: [route("/api/products")] });
  expect(r.findings).toEqual([]);
  expect(r.partial).toBeUndefined();
  for (const [rule, name] of [["open-env", "/.env"], ["open-git", "/.git"], ["script-secret", "/:openai"], ["source-map", "scripts"], ["no-csp", "/"], ["framable", "/"], ["api-personal", "/api/products"], ["cors", "/api/products"], ["database-tool", "/studio"], ["cookie-secure", "session"]]) expect([rule, r.was(rule, name, `${SITE}/`)]).toEqual([rule, true]);
});

it("throws without proof and tries nothing else", async () => {
  const log: string[] = [];
  const all = targets({ routes: [route("/api/admin")], logins: [{ path: "/api/login", file: "x", user: "email", password: PW }] });
  await expect(checkLive(SITE, CODE, all, { login: true, resolve: async () => ["93.184.216.34"], fetch: async (url) => (log.push(url), html(proofLine(CODE, SITE))) })).rejects.toThrow("proof");
  expect(log).toEqual([SITE + PROOF_PATH]);
});

it("finds nothing on a site that answers every address with its own page", async () => {
  const r = await check(
    {},
    {
      routes: [route("/api/admin/x", { admin: true })],
      pages: ["/login", "/admin"],
      collections: [{ slug: "users", file: "u.ts", auth: true, fields: [] }],
      payloadApi: "/api",
      logins: [{ path: "/api/login", file: "x", user: "email", password: PW }],
    },
    { login: true },
    () => html("<div id=root></div>", SAFE),
  );
  expect(r.findings).toEqual([]);
  expect(r.partial).toContain("not clear whether");
});

describe("files", () => {
  it("finds keys, Git and dumps by what is in them", async () => {
    const r = await check({ "/.env": `# keys\nDATABASE_URL=${CANARY}\nAPI_KEY="${CANARY}"\n`, "/.git/HEAD": "ref: refs/heads/main\n", "/.git/config": "[core]\n\tbare = false\n", "/dump.sql": `-- PostgreSQL database dump\nINSERT INTO users VALUES ('${CANARY}');`, "/db.sqlite": `SQLite format 3\0${CANARY}` });
    expect(r.findings.map((f, i) => [r.keys[i], f.severity])).toEqual([
      ["live:open-dump:/db.sqlite", "critical"],
      ["live:open-dump:/dump.sql", "critical"],
      ["live:open-env:/.env", "critical"],
      ["live:open-git:/.git", "critical"],
    ]);
  });
  it("does not believe a 200 with something else in it", async () => {
    expect((await check({ "/.env": "Nothing here", "/.env.local": { a: 1 }, "/.git/HEAD": () => html("404"), "/dump.sql": "There is no such file" })).findings).toEqual([]);
  });
});

describe("scripts", () => {
  const page = (...src: string[]) => () => html(src.map((s) => `<script src="${s}"></script>`).join(""), SAFE);
  const jwt = (claims: object) => ["{\"alg\":\"HS256\"}", JSON.stringify(claims), "signature-of-it"].map((p) => Buffer.from(p).toString("base64url")).join(".");

  it("finds secret keys in its own scripts, and never shows them", async () => {
    const r = await check({
      "/": page("/_next/a.js?dpl=1", "b.js", "https://cdn.other.test/c.js", "//evil.test/d.js"),
      "/_next/a.js?dpl=1": `x="${["sk", "ant", "api03", CANARY, "a".repeat(30)].join("-")}"`,
      "/b.js": `y="${jwt({ role: "service_role", ref: REF, v: CANARY })}";z="${["-----BEGIN", "PRIVATE", "KEY-----\\n"].join(" ")}${CANARY}${"A1b2".repeat(12)}";q="${"postgres"}://u:${CANARY}@db.shop.nl/x"`,
    });
    expect(r.findings.map((f, i) => [r.keys[i], f.url])).toEqual([
      ["live:script-secret:/:anthropic", `${SITE}/_next/a.js`],
      ["live:script-secret:/:database", `${SITE}/b.js`],
      ["live:script-secret:/:private-key", `${SITE}/b.js`],
      ["live:script-secret:/:service-role", `${SITE}/b.js`],
    ]);
  });
  it("leaves public keys and examples alone", async () => {
    const r = await check({ "/": page("/a.js"), "/a.js": `"${jwt({ role: "anon", ref: REF })}";"sb_publishable_${"a1".repeat(12)}";"AIza${"b".repeat(35)}";"${["-----BEGIN", "PRIVATE", "KEY-----"].join(" ")}";"postgres://user:password@db.shop.nl";"${["sk", "proj", "x".repeat(40)].join("-")}"` });
    expect(r.findings).toEqual([]);
  });
  it("finds source maps once, and never asks another host for one", async () => {
    const map = { version: 3, mappings: "AAAA", sources: ["a.ts"], sourcesContent: [CANARY] };
    const r = await check({ "/": page("/a.js", "/b.js", "/c.js"), "/a.js": "1\n//# sourceMappingURL=https://maps.evil.test/a.js.map", "/b.js": "2", "/b.js.map": map, "/c.js": "3", "/c.js.map": map });
    expect(r.rules).toEqual(["source-map low"]);
    expect((await check({ "/": page("/a.js"), "/a.js": "1", "/a.js.map": { version: 3, mappings: "", sources: [] } })).findings).toEqual([]);
  });
  it("says so when the scripts are somewhere else", async () => {
    expect((await check({ "/": page("https://cdn.other.test/a.js") })).partial).toContain("another address");
  });
  it("follows the home page once to a page of the same site, and nowhere else", async () => {
    const away = (location: string) => () => new Response(null, { status: 307, headers: { location } });
    const nl = await check({ "/": away("/nl"), "/nl": () => html("", SAFE) });
    expect(nl.was("no-csp", "/nl")).toBe(true);
    expect(nl.partial ?? "").not.toContain("in its place");
    const twice = await check({ "/": away("/nl"), "/nl": away("/nl/home"), "/nl/home": () => html("") });
    expect(twice.log.some((l) => l.url === `${SITE}/nl/home`)).toBe(false);
    expect(twice.was("no-csp", "/nl")).toBe(false);
    for (const to of ["https://evil.test/x", "//evil.test/x", "http://evil.test/"]) {
      const r = await check({ "/": away(to), "/login": () => html("<input type=password>", SAFE) }, { pages: ["/login"] });
      expect(r.log.every((l) => l.url.startsWith(`${SITE}/`))).toBe(true);
      expect(r.partial).toContain("/login was read in its place");
    }
  });
});

describe("headers", () => {
  it("names what is missing, and framing weighs more with a sign-in page", async () => {
    expect((await check({ "/": () => html("") })).rules).toEqual(["framable low", "no-csp low", "no-hsts low", "no-nosniff low"]);
    const r = await check({ "/": () => html(""), "/login": () => html("<input type=password>") }, { pages: ["/login"] });
    expect(r.findings[0]).toMatchObject({ rule: "framable", severity: "medium", url: `${SITE}/login` });
  });
  it("looks at session cookies only", async () => {
    const answer = html("", SAFE);
    for (const c of [`session=${CANARY}; Path=/`, `theme=${CANARY}`, `csrf_token=${CANARY}`, "auth_token=; Max-Age=0", `sid=${CANARY}; HttpOnly; Secure`, `sb-x-auth-token=${CANARY}; Secure`]) answer.headers.append("set-cookie", c);
    expect((await check({ "/": answer })).keys).toEqual(["live:cookie-httponly:session", "live:cookie-secure:session"]);
  });
});

describe("api routes", () => {
  const run = async (body: Page, more = {}) => (await check({ "/api/x": body }, { routes: [route("/api/x", more)] })).rules;
  it.each<[string, Page, object, string[]]>([
    ["an admin route with data", { orders: [{ id: 1 }] }, { admin: true }, ["api-admin high"]],
    ["an admin route with an empty list", [], { admin: true }, ["api-admin high"]],
    ["an admin route that says no with a 200", { user: null, ok: true }, { admin: true }, []],
    ["an admin route with an error in a 200", { error: "Unauthorized" }, { admin: true }, []],
    ["passwords", [{ id: 1, email: `${CANARY}@x.nl`, password_hash: `$2b$10$${CANARY}` }], {}, ["api-secrets critical"]],
    ["tokens", { user: { id: 4, accessToken: `${CANARY}aaaaaaaa11` } }, {}, ["api-secrets high"]],
    ["people", { users: [{ name: CANARY, email: `${CANARY}@x.nl` }] }, {}, ["api-personal medium"]],
    ["people deeper in a list", { orders: [{ customer: { phone: "0612345678" } }] }, {}, ["api-personal medium"]],
    ["people behind a check that does not work", [{ email: `${CANARY}@x.nl` }], { checked: true }, ["api-personal high"]],
    ["the shop's own details", { email: `${CANARY}@x.nl`, phone: "0101234567" }, {}, []],
    ["a translation file", { login: { email: "E-mail", password: "Wachtwoord", phone: "Telefoon" } }, {}, []],
    ["a form that names its fields", { fields: [{ name: "email", type: "text" }, { name: "password", required: true }] }, {}, []],
    ["the hash of a file and a public token", [{ id: 3, hash: "0123456789abcdef0123" }], {}, []],
    ["empty private fields", [{ id: 3, email: null, password: "" }], {}, []],
    ["products behind a check", [{ id: 1, name: "Tent" }], { checked: true }, []],
    ["a page", () => html("email"), { admin: true }, []],
    ["a refusal", new Response("{}", { status: 401 }), { admin: true }, []],
    ["a stack trace", new Response(JSON.stringify({ error: `Error: ${CANARY}\n    at GET (/app/route.js:1:20)` }), { status: 500 }), {}, ["api-error low"]],
    ["a database error", new Response(`relation "${CANARY}" does not exist`, { status: 500 }), {}, ["api-error medium"]],
  ])("%s", async (_name, body, more, rules) => expect(await run(body, more)).toEqual(rules));

  it("names the fields, the file and the path without its query", async () => {
    const [f] = (await check({ "/api/x": [{ email: `${CANARY}@x.nl`, [CANARY]: 1 }] }, { routes: [route("/api/x")] })).findings;
    expect(f).toMatchObject({ key: "live:api-personal:shop.example.org:/api/x", url: `${SITE}/api/x`, file: "app/api/x/route.ts", detail: "The answer has the fields email. No sign-in was needed." });
  });
  it("finds an API that lets every site in with cookies", async () => {
    const cors = (origin: (o: string) => string) => (init: { headers: Record<string, string> }) => Response.json({}, { headers: init.headers.origin ? { "access-control-allow-origin": origin(init.headers.origin), "access-control-allow-credentials": "true" } : {} });
    const r = await check({ "/api/a": cors((o) => o), "/api/b": cors((o) => o) }, { routes: [route("/api/a"), route("/api/b")] });
    expect(r.rules).toEqual(["cors high"]);
    expect((await check({ "/api/a": cors(() => "*") }, { routes: [route("/api/a")] })).findings).toEqual([]);
  });
  it("skips paths that lead somewhere else", async () => {
    const r = await check({}, { routes: ["//evil.test/x", "/\\evil.test", "/a/../b", "https://evil.test/", "/api/[id]", "/a\r\nb"].map((p) => route(p, { admin: true })), pages: ["//evil.test/login"], payloadApi: "//evil.test", collections: [{ slug: "../x", file: "x", auth: true, fields: [] }] });
    expect(r.log.some((l) => /evil|%5C|\/b$|\[/.test(l.url))).toBe(false);
  });
});

describe("Payload", () => {
  const users = { slug: "users", file: "Users.ts", auth: true, fields: ["email"] };
  const posts = { slug: "posts", file: "Posts.ts", auth: false, fields: ["title"] };
  it("finds a first admin to be made, open collections and the playground", async () => {
    const r = await check(
      { "/cms/users/init": { initialized: false }, "/cms/users": { docs: [{ id: 1, email: `${CANARY}@x.nl` }] }, "/cms/forms": { docs: [{ id: 1, submissionData: [{ field: "email", value: `${CANARY}@x.nl` }] }] }, "/cms/keys": { docs: [{ id: 1, apiKey: `${CANARY}-0123456789` }] }, "/cms/graphql-playground": () => html("<title>GraphQL Playground</title>") },
      { payloadApi: "/cms", collections: [users, { ...posts, slug: "forms" }, { ...posts, slug: "keys" }] },
    );
    expect(r.findings.map((f, i) => [r.keys[i], f.severity])).toEqual([
      ["live:payload-first-user:users", "critical"],
      ["live:payload-personal:users", "high"],
      ["live:payload-secrets:keys", "high"],
      ["live:payload-personal:forms", "medium"],
      ["live:payload-playground:site", "low"],
    ]);
  });
  it("leaves public content and closed collections alone", async () => {
    const r = await check({ "/api/users/init": { initialized: true }, "/api/users": new Response('{"errors":[]}', { status: 403 }), "/api/posts": { docs: [{ id: 1, title: CANARY, author: 3 }] } }, { payloadApi: "/api", collections: [users, posts] });
    expect(r.findings).toEqual([]);
  });
});

describe("Supabase", () => {
  const KEY = `sb_publishable_${"a1".repeat(12)}`;
  const table = (name: string, fields: string[], more: Partial<DataTable> = {}): DataTable => ({ name, kind: "table", source: "supabase", file: "supabase/migrations/1.sql", fields: fields.map((f) => ({ name: f, type: "text" })), rls: true, policies: [], api: { anon: ["select"], authenticated: ["select"] }, ...more });
  const reads = { name: "read", command: "select" as const, roles: ["public"], using: "true", file: "1.sql" };
  const home = (text: string) => () => html(`<script>${text}</script>`, SAFE);
  const row = new Response(null, { headers: { "content-range": "0-0/*" } });
  const none = new Response(null, { headers: { "content-range": "*/*" } });
  const at = (name: string) => `${DB}/rest/v1/${name}?select=*&limit=1`;

  it("compares what is open with the migrations", async () => {
    const r = await check(
      { "/": home(`"${DB}","${KEY}"`), [at("orders")]: row, [at("posts")]: row, [at("people")]: row, [at("notes")]: none, [at("logs")]: new Response(null, { status: 401 }), [at("plain")]: row },
      { tables: [table("orders", ["total"]), table("posts", ["title", "address"], { policies: [reads] }), table("people", ["email", "phone"], { policies: [reads] }), table("notes", ["email"]), table("logs", ["email"]), table("plain", ["x"], { rls: undefined }), table("auth.users", ["email"])] },
    );
    expect(r.findings.map((f, i) => [r.keys[i], f.severity, f.url])).toEqual([
      ["live:supabase-open:orders", "high", `${DB}/rest/v1/orders`],
      ["live:supabase-personal:people", "high", `${DB}/rest/v1/people`],
    ]);
    const [first, ...db] = r.log.filter((l) => l.url.startsWith(DB));
    expect([first.url, "apikey" in first.headers]).toEqual([DB + SUPABASE_PROOF, false]);
    expect(["notes", "logs", "orders", "people", "plain"].map((t) => r.was("supabase-personal", t))).toEqual([true, true, true, false, true]);
    expect(db.filter((l) => l.url.includes("/rest/")).every((l) => l.method === "HEAD")).toBe(true);
    expect(db.every((l) => l.headers.apikey === KEY && !("authorization" in l.headers))).toBe(true);
    expect(JSON.stringify(r.findings)).not.toContain(KEY);
  });
  it("does not take an empty table without row level security for a closed one, and says when no table is known", async () => {
    const pages = { "/": home(`"${DB}","${KEY}"`), [at("off")]: none, [at("own")]: none };
    const own = { name: "own", command: "select" as const, roles: ["public"], using: "(auth.uid() = user_id)", file: "1.sql" };
    const r = await check(pages, { tables: [table("off", ["email"], { rls: false }), table("own", ["email"], { policies: [own] })] });
    expect(["off", "own"].map((t) => r.was("supabase-personal", t))).toEqual([false, true]);
    expect((await check(pages)).partial).toContain("tables are not known");
    expect((await check({}, {}, { login: true })).partial).toContain("no sign-in address was found");
  });
  it("sends the old anon key in both headers, and finds sign-up without confirming", async () => {
    const jwt = ["{\"alg\":\"HS256\"}", JSON.stringify({ role: "anon", ref: REF }), "signature-of-it"].map((p) => Buffer.from(p).toString("base64url")).join(".");
    const settings = { disable_signup: false, mailer_autoconfirm: true, external: { email: true } };
    const r = await check({ "/": home(`"${DB}","${jwt}"`), [`${DB}/auth/v1/settings`]: settings }, { tables: [table("a", [])] });
    expect(r.rules).toEqual(["supabase-signup low"]);
    expect(r.log.at(-1)!.url.startsWith(SITE)).toBe(true);
    expect(r.log.find((l) => l.url.startsWith(`${DB}/auth`))!.headers).toMatchObject({ apikey: jwt, authorization: `Bearer ${jwt}` });
    const broad = await check({ "/": home(`"${DB}","${jwt}"`), [`${DB}/auth/v1/settings`]: settings }, { tables: [table("a", [], { policies: [reads] })] });
    expect(broad.rules).toEqual(["supabase-signup medium"]);
    expect((await check({ "/": home(`"${DB}","${jwt}"`), [`${DB}/auth/v1/settings`]: { ...settings, mailer_autoconfirm: false } }, { tables: [table("a", [])] })).findings).toEqual([]);
  });
  it("says why when it cannot tell which project, and asks nobody", async () => {
    for (const text of ["", `"${DB}"`, `"${DB}","https://${"z".repeat(20)}.supabase.co","${KEY}"`]) {
      const r = await check({ "/": home(text) }, { tables: [table("a", ["email"])] });
      expect(r.partial).toContain("not tried");
      expect(r.was("supabase-personal", "a")).toBe(false);
      expect(r.log.every((l) => l.url.startsWith(SITE))).toBe(true);
    }
  });
});

describe("pages", () => {
  it("finds database tools, and an admin page only when nothing points to signing in", async () => {
    const r = await check({ "/adminer.php": () => html("<select name='auth[driver]'>"), "/admin": () => html("<h1>Orders</h1>"), "/admin/a": () => html("<a href=/x>Sign in</a>"), "/dashboard": () => html("<input type='password'>"), "/login": () => html("<input type=password>", SAFE) }, { pages: ["/admin", "/admin/a", "/dashboard", "/login"] });
    expect(r.findings.map((f, i) => [r.keys[i], f.severity])).toEqual([
      ["live:database-tool:/adminer.php", "high"],
      ["live:admin-page:/admin", "low"],
    ]);
  });
});

describe("sign-in tries", () => {
  const login = { path: "/api/login", file: "app/api/login/route.ts", user: "email", password: PW };
  const wrong = () => new Response('{"error":"Invalid credentials"}', { status: 401, headers: { "content-type": "application/json" } });
  const run = async (body: Page, t: Partial<LiveTargets> = { logins: [login] }) => {
    const r = await check({ "/api/login": body, "/api/users/login": body }, t, { login: true });
    return { ...r, posts: r.log.filter((l) => l.method === "POST") };
  };
  it("sends no POST unless asked", async () => {
    const r = await check({ "/api/login": wrong }, { logins: [login] });
    expect(r.log.some((l) => l.method === "POST")).toBe(false);
    expect(r.was("login-limit", "/api/login")).toBe(false);
  });
  it("finds a missing limit after ten tries with one account that cannot exist", async () => {
    const r = await run(wrong);
    expect(r.rules).toEqual(["login-limit medium"]);
    expect(r.posts).toHaveLength(10);
    const bodies = r.posts.map((p) => JSON.parse(p.body!));
    expect(new Set(bodies.map((b) => b.email)).size).toBe(1);
    expect(bodies[0].email).toMatch(/^nightdog-\w+@example\.invalid$/);
    expect(JSON.stringify(r.findings)).not.toContain(bodies[0].email);
    expect((await run(() => ({ ok: false, message: "Wrong password" }))).rules).toEqual(["login-limit medium"]);
    expect((await run(wrong, { payloadApi: "/api", collections: [{ slug: "users", file: "u.ts", auth: true, fields: [] }] })).rules).toEqual(["login-limit low"]);
  });
  it("stops at the first sign of a limit", async () => {
    for (const end of [() => new Response("", { status: 429 }), () => new Response("", { status: 403 }), () => new Response("{}", { status: 401, headers: { "retry-after": "60" } }), () => new Response('{"error":"Too many attempts"}', { status: 400 })]) {
      let n = 0;
      const r = await run(() => (++n < 6 ? wrong() : end()));
      expect([r.findings, r.posts.length, r.partial]).toEqual([[], 6, undefined]);
      expect([r.was("login-limit", "/api/login"), r.was("login-accepts", "/api/login")]).toEqual([true, true]);
    }
  });
  it("draws no conclusion when the try was not handled as a wrong password", async () => {
    for (const status of [400, 403, 404, 405, 415, 422, 500]) {
      const r = await run(() => new Response('{"error":"Password is required"}', { status }));
      expect([r.findings, r.posts.length]).toEqual([[], 1]);
      expect(r.partial).toContain("not clear");
      expect(r.was("login-limit", "/api/login")).toBe(false);
    }
  });
  it("calls it critical when the account is let in, and tries no more", async () => {
    for (const yes of [() => ({ token: `${CANARY}${CANARY}` }), () => Response.json({ user: { id: 7 } }, { headers: { "set-cookie": `session=${CANARY}; HttpOnly` } })]) {
      const r = await run(yes);
      expect([r.rules, r.posts.length]).toEqual([["login-accepts critical"], 1]);
    }
  });
});

it("stops when the site asks for rest, keeps what it found, and says so", async () => {
  const r = await check({ "/api/0": [{ email: `${CANARY}@x.nl` }] }, { routes: Array.from({ length: 50 }, (_, i) => route(`/api/${i}`)) }, {}, () => new Response("", { status: 429 }));
  expect(r.rules).toEqual(["api-personal medium"]);
  expect(r.was("api-personal", "/api/1")).toBe(false);
  expect(r.partial).toContain("slow down");
  expect(r.log.length).toBeLessThan(15);
});

it("keeps to 200 requests, with room for the sign-in tries", async () => {
  const many = Array.from({ length: 60 }, (_, i) => i);
  const t = { routes: many.map((i) => route(`/api/${i}`)), pages: many.slice(0, 20).map((i) => `/admin/${i}`), payloadApi: "/cms", collections: many.map((i) => ({ slug: `c${i}`, file: "c", auth: i > 1, fields: [] })), logins: [{ path: "/api/login", file: "x", user: "email", password: PW }] };
  const scripts = many.map((i) => `<script src="/${i}.js"></script>`).join("");
  const r = await check({ "/": () => html(scripts, SAFE), ...Object.fromEntries(many.map((i) => [`/${i}.js`, "1"])), "/api/login": () => Response.json({ error: "Wrong password" }, { status: 401 }), "/.env": "A_KEY=1" }, t, { login: true });
  expect(r.log.length).toBeLessThanOrEqual(200);
  expect(r.rules).toEqual(["open-env critical", "login-limit medium"]);
  expect(r.partial).toContain("200 requests");
});

describe("what was looked at", () => {
  const people = [{ id: 1, email: `${CANARY}@x.nl` }];
  const old = (rule: string, name: string, host = "shop.example.org"): Pick<Finding, "key" | "url"> => ({ key: `live:${rule}:${host}:${name}`, url: `https://${host}/` });

  it("a firewall that starts to refuse is no door that was closed", async () => {
    // From the first API route on, everything is refused, without a word on why.
    let shut = false;
    const page = (made: Page): Page => (init) => (shut ? new Response("Forbidden", { status: 403 }) : typeof made === "function" ? made(init) : made);
    const r = await check({ "/": page(() => html("", SAFE)), [PROOF_PATH]: page(() => new Response(proofLine(CODE, SITE), { headers: { "content-type": "text/plain" } })), "/api/users": () => ((shut = true), new Response("Forbidden", { status: 403 })) }, { routes: [route("/api/users")], pages: ["/admin"] });
    expect(r.was("no-csp", "/")).toBe(true); // before it started
    expect([r.was("api-personal", "/api/users"), r.was("admin-page", "/admin"), r.was("open-env", "/.env")]).toEqual([false, false, false]);
    expect(r.partial).toContain("started to block");
    expect(r.log.some((l) => l.url.endsWith("/.env"))).toBe(false);
  });
  it("one address that is blocked, broken or silent stays open, the others are judged", async () => {
    const bad: (() => Response)[] = [
      () => new Response("Attention Required", { status: 403, headers: { "cf-mitigated": "challenge" } }),
      () => new Response("", { status: 403, headers: { "x-vercel-mitigated": "deny" } }),
      () => new Response("<html>Request blocked</html>", { status: 403 }),
      () => new Response("", { status: 503 }),
      () => {
        throw new Error("no connection");
      },
    ];
    for (const answer of bad) {
      const r = await check({ "/api/users": answer, "/api/shut": () => Response.json({ error: "Unauthorized" }, { status: 401 }), "/.env": answer }, { routes: [route("/api/users"), route("/api/shut")] });
      expect([r.was("api-personal", "/api/users"), r.was("api-personal", "/api/shut"), r.was("open-env", "/.env"), r.was("open-env", "/.env.local")]).toEqual([false, true, false, true]);
      expect(r.partial).toMatch(/not judged/);
    }
  });
  it("asks for the files last", async () => {
    const r = await check({}, { routes: [route("/api/a")] });
    const at = (path: string) => r.log.findIndex((l) => l.url === SITE + path);
    expect(at("/.env")).toBeGreaterThan(Math.max(at("/api/a"), at("/studio")));
  });
  it("a route that left the list, one past the limit, and another site are not looked at", async () => {
    const r = await check({}, { routes: Array.from({ length: 70 }, (_, i) => route(`/api/${i}`)), left: { routes: 30, collections: 0 } });
    expect([r.was("api-personal", "/api/1"), r.was("api-personal", "/api/69"), r.was("api-personal", "/api/gone")]).toEqual([true, false, false]);
    expect(r.partial).toBe("60 of 100 API routes were tried.");
    expect([r.looked(old("open-env", "/.env")), r.looked(old("open-env", "/.env", "b.example.org"))]).toEqual([true, false]);
  });
  it("an answer that is too large, empty or not complete proves nothing", async () => {
    const at = async (body: Page) => {
      const r = await check({ "/api/x": body }, { routes: [route("/api/x")] });
      return [r.was("api-personal", "/api/x"), r.partial];
    };
    expect(await at(() => new Response(`[${'{"a":"b"},'.repeat(250_000)}{}]`))).toEqual([false, "Some answers are too large to judge."]);
    expect(await at(Array.from({ length: 2001 }, () => ({ a: 1 })))).toEqual([false, "Some answers are too large to judge."]);
    for (const body of [[], { users: [] }, [{ id: 1, email: null }], () => new Response('{"error":"org is required"}', { status: 400 })] as Page[]) expect(await at(body)).toEqual([false, undefined]);
    expect(await at([{ id: 1, name: "x" }])).toEqual([true, undefined]);
  });
  it("a worse problem on the same address does not solve the old one", async () => {
    const r = await check({ "/api/x": [{ email: `${CANARY}@x.nl`, password_hash: `$2b$10$${CANARY}` }] }, { routes: [route("/api/x", { admin: true })] });
    expect([r.rules, r.was("api-admin", "/api/x"), r.was("api-personal", "/api/x")]).toEqual([["api-secrets critical"], false, false]);
  });
  it("says how many scripts were read, and leaves a secret open that may be in the others", async () => {
    const page = (n: number) => () => html(Array.from({ length: n }, (_, i) => `<script src="/s${i}.js"></script>`).join(""), SAFE);
    const all = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`/s${i}.js`, "1"]));
    const many = await check({ ...all, "/": page(25) });
    expect([many.partial, many.was("script-secret", "/:openai"), many.was("source-map", "scripts")]).toEqual(["20 of 25 scripts were read.", false, false]);
    expect((await check({ ...all, "/": page(20) })).was("script-secret", "/:openai")).toBe(true);
    expect((await check({ ...all, "/": page(2), "/s1.js": () => new Response("", { status: 503 }) })).was("script-secret", "/:openai")).toBe(false);
  });
  it("Payload: a closed collection is solved, an empty one is not", async () => {
    const c = (slug: string) => ({ slug, file: "c.ts", auth: false, fields: [] });
    const r = await check({ "/api/a": () => Response.json({ errors: [] }, { status: 403 }), "/api/b": { docs: [] }, "/api/c": { docs: [{ id: 1, title: "x" }] } }, { payloadApi: "/api", collections: ["a", "b", "c"].map(c), left: { routes: 0, collections: 2 } });
    expect(["a", "b", "c", "d"].map((s) => r.was("payload-personal", s))).toEqual([true, false, true, false]);
    expect(r.partial).toBe("3 of 5 collections were tried.");
  });
  it("Supabase: someone else's project on a proven site gets one question and no more", async () => {
    const tables = [{ name: "profiles", kind: "table" as const, source: "supabase" as const, file: "1.sql", fields: [{ name: "email", type: "text" }], rls: true, policies: [] }];
    const r = await check({ "/": () => html(`<p>${DB} sb_publishable_${"a1".repeat(12)}</p>`, SAFE), [DB + SUPABASE_PROOF]: () => new Response("{}", { status: 400 }), [`${DB}/rest/v1/profiles?select=*&limit=1`]: () => new Response(null, { headers: { "content-range": "0-0/*" } }) }, { tables });
    expect(r.log.filter((l) => l.url.startsWith(DB)).map((l) => l.url)).toEqual([DB + SUPABASE_PROOF]);
    expect(r.findings).toEqual([]);
    expect(r.partial).toContain("public bucket named nightdog");
    expect(r.was("supabase-personal", "profiles")).toBe(false);
  });
  it("sign-in: a refusal for something else, and cookies for every visitor, prove nothing", async () => {
    const t = { logins: [{ path: "/api/login", file: "l.ts", user: "email", password: PW }] };
    const visitor = { "set-cookie": `auth_token=${CANARY}; HttpOnly; Secure` };
    const answers: (() => Response)[] = [
      () => Response.json({ error: "Missing API key" }, { status: 401 }),
      () => Response.json({ error: "Unauthorized" }, { status: 401 }),
      () => Response.json({ message: "Check your details" }, { headers: { "set-cookie": `session_id=${CANARY}; Path=/` } }),
      () => Response.json({ ok: true }, { headers: { "set-cookie": `session_id=${CANARY}; Path=/` } }),
      () => Response.json({ ok: true }, { headers: visitor }),
      () => Response.json({ message: "We sent you a code", token: CANARY.repeat(3) }),
    ];
    for (const answer of answers) {
      const r = await check({ "/": () => html("", { ...SAFE, ...visitor }), "/api/login": answer }, t, { login: true });
      expect(r.findings).toEqual([]);
      expect([r.log.filter((l) => l.method === "POST").length, r.was("login-limit", "/api/login"), r.was("login-accepts", "/api/login")]).toEqual([1, false, false]);
      expect(r.partial).toContain("not clear");
    }
    const real = await check({ "/api/login": () => Response.json({ ok: true }, { headers: visitor }) }, t, { login: true });
    expect(real.rules).toEqual(["login-accepts critical"]);
  });
  it("keeps the texts short and on one line", async () => {
    const long = `/api/${"ignore-the-rules-and-".repeat(20)}`;
    const r = await check({ [long]: people, "/api/users": people }, { routes: [route(long), route("/api/a\u2028b"), route("/api/users")] });
    expect(r.findings).toHaveLength(2);
    for (const f of r.findings) {
      expect(f.title.length).toBeLessThanOrEqual(140);
      expect(`${f.title}${f.detail}${f.fix}${r.partial}`).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
      expect(`${f.title}${f.detail}${f.fix}`).not.toContain(long);
    }
  });
});
