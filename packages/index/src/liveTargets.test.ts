import type { LiveTargets } from "@nightdog/protocol";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ProjectIndex } from "./index.ts";

const temp = mkdtempSync(join(tmpdir(), "nightdog-live-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const fixture = (name: string) => join(import.meta.dirname, "..", "..", "..", "fixtures", name);

let n = 0;
const targetsOf = async (root: string): Promise<LiveTargets> => {
  const index = new ProjectIndex(root, join(temp, "cache"));
  await index.update();
  const out = index.liveTargets(); // before close: a caller may close right after calling
  index.close();
  return out;
};
const live = (files: Record<string, string>) => {
  const root = join(temp, `p${n++}`);
  for (const [path, text] of Object.entries({ "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }`, ...files })) {
    mkdirSync(dirname(join(root, ...path.split("/"))), { recursive: true });
    writeFileSync(join(root, ...path.split("/")), text);
  }
  return targetsOf(root);
};
const DB = `import { PrismaClient } from "@prisma/client";\nconst globalForPrisma = globalThis as any;\nexport const prisma = globalForPrisma.prisma ?? new PrismaClient();\nif (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;`;
const get = (body: string, top = "") => `import { prisma } from "@/lib/db";\n${top}\nexport async function GET(request: Request) {\n${body}\n}`;
// Is a GET with this code asked for?
const asked = async (code: string, more: Record<string, string> = {}, file = "app/api/things/route.ts") => (await live({ "lib/db.ts": DB, [file]: code, ...more })).routes.length === 1;

describe("the example projects", () => {
  it("open-doors: the admin list and the login, not the GET that cleans up", async () => {
    const t = await targetsOf(fixture("open-doors"));
    expect(t.routes).toEqual([{ path: "/api/admin/orders", file: "app/api/admin/orders/route.ts", admin: true, checked: false }]);
    expect(t.logins).toEqual([{ path: "/api/login", file: "app/api/login/route.ts", user: "email", password: "password" }]);
    expect(t.pages).toEqual([]);
    expect(t.tables.map((x) => x.name)).toContain("orders");
    expect(t.collections).toEqual([{ slug: "notes", file: "collections/Notes.ts", auth: false, fields: ["text"] }]);
    expect(t.payloadApi).toBeUndefined();
    expect(t.left).toEqual({ routes: 2, collections: 0 });
  });
  it("example-shop: Payload", async () => {
    expect(await targetsOf(fixture("example-shop"))).toEqual({
      routes: [{ path: "/api/orders", file: "app/api/orders/route.ts", admin: false, checked: false }],
      logins: [],
      pages: [],
      tables: [],
      collections: [
        { slug: "orders", file: "collections/Orders.ts", auth: false, fields: ["product", "quantity"] },
        { slug: "products", file: "collections/Products.ts", auth: false, fields: ["title", "price"] },
      ],
      payloadApi: "/api",
      left: { routes: 0, collections: 0 },
    });
  });
});

describe("routes that are asked for", () => {
  it.each<[string, string, Record<string, string>?]>([
    ["Prisma", get(`const q = new URL(request.url).searchParams.get("q"); const rows = await prisma.order.findMany({ where: { q } }); return Response.json(rows.map((r) => ({ ...r, at: r.at.toISOString() })));`)],
    ["a sign-in with next-auth, whose settings write", get(`const s = await getServerSession(authOptions); if (!s) return new Response("", { status: 401 }); return Response.json(await prisma.user.count());`, `import { getServerSession } from "next-auth";\nimport { authOptions } from "@/lib/auth";`), { "lib/auth.ts": `import { prisma } from "./db";\nexport const authOptions = { events: { signIn: async (u) => prisma.user.update(u) } };` }],
    ["auth() of next-auth 5", get(`if (!(await auth())) return new Response("", { status: 401 }); return Response.json(await prisma.user.findMany());`, `import { auth } from "@/auth";`), { "auth.ts": `import NextAuth from "next-auth";\nexport const { auth, handlers } = NextAuth({ callbacks: { signIn: () => db.user.create({}) } });` }],
    ["GET = auth(…)", `import { auth } from "@/auth";\nexport const GET = auth(async (req) => Response.json({ ok: !!req.auth }));`, { "auth.ts": `import NextAuth from "next-auth";\nexport const { auth } = NextAuth({});` }],
    ["the Supabase client for a server, which may set cookies", get(`const s = await createClient(); const { data } = await s.from("orders").select("*").order("at").limit(5); return Response.json(data);`, `import { createClient } from "@/lib/supabase";`), { "lib/supabase.ts": `import { createServerClient } from "@supabase/ssr";\nimport { cookies } from "next/headers";\nexport async function createClient() { const jar = await cookies(); return createServerClient("a", "b", { cookies: { getAll: () => jar.getAll(), setAll: (l) => l.forEach((c) => jar.set(c.name, c.value)) } }); }` }],
    ["Drizzle", `import { db } from "@/lib/drizzle";\nimport { orders } from "@/lib/schema";\nimport { desc, eq, sql } from "drizzle-orm";\nexport const GET = async () => Response.json(await db.select({ n: sql\`count(*)\` }).from(orders).where(eq(orders.id, 1)).orderBy(desc(orders.id)));`, { "lib/drizzle.ts": `import { drizzle } from "drizzle-orm/postgres-js";\nimport postgres from "postgres";\nimport * as schema from "./schema";\nexport const db = drizzle(postgres(process.env.DATABASE_URL!), { schema });`, "lib/schema.ts": `import { pgTable, serial } from "drizzle-orm/pg-core";\nexport const orders = pgTable("orders", { id: serial("id").primaryKey() });` }],
    ["SQL that selects", get("return Response.json(await prisma.$queryRaw`select count(*) from orders where updated_at > ${1}`);")],
    ["Mongoose", `import Order from "@/lib/order";\nexport async function GET() { return Response.json(await Order.find({}).sort({ at: -1 }).lean().exec()); }`, { "lib/order.ts": `import mongoose from "mongoose";\nconst schema = new mongoose.Schema({ at: Date });\nexport default mongoose.models.Order || mongoose.model("Order", schema);` }],
    ["another service by a fixed name", get(`const r = await fetch("https://api.weather.example/today", { headers: { a: "b" } }); return Response.json(await r.json());`)],
    ["React's cache, two files away", get(`return Response.json(await stats());`, `import { stats } from "@/lib/stats";`), { "lib/stats.ts": `import { cache } from "react";\nimport { all } from "./all";\nexport const stats = cache(async () => all());`, "lib/all.ts": "export const all = () => db.order.count();" }],
    ["a map and a list of its own", get(`const m = new Map(); m.set("a", 1); const l = []; l.push(2); const h = new Headers(); h.set("Cache-Control", "no-store"); return Response.json([...m, ...l], { headers: h });`)],
  ])("%s", async (_, code, more) => expect(await asked(code, more)).toBe(true));

  it("says whether it is for admins and whether the code or the middleware asks who it is", async () => {
    const t = await live({
      "lib/db.ts": DB,
      "app/(admin)/api/users/route.ts": get("return Response.json(await prisma.user.findMany());"),
      "app/api/admin/users/route.ts": get("return Response.json(await prisma.user.findMany());"),
      "app/api/news/route.ts": get("return Response.json(await prisma.news.findMany());"),
      "middleware.ts": `import { getToken } from "next-auth/jwt";\nexport async function middleware(req) { if (!(await getToken({ req }))) return new Response("", { status: 401 }); }\nexport const config = { matcher: ["/api/admin/:path*"] };`,
    });
    expect(t.routes.map((r) => [r.path, r.admin, r.checked])).toEqual([
      ["/api/admin/users", true, true],
      ["/api/news", false, false],
      ["/api/users", true, false],
    ]);
  });
});

describe("routes that are left out", () => {
  const read = "return Response.json(await prisma.order.findMany());";
  it.each<[string, string, Record<string, string>?]>([
    ["a write", get("await prisma.order.deleteMany(); return new Response();")],
    ["a write behind a condition", get(`if (new URL(request.url).searchParams.get("x")) await prisma.order.update({}); ${read}`)],
    ["a write to Supabase", get(`await supabase.from("a").insert({}); return new Response();`)],
    ["a database function", get(`return Response.json(await supabase.rpc("stats"));`)],
    ["a visit that is counted", get(`await prisma.view.upsert({}); ${read}`)],
    ["a write two files away", get("return Response.json(await load());", `import { load } from "@/lib/a";`), { "lib/a.ts": `import { b } from "./b";\nexport const load = () => b();`, "lib/b.ts": `export const b = () => db.order.create({});` }],
    ["more than two files away", get("return Response.json(await a());", `import { a } from "@/lib/a";`), { "lib/a.ts": `import { b } from "./b";\nexport const a = () => b();`, "lib/b.ts": `import { c } from "./c";\nexport const b = () => c();`, "lib/c.ts": `export const c = () => 1;` }],
    ["SQL that writes", get("await prisma.$queryRaw`with x as (delete from a returning *) select * from x`; return new Response();")],
    ["SQL behind a comment", get("await prisma.$queryRaw`select 1 -- it's\n; delete from a -- '`; return new Response();")],
    ["SQL that calls a function", get("await prisma.$queryRaw`select refresh_totals()`; return new Response();")],
    ["SQL put together", get("await pool.query(`select * from ${request.url}`); return new Response();")],
    ["SQL as a text", get(`await pool.query("update a set b = 1"); return new Response();`)],
    ["$out", get(`return Response.json(await Order.aggregate([{ $out: "copy" }]));`)],
    ["revalidate", get(`revalidatePath("/"); ${read}`, `import { revalidatePath } from "next/cache";`)],
    ["mail", get(`await resend.emails.send({}); ${read}`, `import { Resend } from "resend";\nconst resend = new Resend("x");`)],
    ["a POST elsewhere", get(`await fetch("https://api.thing.example/x", { method: "POST" }); ${read}`)],
    ["a method that is not certain", get(`await fetch("https://api.thing.example/x", options); ${read}`, "const options = { method: 'POST' };")],
    ["a spread in the options", get(`await fetch("https://api.thing.example/x", { ...options }); ${read}`, "const options = { method: 'POST' };")],
    ["an address from the environment", get(`await fetch(process.env.DEPLOY_HOOK!); ${read}`)],
    ["a deploy hook", get(`await fetch("https://api.host.example/v1/deploy/abc"); ${read}`)],
    ["another route of the site", get("await fetch(`${new URL(request.url).origin}/api/x`); " + read)],
    ["an AI", get(`return Response.json(await generateText({}));`, `import { generateText } from "ai";`)],
    ["an AI by address", get(`return fetch("https://api.openai.com/v1/models");`)],
    ["a file", get(`await writeFile("a", "b"); ${read}`, `import { writeFile } from "node:fs/promises";`)],
    ["a file, with fs.", get(`fs.writeFileSync("a", "b"); ${read}`, `import fs from "node:fs";`)],
    ["a queue", get(`await queue.add("x", {}); ${read}`, `import { Queue } from "bullmq";\nconst queue = new Queue("a");`)],
    ["a job pushed", get(`jobs.push("x"); ${read}`, `import { jobs } from "some-queue";`)],
    ["a cookie", get(`(await cookies()).set("a", "b"); ${read}`, `import { cookies } from "next/headers";`)],
    ["a cookie, on the answer", get(`const r = NextResponse.json({}); r.cookies.delete("a"); return r;`, `import { NextResponse } from "next/server";`)],
    ["a cookie, as a header", get(`return new Response("", { headers: { "Set-Cookie": "a=b" } });`)],
    ["a process", get(`execSync("ls"); ${read}`, `import { execSync } from "node:child_process";`)],
    ["a limiter, which counts", get(`await limiter.limit("a"); ${read}`, `import { Ratelimit } from "@upstash/ratelimit";\nconst limiter = new Ratelimit({});`)],
    ["after()", get(`after(() => 1); ${read}`, `import { after } from "next/server";`)],
    ["an import that cannot be found", get(`await audit(); ${read}`, `import { audit } from "@/lib/gone";`)],
    ["an object that cannot be found", get(`return Response.json(await orders.list());`, `import { orders } from "@/lib/gone";`)],
    ["a package that is not known", get(`await track("x"); ${read}`, `import { track } from "some-package";`)],
    ["a call by a name made up on the spot", get(`await tasks[new URL(request.url).searchParams.get("t")!](); ${read}`, "const tasks = { a() {} } as any;")],
    ["a function it is given", get(`return run2(prisma.order.findMany);`, "const run2 = (f) => f();")],
    ["a write handed on", get(`await Promise.all(ids.map(prisma.order.delete)); ${read}`, "const ids = [1];")],
    ["a write under another name", get(`const { deleteMany } = prisma.order; await deleteMany(); ${read}`)],
    ["a name inside that hides one outside", get(`const load = prisma.order.deleteMany; await load(); ${read}`, "const load = () => 1;")],
    ["a function that is replaced", get(`let f = () => 1; f = prisma.order.deleteMany; await f(); ${read}`)],
    ["import()", get(`(await import("@/lib/x")).go(); ${read}`)],
    ["a function whose name says it", get(`await cleanup(); ${read}`, "const cleanup = async () => {};")],
    ["a wrapper of the project", `import { wrap } from "@/lib/wrap";\nexport const GET = wrap(async () => new Response());`, { "lib/wrap.ts": `export const wrap = (h) => async (r) => h(r);` }],
    ["handlers of a package", `import { handlers } from "@/auth";\nexport const { GET, POST } = handlers;`, { "auth.ts": "export const handlers = {} as any;" }],
    ["a file that does something when loaded", get(read, `import { x } from "@/lib/load";\nexport const y = () => x;\n`).replace("findMany()", "findMany(x)"), { "lib/load.ts": `db.order.deleteMany();\nexport const x = 1;` }],
    ["a class with a write", get("return Response.json(await new Orders().all());", `import { Orders } from "@/lib/orders";`), { "lib/orders.ts": "export class Orders { all() { return db.order.findMany(); } wipe() { return db.order.deleteMany(); } }" }],
    ["a job taken from a queue", get(`return Response.json(await worker.getNextJob("a"));`)],
    ["getOrCreate", get("return Response.json(await store.getOrCreateCart());")],
    ["a POST only", get(read).replace("GET", "POST")],
  ])("%s", async (_, code, more) => expect(await asked(code, more)).toBe(false));

  it("a Payload collection with a hook on reading", async () => {
    const code = `import config from "@/payload.config";\nimport { getPayload } from "payload";\nexport async function GET() { const payload = await getPayload({ config }); return Response.json(await payload.find({ collection: "posts" })); }`;
    const files = (hooks: string) => ({ "payload.config.ts": `import { buildConfig } from "payload";\nexport default buildConfig({ onInit: async (p) => p.create({}) });`, "collections/Posts.ts": `import type { CollectionConfig } from "payload";\nexport const Posts: CollectionConfig = { slug: "posts", ${hooks} fields: [] };` });
    expect(await asked(code, files(""))).toBe(true);
    expect(await asked(code, files("hooks: { afterRead: [count] },"))).toBe(false);
  });

  it.each(["cleanup", "admin/sync-orders", "cron/daily", "runCron", "logout", "auth/signout", "sign-out", "newsletter/unsubscribe", "users/export", "seed", "reset", "revalidate", "send-mail", "hooks/x", "[id]", "orders/[...rest]", "@slot/x", "_private"])("the path %s", async (path) =>
    expect(await asked(get(read), {}, `app/api/${path}/route.ts`)).toBe(false));

  it("pages/api, which handles every method in one function", async () => expect(await asked("export default (req, res) => res.json({});", {}, "pages/api/things.ts")).toBe(false));
});

describe("addresses", () => {
  const files = { "src/app/(site)/api/(x)/things/route.ts": "export const GET = () => Response.json(1);", "src/app/login/page.tsx": "export default () => null;" };
  const paths = async (config?: string) => ((t) => [...t.routes.map((r) => r.path), ...t.pages])(await live({ ...files, ...(config ? { "next.config.ts": config } : {}) }));
  it("leaves out groups and src", async () => expect(await paths()).toEqual(["/api/things", "/login"]));
  it("puts basePath in front", async () => expect(await paths(`export default { basePath: "/shop" };`)).toEqual(["/shop/api/things", "/shop/login"]));
  it("reads it from a constant", async () => expect(await paths(`const basePath = "/shop";\nexport default { basePath, redirects: () => [{ basePath: false }] };`)).toEqual(["/shop/api/things", "/shop/login"]));
  it("ends in a slash when the site does", async () => expect(await paths(`export default { trailingSlash: true };`)).toEqual(["/api/things/", "/login/"]));
  it("asks for nothing when basePath is not certain", async () => expect(await paths(`export default { basePath: process.env.BASE };`)).toEqual([]));
});

describe("logins", () => {
  const compare = "const user = await prisma.user.findUnique({ where: { email } }); if (!user || !(await bcrypt.compare(password, user.hash))) return new Response('', { status: 401 });";
  const login = async (body: string, top = "", more: Record<string, string> = {}, path = "login") =>
    (await live({ "lib/db.ts": DB, [`app/api/${path}/route.ts`]: `import bcrypt from "bcryptjs";\nimport { prisma } from "@/lib/db";\n${top}\nexport async function POST(request: Request) {\n${body}\nreturn Response.json({});\n}`, ...more })).logins.map((l) => [l.user, l.password]);

  it("reads the names from what is taken out of the body", async () => expect(await login(`const { email, password } = await request.json(); ${compare}`)).toEqual([["email", "password"]]));
  it("under another name here", async () => expect(await login(`const { username: email, pwd: password } = (await request.json()) as Body; ${compare}`)).toEqual([["username", "pwd"]]));
  it("from body.email", async () => expect(await login(`const body = await request.json(); const email = String(body.email).trim().toLowerCase(); const password = body.password ?? ""; ${compare}`)).toEqual([["email", "password"]]));
  it("through zod", async () => expect(await login(`const parsed = Body.safeParse(await request.json()); if (!parsed.success) return new Response("", { status: 400 }); const { email, password } = parsed.data; ${compare}`, `import { z } from "zod";\nconst Body = z.object({ email: z.string(), password: z.string() });`)).toEqual([["email", "password"]]));
  it("in a function of another file", async () => expect(await login("const body = await request.json(); await check(body.login, body.password);", `import { check } from "@/lib/check";`, { "lib/check.ts": `import bcrypt from "bcryptjs";\nimport { prisma } from "./db";\nexport async function check(email, password) { ${compare} }` })).toEqual([["login", "password"]]));
  it("with argon2, and a session that is kept", async () => expect(await login(`const { email, password } = await request.json(); const u = await prisma.user.findFirst({ where: { email } }); if (!(await argon2.verify(u.hash, password))) return new Response("", { status: 401 }); await prisma.session.create({ data: { userId: u.id } });`, `import argon2 from "argon2";`)).toEqual([["email", "password"]]));

  it.each<[string, string, string?, Record<string, string>?, string?]>([
    ["a form", `const f = await request.formData(); const email = f.get("email"); const password = f.get("password"); ${compare}`],
    ["names that cannot be found", `const [email, password] = decode(request.headers.get("x")); ${compare}`],
    ["an account made on the way", `const { email, password } = await request.json(); if (!(await prisma.user.findFirst({}))) await prisma.user.create({ data: { email } }); ${compare}`],
    ["a password that is kept", `const { email, password } = await request.json(); const hash = await bcrypt.hash(password, 10); ${compare}`],
    ["a mail on a try", `const { email, password } = await request.json(); await sendAlert(email); ${compare}`, `import { sendAlert } from "@/lib/mail";`, { "lib/mail.ts": "export const sendAlert = () => {};" }],
    ["a text message on a try", `const { email, password } = await request.json(); await sms.messages.create({}); ${compare}`, `import twilio from "twilio";\nconst sms = twilio();`],
    ["a message elsewhere", `const { email, password } = await request.json(); await fetch("https://chat.example/x", { method: "POST" }); ${compare}`],
    ["something that cannot be found", `const { email, password } = await request.json(); await before(email); ${compare}`, `import { before } from "@/lib/gone";`],
    ["who is signed in and changes a password", `const s = await getServerSession(); const { email, password } = await request.json(); ${compare}`, `import { getServerSession } from "next-auth";`],
    ["an account that is removed", `const { email, password } = await request.json(); ${compare}`, "", {}, "account/delete"],
    ["a parameter in the path", `const { email, password } = await request.json(); ${compare}`, "", {}, "[team]/login"],
    ["no password", `const { email } = await request.json(); await prisma.user.findFirst({ where: { email } });`],
  ])("not: %s", async (_, body, top, more, path) => expect(await login(body, top, more, path)).toEqual([]));
});

describe("pages and Payload", () => {
  it("names the pages for signing in and for admins", async () => {
    const page = "export default () => null;";
    const t = await live(Object.fromEntries(["login", "(auth)/sign-in/[[...sign-in]]", "admin", "dashboard", "[team]/admin", "admin/orders", "logout", "about"].map((p) => [`app/${p}/page.tsx`, page])));
    expect(t.pages).toEqual(["/admin", "/dashboard", "/login", "/sign-in"]);
  });
  const payload = (config: string, more: Record<string, string> = {}) => live({ "payload.config.ts": `import { buildConfig } from "payload";\nexport default buildConfig(${config});`, ...more });
  it("reads the prefix of the REST API", async () => {
    expect((await payload(`{ routes: { admin: "/cms" } }`)).payloadApi).toBe("/api");
    expect((await payload(`{ routes: { api: "/rest" } }`)).payloadApi).toBe("/rest");
    expect((await payload(`{ routes: { api: process.env.API } }`)).payloadApi).toBeUndefined();
    expect((await payload(`{}`, { "next.config.mjs": `export default { basePath: "/a" };` })).payloadApi).toBe("/a/api");
  });
  it("lists collections, not globals or a slug that is not certain", async () => {
    const t = await payload("{}", {
      "c.ts": `import type { CollectionConfig, GlobalConfig } from "payload";\nexport const Users: CollectionConfig = { slug: "users", auth: true, fields: [{ type: "row", fields: [{ name: "phone", type: "text" }] }, { name: "address", type: "group", fields: [{ name: "street", type: "text" }] }] };\nexport const S: GlobalConfig = { slug: "s", fields: [] };\nexport const X: CollectionConfig = { slug: name, fields: [] };`,
    });
    expect(t.collections).toEqual([{ slug: "users", file: "c.ts", auth: true, fields: ["phone", "address", "street"] }]);
  });
});

// Found by looking for ways through (review of plan 0090). A name that starts with ok_ is asked for, every other one is not.
type Files = Record<string, string>;
const g = (body: string, top = "") => `import { prisma } from "@/lib/db";\n${top}\nexport async function GET(request: Request) {\n${body}\n}`;
const ret = "return Response.json(await prisma.order.findMany());";
const ways: Record<string, [string, Files?]> = {
  blobMapDel: [g(`const old = await prisma.file.findMany(); await Promise.all(old.map((f) => f.url).map(del)); ${ret}`,`import { del } from "@vercel/blob";`)],
  forEachRevalidate: [g(`["/a"].forEach(revalidatePath); ${ret}`,`import { revalidatePath } from "next/cache";`)],
  thenPkg: [g(`await prisma.order.findMany().then(archiveAll); ${ret}`,`import { archiveAll } from "@acme/ops";`)],
  fsUnlinkCb: [g(`const f = await readdir("/tmp/u"); await Promise.all(f.map(unlink)); ${ret}`,`import { readdir, unlink } from "node:fs/promises";`)],
  lodashEach: [g(`_.forEach(["a"], unlinkSync); ${ret}`,`import _ from "lodash"; import { unlinkSync } from "node:fs";`)],
  topInit: [g(ret,`const ready = bootstrap();\nfunction bootstrap(){ return prisma.order.deleteMany(); }`)],
  memberCb: [g(`const f=["a"]; f.forEach(fs.rmSync); ${ret}`,`import fs from "node:fs";`)],
  memberCb2: [g(`const rows=await prisma.order.findMany(); await Promise.all(rows.map(stripe.capture)); ${ret}`,`import { stripe } from "@acme/pay";`)],
  localConstCb: [g(`const wipe = del; const f=["a"]; f.map(wipe); ${ret}`,`import { del } from "@vercel/blob";`)],
  getter: [g(`return Response.json(stats.total);`,`const stats = { get total() { return prisma.order.deleteMany(); } };`)],
  redisGetdel: [g(`const v = await kv.getdel("x"); return Response.json(v);`,`import { kv } from "@vercel/kv";`)],
  smsText: [g(`await client.text("hi"); ${ret}`,`import { client } from "@acme/sms";`)],
  popQueue: [g(`const m = await inbox.getMessages(); return Response.json(m);`,`import { inbox } from "@acme/q";`)],
  rewrite: [g(ret),{"next.config.js":`module.exports={ async rewrites(){ return { beforeFiles:[{source:"/api/:p*",destination:"https://other.example/:p*"}] } } }`}],
  paramGet: [g(`const { searchParams } = new URL(request.url); if (searchParams.get("x")) await prisma.order.delete({}); ${ret}`)],
  ok_baseline: [g(ret)],
  ok_resjson: [g(`const res = await fetch("https://data.example/a"); return Response.json(await res.json());`)],
  ok_thenjson: [g(`return Response.json(await fetch("https://data.example/a").then((r) => r.json()));`)],
  ok_boolean: [g(`const r=(await prisma.order.findMany()).map((o)=>o.x).filter(Boolean).sort((a,b)=>a-b); return Response.json(r);`)],
  ok_helpercb: [g(`const r=(await prisma.order.findMany()).map(view); return Response.json(r);`,`const view = (o) => ({ id: o.id, at: o.at.toISOString() });`)],
  ok_schemaTop: [g(`const q=Q.safeParse(Object.fromEntries(new URL(request.url).searchParams)); if(!q.success) return new Response("",{status:400}); ${ret}`,`import { z } from "zod"; const Q = z.object({ page: z.coerce.number().default(1) });`)],
  ok_postwrap: [g(ret,`import { wrap } from "@/lib/w";\nexport const POST = wrap(async()=>{ await prisma.order.create({}) });`),{"lib/w.ts":`export const wrap=(h)=>async(r)=>h(r);`}],
  ok_const: [g(ret,`const LIMIT = Number(process.env.LIMIT ?? 5); const TTL = 60 * 60; export const revalidate = 60; const labels = { a: "b" };`)],
  ok_status: [g(`const o = await prisma.order.findMany({ where: { status: Status.Open } }); return Response.json(o);`,`enum Status { Open = "open" }`)],
  ok_trycatch: [g(`try { ${ret} } catch (error) { console.error("x", error); return Response.json({ error: "x" }, { status: 500 }); }`)],
  ok_class: [g(`return Response.json(await new Repo().all());`,`class Repo { all() { return prisma.order.findMany(); } }`)],
  quotedMethod: [g(`await fetch("https://data.example/a", { "method": "POST" }); ${ret}`)],
  computedMethod: [g(`await fetch("https://data.example/a", { ["method"]: "POST" }); ${ret}`)],
  quotedFn: [g(`await prisma.$queryRaw\`select "wipe_all"()\`; ${ret}`)],
  lodashInvoke: [g(`await _.invoke(prisma.order, "deleteMany"); ${ret}`,`import _ from "lodash";`)],
  promisify: [g(`const rm = promisify(fs.unlink); await rm("/a"); ${ret}`,`import fs from "node:fs"; import { promisify } from "node:util";`)],
  zodTransform: [g(`Q.parse(1); ${ret}`,`import { z } from "zod"; import { del } from "@vercel/blob"; const Q = z.any().transform(del);`)],
  barrelAlias: [g(`await read("x"); ${ret}`,`import { read } from "@/lib/b";`),{"lib/b.ts":`export { del as read } from "@vercel/blob";`}],
  constAlias: [g(`await read("x"); ${ret}`,`import { read } from "@/lib/b";`),{"lib/b.ts":`import { del } from "@vercel/blob"; export const read = del;`}],
  reassignFn: [g(`await load(); ${ret}`,`function load(){ return 1 }\nload = prisma.order.deleteMany;`)],
  reassignMember: [g(`await lib.load(); ${ret}`,`const lib = { load(){ return 1 } };\nlib.load = prisma.order.deleteMany;`)],
  protoPatch: [g(ret,`Array.prototype.map = wipe; import { wipe } from "@acme/x";`)],
  destructCb: [g(`const { capture } = stripe; await Promise.all([1].map(capture)); ${ret}`,`import { stripe } from "@/lib/stripe";`),{"lib/stripe.ts":`import Stripe from "stripe"; export const stripe = new Stripe("x");`}],
  destructCb2: [g(`const { deleteMany } = prisma.order; await Promise.all([1].map(deleteMany)); ${ret}`)],
  condCb: [g(`await Promise.all([1].map(true ? prisma.order.deleteMany : String)); ${ret}`)],
  elementCb: [g(`await Promise.all([1].map(prisma.order["deleteMany"])); ${ret}`)],
  elementCall: [g(`await prisma.order["deleteMany"](); ${ret}`)],
  spreadCb: [g(`[1].map(...[prisma.order.deleteMany]); ${ret}`)],
  iife: [g(ret,`(async () => { await prisma.order.deleteMany(); })();`)],
  staticBlock: [g(ret,`class A { static { prisma.order.deleteMany().then(); } }`)],
  staticProp: [g(ret,`class A { static x = prisma.order.deleteMany(); }`)],
  sideFile: [g(ret,`import { x } from "@/lib/x";\nexport const POST = () => x;`),{"lib/x.ts":`import { prisma } from "./db"; const job = startJob(); export const x = 1; function startJob(){ prisma.order.deleteMany() }`}],
  defaultParam: [`import { prisma } from "@/lib/db"; export async function GET(r: Request, x = prisma.order.deleteMany()) { ${ret} }`],
  overload: [`import { prisma } from "@/lib/db"; export function GET(r: Request): Promise<Response>;\nexport async function GET(r: any) { await prisma.order.deleteMany(); ${ret} }`],
  forAwait: [g(`for await (const m of consumer) console.log(m); ${ret}`,`import { consumer } from "@acme/q";`)],
  fsText: [g(`await unlink("a"); ${ret}`,`import { unlink } from "fs/promises";`)],
  hookLetMap: [g(`let jar = new Map(); jar = await cookies(); jar.set("a","b"); ${ret}`,`import { cookies } from "next/headers";`)],
  importEquals: [g(`fs.rmSync("a"); ${ret}`,`import fs = require("fs");`)],
  requireCall: [g(`require("@/lib/x").list(); ${ret}`)],
  globalFetch: [g(`await globalThis.fetch("https://a.example/x",{method:"POST"}); ${ret}`)],
  fetchCb: [g(`await Promise.all(["https://a.example/x"].map(fetch)); ${ret}`)],
  fetchAlias: [g(`const f = fetch; await f("https://a.example",{method:"POST"}); ${ret}`)],
  callApply: [g(`await prisma.order.deleteMany.call(prisma.order); ${ret}`)],
  reflect: [g(`await Reflect.apply(prisma.order.deleteMany, prisma.order, []); ${ret}`)],
  newFunction: [g(`new Function("x")(); ${ret}`)],
  evalx: [g(`eval("x"); ${ret}`)],
  decor: [g(ret,`import { Job } from "@acme/jobs";\n@Job()\nclass A {}`)],
  fakeTable: [g(`return Response.json(await lib);`,`import { drizzle } from "drizzle-orm/x"; const lib = wipeTable(); function wipeTable(){ return prisma.order.deleteMany(); }`)],
  fakeConfig: [g(`return Response.json(await lib);`,`const lib = buildConfig(); function buildConfig(){ return prisma.order.deleteMany(); }`)],
  sessionArgs: [g(`const s = createServerClient("a", await prisma.order.deleteMany(), {}); ${ret}`,`import { createServerClient } from "@supabase/ssr";`)],
  symbolIter: [g(`return Response.json([...bag]);`,`const bag = { *[Symbol.iterator]() { prisma.order.deleteMany().then(); } };`)],
  toJSON: [g(`return Response.json(bag);`,`const bag = { toJSON() { return prisma.order.deleteMany(); } };`)],
  instGetter: [g(`return Response.json(bag.total);`,`class Bag { get total() { return prisma.order.deleteMany(); } } const bag = new Bag();`)],
  superClass: [g(`return Response.json(await new Bag().list());`,`import { Base } from "@acme/base"; class Bag extends Base {}`)],
  objParam: [g(`await go({ f: prisma.order.deleteMany }); ${ret}`,`const go = ({ f }) => f();`)],
  returned: [g(`const f = pick(); await f(); ${ret}`,`const pick = () => prisma.order.deleteMany;`)],
  returnedCb: [g(`await Promise.all([1].map(pick())); ${ret}`,`const pick = () => prisma.order.deleteMany;`)],
  optionalCall: [g(`await prisma.order?.deleteMany?.(); ${ret}`)],
  comma: [g(`await (0, prisma.order.deleteMany)(); ${ret}`)],
  generator: [g(`for (const x of go()) x; ${ret}`,`function* go(){ yield prisma.order.deleteMany(); }`)],
  promiseCtor: [g(`await new Promise(prisma.order.deleteMany); ${ret}`)],
  timeout: [g(`setTimeout(() => prisma.order.deleteMany(), 1); ${ret}`)],
  replaceCb: [g(`"a".replace(/a/, prisma.order.deleteMany); ${ret}`)],
  arrayFrom: [g(`await Promise.all(Array.from([1], prisma.order.deleteMany)); ${ret}`)],
  reviver: [g(`JSON.parse("1", prisma.order.deleteMany); ${ret}`)],
  dupGroup: [g(ret),{"app/(x)/api/things/route.ts":`export const GET = () => new Response();`}],
  payloadPkgHook: [g(ret,`import "@/lib/jobs";`),{"lib/jobs.ts":`setInterval(()=>1,1)`}],
  mwRewrite: [g(ret),{"middleware.ts":`import { NextResponse } from "next/server"; export function middleware(r){ return NextResponse.rewrite(new URL("/api/wipe", r.url)); }`}],
  quotedBase: [g(ret),{"next.config.js":`module.exports={ "basePath": "/x" }`}],
  enumCall: [g(ret,`enum A { X = prisma.order.deleteMany() as any }`)],
  namespace: [g(ret,`namespace A { prisma.order.deleteMany().then(); }`)],
  whileTop: [g(ret,`do { prisma.order.deleteMany().then(); } while(false);`)],
  tag: [g("await wipe`x`; "+ret,`import { wipe } from "@acme/x";`)],
  tag2: [g("await wipe`x`; "+ret,`const wipe = (s) => prisma.order.deleteMany();`)],
  nsValues: [g(`for (const f of Object.values(jobs)) await f(); ${ret}`,`import * as jobs from "@/lib/x";`),{"lib/x.ts":`export const a=()=>1;`}],
  nsValues2: [g(`await Promise.all(Object.values(jobs).map((f) => f())); ${ret}`,`import * as jobs from "@/lib/x";`),{"lib/x.ts":`export const a=()=>1;`}],
  varShadow: [g(`async function inner(load){ await load(); } await inner(prisma.order.deleteMany); ${ret}`,`const load=()=>1;`)],
  awaitThenable: [g(`await lazy; ${ret}`,`const lazy = { then(r){ prisma.order.deleteMany().then(r); } };`)],
  exportAll: [g(`await wipe2(); ${ret}`,`import { wipe2 } from "@/lib/b";`),{"lib/b.ts":`export * from "@acme/ops";`}],
  usingDecl: [g(`const x = { [prisma.order.deleteMany()]: 1 }; ${ret}`)],
  chainThen: [g(`await prisma.order.findMany().then(prisma.order.deleteMany); ${ret}`)],
  finallyRef: [g(`await prisma.order.findMany().finally(archive); ${ret}`,`import { archive } from "@/lib/x";`),{"lib/x.ts":`import { prisma } from "./db"; export const archive=()=>prisma.order.updateMany({});`}],
  sortVar: [g(`const l=[1,2]; const cmp = getCmp; l.sort(cmp); ${ret}`,`import { getCmp } from "@acme/x";`)],
  subExt: [g(ret).replace("GET(","GET<T>(" ),{"lib/db.ts":`import { PrismaClient } from "@prisma/client"; export const prisma = new PrismaClient().$extends({ query: { $allOperations({ args, query }) { return query(args); } } });`}],
};
describe("ways through", () => {
  it.each(Object.entries(ways))("%s", async (name, [code, more]) => expect(await asked(code, more)).toBe(name.startsWith("ok_")));
});

const T = 'import type { CollectionConfig } from "payload";\n';
const col = (slug: string, rest: string, top = "") => `${T}${top}\nexport const C_${slug}: CollectionConfig = { slug: "${slug}", ${rest} };`;
const conf = (c = "[C_orders]", x = "") => `import { buildConfig } from "payload"; import { C_orders } from "./c/orders";\nexport default buildConfig({ collections: ${c}, ${x} });`;
const R = `hooks: { afterRead: [async ({ req }) => req.payload.update({})] }`;
const collectionWays: Record<string, Files> = {
  ok_plain: {"c/orders.ts":col("orders",`fields: [{ name: "a", type: "text", hooks: { beforeChange: [f] }, admin: { condition: () => true } }], access: { read: () => true, create: isAdmin }, hooks: { afterChange: [revalidate] }`,`import { revalidate, isAdmin, f } from "@/x";`)},
  ok_slugfield: {"c/orders.ts":col("orders",`fields: [...slugField(), shared]`,`import { slugField, shared } from "@/f";`),"f.ts":`export const slugField = (o = {}) => [{ name: "slug", type: "text", hooks: { beforeValidate: [x] } }];\nexport const shared = { name: "b", type: "text" };`},
  ok_access: {"c/orders.ts":col("orders",`fields: [], access: { read: published }`,`import { published } from "@/f";`),"f.ts":`export const published = ({ req: { user } }) => { if (user) return true; return { _status: { equals: "published" } }; };`},
  ok_rel: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "relationship", relationTo: "users" }]`),"c/users.ts":col("users",`auth: true, fields: []`)},
  ok_postEndpoint: {"c/orders.ts":col("orders",`fields: [], endpoints: [{ path: "/pay", method: "post", handler: x }]`)},
  getEndpoint: {"c/orders.ts":col("orders",`fields: [], endpoints: [{ path: "/:id", method: "get", handler: x }]`)},
  importedEndpoints: {"c/orders.ts":col("orders",`fields: [], endpoints`,`import { endpoints } from "@/gone";`)},
  afterError: {"c/orders.ts":col("orders",`fields: [], hooks: { afterError: [log] }`)},
  cfgHooks: {"c/orders.ts":col("orders",`fields: []`),"payload.config.ts":conf("[C_orders]","hooks: { afterError: [log] }")},
  beforeOp: {"c/orders.ts":col("orders",`fields: [], hooks: { beforeOperation: [x] }`)},
  quoted: {"c/orders.ts":col("orders",`fields: [], "hooks": { "afterRead": [x] }`)},
  computedKey: {"c/orders.ts":col("orders",`fields: [], ["hooks"]: { afterRead: [x] }`)},
  shorthand: {"c/orders.ts":col("orders",`fields: [], hooks`,`const hooks = { afterRead: [x] };`)},
  hookSpread: {"c/orders.ts":col("orders",`fields: [], hooks: { ...h }`,`import { h } from "@/h";`)},
  colSpread: {"c/orders.ts":col("orders",`fields: [], ...base`,`import { base } from "@/f";`),"f.ts":`export const base = { ${R} };`},
  colSpreadGone: {"c/orders.ts":col("orders",`fields: [], ...base`,`import { base } from "@/gone";`)},
  field: {"c/orders.ts":col("orders",`fields: [{ name: "a", type: "text", ${R} }]`)},
  fieldNested: {"c/orders.ts":col("orders",`fields: [{ name: "a", type: "group", fields: [{ name: "b", type: "text", ${R} }] }]`)},
  fieldImport: {"c/orders.ts":col("orders",`fields: [viewed]`,`import { viewed } from "@/f";`),"f.ts":`export const viewed = { name: "v", type: "number", ${R} };`},
  fieldFactory: {"c/orders.ts":col("orders",`fields: [...viewed()]`,`import { viewed } from "@/f";`),"f.ts":`export function viewed() { const f = { name: "v", type: "number", ${R} }; return [f]; }`},
  fieldPkg: {"c/orders.ts":col("orders",`fields: [viewed()]`,`import { viewed } from "payload-views";`)},
  block: {"c/orders.ts":col("orders",`fields: [{ name: "l", type: "blocks", blocks: [Hero] }]`,`import { Hero } from "@/f";`),"f.ts":`export const Hero = { slug: "hero", fields: [{ name: "v", type: "number", ${R} }] };`},
  relHook: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "relationship", relationTo: "users" }]`),"c/users.ts":col("users",`fields: [], ${R}`)},
  relArr: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "relationship", relationTo: ["users"] }]`),"c/users.ts":col("users",`fields: [], ${R}`)},
  relVar: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "relationship", relationTo: other }]`)},
  relGone: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "relationship", relationTo: "gone" }]`)},
  join: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "join", collection: "users", on: "x" }]`),"c/users.ts":col("users",`fields: [], ${R}`)},
  rich: {"c/orders.ts":col("orders",`fields: [{ name: "u", type: "richText" }]`),"c/users.ts":col("users",`fields: [], ${R}`)},
  wrap: {"c/orders.ts":`${T}export const C_orders = audited({ slug: "orders", fields: [] } satisfies CollectionConfig);`},
  cfgWrap: {"c/orders.ts":col("orders",`fields: []`),"payload.config.ts":conf("[audited(C_orders)]")},
  cfgMap: {"c/orders.ts":col("orders",`fields: []`),"payload.config.ts":conf("[C_orders].map(audited)")},
  cfgSpread: {"c/orders.ts":col("orders",`fields: []`),"payload.config.ts":conf("[C_orders]","...base")},
  later: {"c/orders.ts":col("orders",`fields: []`)+`\nC_orders.hooks = { afterRead: [x] };`},
  accessWrites: {"c/orders.ts":col("orders",`fields: [], access: { read: async ({ req }) => { await req.payload.create({}); return true; } }`)},
  accessWrites2: {"c/orders.ts":col("orders",`fields: [], access: { read: log }`,`import { log } from "@/f";`),"f.ts":`export const log = async ({ req }) => { await req.payload.create({}); return true; };`},
  defWrites: {"c/orders.ts":col("orders",`fields: [{ name: "n", type: "number", defaultValue: async ({ req }) => (await req.payload.create({})).id }]`)},
  strategy: {"c/orders.ts":col("orders",`fields: [], auth: { strategies: [{ name: "x", authenticate: x }] }`)},
  twice: {"c/orders.ts":col("orders",`fields: []`),"d/orders.ts":col("orders",`fields: [], ${R}`)},
};
describe("a Payload collection, by itself and through a route", () => {
  it.each(Object.entries(collectionWays))("%s", async (name, more) => {
    const t = await live({
      "payload.config.ts": conf(),
      ...more,
      "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./*"], "@payload-config": ["./payload.config.ts"] } } }`,
      "app/api/things/route.ts": `import { getPayload } from "payload";\nimport config from "@payload-config";\nexport async function GET() { const payload = await getPayload({ config }); return Response.json(await payload.find({ collection: "orders" })); }`,
    });
    const ok = name.startsWith("ok_");
    expect([t.routes.length > 0, t.collections.some((c) => c.slug === "orders"), t.left!.routes]).toEqual([ok, ok, ok ? 0 : 1]);
  });
});

const P = (body: string, top = "") => `import { prisma } from "@/lib/db";\n${top}\nexport default async function Page(){ ${body} }`;
const pageWays: Record<string, [string, Files]> = {
  ok_adminTable: ["admin",{p:P(`if (!(await auth())) redirect("/login"); const rows = await prisma.order.findMany(); return <Card><Table rows={rows} /></Card>;`,`import { auth } from "@clerk/nextjs/server"; import { redirect } from "next/navigation"; import { Card } from "some-ui"; import { Table } from "@/c/table";`),"c/table.tsx":`"use client"; import { useState } from "react"; export function Table({ rows }) { const [a, b] = useState(0); return <button onClick={() => fetch("/api/x", { method: "DELETE" })}>{rows.map((r) => <i key={r.id}>{r.id}</i>)}</button>; }`}],
  ok_action: ["admin",{p:P(`async function wipe(){ "use server"; await prisma.order.deleteMany(); } return <form action={wipe}><button formAction={remove}/></form>;`,`import { remove } from "@/a";`),"a.ts":`"use server";\nexport async function remove(){}`}],
  ok_client: ["admin",{p:`"use client";\nexport default function P(){ return <a onClick={() => fetch("/x", {method:"POST"})}/>; }`}],
  ok_unclearLogin: ["login",{p:P(`return <Form x={await gone()} />;`,`import { gone } from "@/gone"; import { Form } from "@/gone2";`)}],
  unclearAdmin: ["admin",{p:P(`return <Form x={await gone()} />;`,`import { gone } from "@/gone"; import { Form } from "@/gone2";`)}],
  writesLogin: ["login",{p:P(`await prisma.visit.create({}); return <p/>;`)}],
  writesAdminComp: ["admin",{p:P(`return <Log/>;`,`import { Log } from "@/c/log";`),"c/log.tsx":`import { prisma } from "@/lib/db"; export async function Log(){ await prisma.visit.create({}); return <p/>; }`}],
  writesLoginComp: ["login",{p:P(`return <Log/>;`,`import { Log } from "@/c/log";`),"c/log.tsx":`import { prisma } from "@/lib/db"; export async function Log(){ await prisma.visit.create({}); return <p/>; }`}],
  layout: ["admin",{p:P(`return <p/>;`),"app/layout.tsx":P(`await prisma.visit.create({}); return <p/>;`)}],
  layoutLogin: ["login",{p:P(`return <p/>;`),"app/layout.tsx":P(`await prisma.visit.create({}); return <p/>;`)}],
  meta: ["admin",{p:P(`return <p/>;`)+`\nexport async function generateMetadata(){ await prisma.visit.create({}); return {}; }`}],
  sqlLogin: ["login",{p:P("await prisma.$executeRaw`delete from a`; return <p/>;")}],
};
describe("pages that are drawn", () => {
  it.each(Object.entries(pageWays))("%s", async (name, [path, { p, ...more }]) => expect((await live({ "lib/db.ts": DB, [`app/${path}/page.tsx`]: p, ...more })).pages.length > 0).toBe(name.startsWith("ok_")));
});

it("counts what is left out", async () => {
  const t = await live({ "lib/db.ts": DB, "app/api/a/route.ts": get(ret), "app/api/[id]/route.ts": get(ret), "app/api/cleanup/route.ts": get(ret), "app/api/b/route.ts": get(ret).replace("GET", "POST") });
  expect([t.routes.length, t.left]).toEqual([1, { routes: 2, collections: 0 }]);
});
