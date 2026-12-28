import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseFile, ProjectIndex, routeIssues } from "./index.ts";

const temp = mkdtempSync(join(tmpdir(), "nightdog-doors-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

// One handler in app/api/x/route.ts, with the files it imports.
const found = async (code: string, files: Record<string, string> = {}, o: { name?: string; route?: string; file?: string; middleware?: string } = {}) => {
  const file = o.file ?? "app/api/x/route.ts";
  const all: Record<string, string> = { ...files, [file]: code };
  const open = (from: string, spec: string) => {
    const path = spec.startsWith("@/") ? spec.slice(2) : posix.join(posix.dirname(from), spec);
    const hit = [path, `${path}.ts`].find((p) => all[p] !== undefined);
    return hit === undefined ? undefined : { path: hit, text: all[hit] };
  };
  const route = o.route ?? (o.name ? undefined : "/api/x");
  return (await routeIssues([{ file, name: o.name ?? "POST", ...(route ? { route } : {}) }], open, o.middleware === undefined ? undefined : { path: "middleware.ts", text: o.middleware })).map((i) => i.key.split(":")[1]);
};
const post = (body: string, top = "") => `${top}\nexport async function POST(request: Request, { params }: any) {\n  const { id } = await params;\n  const body = await request.json();\n  ${body}\n}`;
const remove = "await prisma.order.delete({ where: { id } });";

describe("the open doors of the example project", () => {
  it("finds each mistake once, and none in the code beside it that is fine", async () => {
    const index = new ProjectIndex(join(import.meta.dirname, "..", "..", "..", "fixtures", "open-doors"), temp);
    await index.update();
    const issues = index.codeIssues(); // before close: a caller may close right after calling
    index.close();
    expect((await issues).map((i) => `${i.severity}: ${i.title}`)).toEqual([
      "error: Anyone can delete notes",
      "error: Anyone can add to, update and delete orders",
      "error: Anyone can add to, update and delete reviews",
      "warning: Anyone can add to messages",
      "warning: No sign-in check on the action cancelOrder",
      "warning: No sign-in check on GET /api/admin/orders",
      "warning: Anyone can use your AI credit through POST /api/ask",
      "warning: No limit on sign-in attempts at POST /api/login",
      "warning: No sign-in check on DELETE /api/orders/[id]",
      "error: NEXT_PUBLIC_OPENAI_API_KEY is a secret with a public name",
    ]);
  });

  it("sees a change that another process read first", async () => {
    const [root, cache] = [join(temp, "shared"), join(temp, "shared-cache")];
    cpSync(join(import.meta.dirname, "..", "..", "..", "fixtures", "open-doors"), root, { recursive: true });
    const [app, mcp] = [new ProjectIndex(root, cache), new ProjectIndex(root, cache)];
    const asks = async (index: ProjectIndex) => (await index.update(), (await index.codeIssues()).filter((i) => i.key.startsWith("access:ai-open")).length);
    expect(await asks(app)).toBe(1);
    writeFileSync(join(root, "app", "api", "ask", "route.ts"), "export async function POST() { return new Response(); }\n");
    expect(await asks(mcp)).toBe(0);
    expect(await asks(app)).toBe(0);
    app.close();
    mcp.close();
  });

  it("looks again after a change", async () => {
    const root = join(temp, "copy");
    cpSync(join(import.meta.dirname, "..", "..", "..", "fixtures", "open-doors"), root, { recursive: true });
    const index = new ProjectIndex(root, temp);
    const asks = async () => (await index.update(), (await index.codeIssues()).filter((i) => i.key.startsWith("access:ai-open")).length);
    expect(await asks()).toBe(1);
    writeFileSync(join(root, "app", "api", "ask", "route.ts"), "export async function POST() { return new Response(); }\n");
    expect(await asks()).toBe(0);
    index.close();
  });
});

describe("no sign-in check", () => {
  it("finds a change the request chooses, in the ways that are common", async () => {
    expect(await found(post(remove))).toEqual(["no-sign-in"]);
    expect(await found(post("await db.update(orders).set(body).where(eq(orders.id, id));"))).toEqual(["no-sign-in"]);
    expect(await found(post("await Order.findByIdAndDelete(body.id);"))).toEqual(["no-sign-in"]);
    expect(await found(post("await payload.update({ collection: 'orders', id, data: body });"))).toEqual(["no-sign-in"]);
    expect(await found(post("await sql`delete from orders where id = ${id}`;"))).toEqual(["no-sign-in"]);
    expect(await found(post("await pool.query('update orders set paid = true where id = $1', [id]);"))).toEqual(["no-sign-in"]);
    expect(await found(post("await Promise.all(body.ids.map((one: string) => prisma.order.delete({ where: { id: one } })));"))).toEqual(["no-sign-in"]);
  });

  it("follows an object and a whole imported file", async () => {
    const files = { "lib/orders.ts": `const drop = async (id: string) => { await prisma.order.delete({ where: { id } }); };\nexport const orders = { drop, async clear(id: string) { await drop(id); } };\nexport const remove = drop;`, "lib/guard.ts": "export const run = () => getServerSession();" };
    expect(await found(post("await orders.drop(id);", `import { orders } from "@/lib/orders";`), files)).toEqual(["no-sign-in"]);
    expect(await found(post("await orders.clear(id);", `import { orders } from "@/lib/orders";`), files)).toEqual(["no-sign-in"]);
    expect(await found(post("await all.remove(id);", `import * as all from "@/lib/orders";`), files)).toEqual(["no-sign-in"]);
    expect(await found(post("await guard.run(); await all.remove(id);", `import * as all from "@/lib/orders";\nimport * as guard from "@/lib/guard";`), files)).toEqual([]);
  });

  it("says nothing when it calls something it cannot read", async () => {
    expect(await found(post(`await whoever();\n  ${remove}`, `import { whoever } from "@/lib/me";`))).toEqual([]);
    expect(await found(post(`await whoami();\n  ${remove}`, `import { whoami } from "@acme/auth";`))).toEqual([]);
    for (const [call, from] of [["guard.run()", `import { guard } from "@/lib/guard";`], ["me.current()", `import * as me from "@/lib/me";`], ["getMe()", `import { getMe } from "lib/me";`], ["getMe()", `import { getMe } from "@lib/me";`]]) expect(await found(post(`await ${call};\n  ${remove}`, from)), from).toEqual([]);
    expect(await found(post(remove, `import { prisma } from "@/lib/prisma";`))).toEqual(["no-sign-in"]); // a database is no check
    expect(await found(post("await save(id); revalidatePath('/');", `import { revalidatePath } from "next/cache";\nconst save = (id: string) => ${remove}`))).toEqual(["no-sign-in"]);
  });

  it("follows a helper through a file that only passes it on", async () => {
    const files = { "lib/index.ts": `export * from "./orders";`, "lib/orders.ts": `export const removeOrder = async (orderId: string) => { await prisma.order.delete({ where: { id: orderId } }); };` };
    expect(await found(post("await removeOrder(id);", `import { removeOrder } from "@/lib/index";`), files)).toEqual(["no-sign-in"]);
    expect(await found(post(`await removeOrder("fixed");`, `import { removeOrder } from "@/lib/index";`), files)).toEqual([]);
  });

  it("counts every way to ask who it is", async () => {
    for (const check of [
      "const session = await auth(); if (!session) return new Response();",
      "const { user } = await payload.auth({ headers: request.headers });",
      "await requireAdmin();",
      "if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return new Response();",
      "if (body.password !== process.env.ADMIN_PASSWORD) return new Response();",
      "const token = (await cookies()).get('admin'); if (!token) return new Response();",
      "if (!allowed(request)) return Response.json({}, { status: 401 });",
      "if (request.headers.get('x-key') !== env.CRON_KEY) return new Response('', { status: 400 });",
      "const secret = process.env.ADMIN_KEY; if (body.key !== secret) return new Response('', { status: 400 });",
      "const row = await find(id); if (row.deleteToken !== body.token) return new Response('', { status: 400 });",
      "jwt.verify(body.token, key);",
      "const session = parse(request.headers.get('cookie'));",
      "if (process.env.NODE_ENV === 'production') return new Response('', { status: 404 });",
      "if (createHmac('sha256', key).update(raw).digest('hex') !== body.razorpay_signature) return new Response('', { status: 400 });",
      "const h = await headers(); const event = new Webhook(key).verify(raw, { id: h.get('svix-id') });",
      "if (request.headers.get('x-shopify-hmac-sha256') !== made) return new Response('', { status: 400 });",
      "const event = mux.webhooks.unwrap(raw, headers);",
      "if (!allowed(request)) throw new Error('Not signed in');",
    ])
      expect(await found(post(`${check}\n  ${remove}`)), check).toEqual([]);
    expect(await found(post(`await guard();\n  ${remove}`, `import { guard } from "./guard";`), { "app/api/x/guard.ts": `import { session } from "@/lib/me";\nexport async function guard() { return session(); }`, "lib/me.ts": "export const session = () => getServerSession();" })).toEqual([]);
    for (const wrapped of ["verifySignatureAppRouter(async (request: Request) => {", "Webhooks({ onPaid: async (request: Request) => {", "route(async ({ user, request }) => {"]) expect(await found(`export const POST = ${wrapped} const { id } = await request.json(); ${remove} }${wrapped.includes("onPaid") ? " }" : ""});`), wrapped).toEqual([]);
    expect(await found(post("const user = await whoever(); await db.delete(orders).where(and(eq(orders.id, id), eq(orders.owner, user.id)));"))).toEqual([]);
    expect(await found(`export const POST = withAuth(async (request: Request) => { const { id } = await request.json(); ${remove} });`)).toEqual([]);
  });

  it("does not take a header that is sent, or a Supabase client that reads cookies, for a check", async () => {
    expect(await found(post(`await fetch("https://example.com", { headers: { authorization: "x" } });\n  ${remove}`))).toEqual(["no-sign-in"]);
    for (const other of ["const admin = adminClient;", "if (process.env.OPENAI_API_KEY === undefined) throw new Error('no key');", "if (process.env.SEND_MAIL === 'true') await mail();", "if (process.env.NODE_ENV === 'development') console.log(body);", "const theme = (await cookies()).get('theme');", "const user = await getUser(id);", "validateRequest(schema, body);"]) expect(await found(post(`${other}\n  ${remove}`)), other).toEqual(["no-sign-in"]);
    expect(await found(`export const POST = withErrorHandler(async (request: Request) => { const { id } = await request.json(); ${remove} });`)).toEqual(["no-sign-in"]);
    expect(await found(post(`const options = { secure: process.env.NODE_ENV === "production" };\n  ${remove}`))).toEqual(["no-sign-in"]);
    expect(await found(post("const store = await cookies(); const admin = createServerClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { cookies: { get: (name) => store.get(name)?.value } });\n  await admin.from('orders').delete().eq('id', id);"))).toEqual(["no-sign-in"]);
  });

  it("leaves a form, a counter, a link with a token, a paid session and other things called delete alone", async () => {
    for (const body of [
      "await prisma.message.create({ data: body });",
      "const row = await prisma.message.create({ data: body }); await prisma.message.update({ where: { id: row.id }, data: { mailed: true } });",
      "await prisma.post.update({ where: { id }, data: { views: { increment: 1 } } });",
      "await db.update(links).set({ clicks: sql`${links.clicks} + 1` }).where(eq(links.slug, id));",
      "await sql`UPDATE links SET clicks = clicks + 1 WHERE slug = ${id}`;",
      "await Post.findByIdAndUpdate(id, { $inc: { views: 1 } });",
      "await firestore.collection('posts').doc(id).update({ views: FieldValue.increment(1) });",
      "await prisma.product.update({ where: { id }, data: { stock: { decrement: body.quantity } } });",
      "const user = await prisma.user.findFirst({ where: { resetToken: body.token } }); await prisma.user.update({ where: { id: user.id }, data: { password: body.password } });",
      "const [user] = await db.select().from(users).where(eq(users.resetToken, body.token)); await db.update(users).set({ hash }).where(eq(users.id, user.id));",
      "const old = await prisma.reader.findUnique({ where: { email: body.email } }); if (old) await prisma.reader.update({ where: { email: body.email }, data: { on: true } }); else await prisma.reader.create({ data: body });",
      "await prisma.user.update({ where: { verificationToken: body.token }, data: { verified: true } });",
      "const session = await stripe.checkout.sessions.retrieve(id); await db.update(teams).set({ paid: true }).where(eq(teams.id, session.team));",
      "cache.delete(id); createHash('sha256').update(body.text).digest('hex');",
      "await supabase.from('orders').delete().eq('id', id);",
      "await payload.delete({ collection: 'orders', id, overrideAccess: false });",
    ])
      expect(await found(post(body)), body).toEqual([]);
  });

  it("still sees what looks like one of those, but is not", async () => {
    for (const body of [
      "if (body.password !== body.confirmPassword) return; await prisma.user.update({ where: { id: body.userId }, data: { password } });",
      "await prisma.user.update({ where: { id: body.userId }, data: { credits: { increment: 100 } } });",
      "await prisma.user.update({ where: { id: body.userId }, data: { balance: { decrement: body.amount } } });",
      "await prisma.doc.update({ where: { id }, data: { ...body, version: doc.version + 1 } });",
      "await prisma.doc.update({ where: { id }, data: { text: body.text, version: { increment: 1 } } });",
      "await prisma.log.create({ data: { a: 1 } }); await prisma.user.update({ where: { email: body.email }, data: { role: body.role } });",
      "const row = await prisma.user.findUnique({ where: { id }, select: { id: true, emailVerified: true } }); await prisma.user.update({ where: { id: row.id }, data: body });",
      `await prisma.order.updateMany({ where: { id, status: "CONFIRMED" }, data: body });`,
      "const row = createInsertSchema(orders).parse(body); await db.update(orders).set(row).where(eq(orders.id, row.id));",
      `if (process.env.AI_PROVIDER === "openai") { return prisma.order.delete({ where: { id } }); }`,
    ])
      expect(await found(post(body)), body).toEqual(["no-sign-in"]);
  });

  it("does not let one strange route change what is said about the next", async () => {
    const files: Record<string, string> = { "me.ts": `import { big } from "./big";\nexport const whom = async () => (await cookies()).get("session");`, "big.ts": `export function big() { ${"a(1);".repeat(60_000)} return getServerSession(); }` };
    const open = (from: string, spec: string) => ((p) => (files[p] === undefined ? undefined : { path: p, text: files[p] }))([spec.slice(2), `${spec.slice(2)}.ts`].find((p) => files[p] !== undefined) ?? "");
    files["a.ts"] = post(`await big(); ${remove}`, `import { big } from "./big";`);
    files["b.ts"] = post(`await big(); ${remove}`, `import { big } from "./big";`);
    const doors = ["a.ts", "b.ts"].map((file) => ({ file, name: "POST", route: `/${file}` }));
    expect(await routeIssues(doors, open)).toEqual([]);
    await expect(routeIssues(doors, open, undefined, true)).rejects.toThrow(); // for who must know that it was looked at
  });

  it("does not take an amount the request chooses for a counter", async () => {
    expect(await found(post("await User.findOneAndUpdate({ _id: id }, { $inc: { credits: body.credits } });"))).toEqual(["no-sign-in"]);
  });

  it("asks for a check on everything under admin that reads the database, but not on its sign-in", async () => {
    const read = "export async function GET() { return Response.json(await prisma.user.findMany()); }";
    const at = (file: string, code = read) => found(code, {}, { file, name: "GET", route: "/api/x" });
    expect(await at("app/api/admin/users/route.ts")).toEqual(["no-sign-in"]);
    expect(await at("app/(admin)/api/users/route.ts")).toEqual(["no-sign-in"]);
    expect(await at("app/api/users/route.ts")).toEqual([]);
    expect(await at("app/api/admin/login/route.ts")).toEqual([]);
    for (const read of ["User.find({})", "client.db().collection('users').find()", "pool.query('select * from users')", "prisma.user.count()"]) expect(await at("app/api/admin/users/route.ts", `export async function GET() { return Response.json(await ${read}); }`), read).toEqual(["no-sign-in"]);
    expect(await at("app/api/admin/health/route.ts", "export const GET = () => new Response('ok');")).toEqual([]);
  });

  it("counts middleware for the routes it runs on, never for a server action", async () => {
    const middleware = (matcher: string) => `export async function middleware(request: NextRequest) { if (!(await getToken({ req: request }))) return NextResponse.redirect("/login"); }\nexport const config = { matcher: ${matcher} };`;
    const check = (matcher: string, o = {}) => found(post(remove), {}, { middleware: middleware(matcher), ...o });
    expect(await check(`["/((?!_next/static|favicon.ico).*)"]`)).toEqual([]);
    expect(await check(`["/api/:path*"]`)).toEqual([]);
    expect(await check(`["/((?!api|_next/static).*)"]`)).toEqual(["no-sign-in"]);
    expect(await check(`"/dashboard/:path*"`)).toEqual(["no-sign-in"]);
    expect(await found(`export async function remove(id: string) { ${remove} }`, {}, { file: "app/actions.ts", name: "remove", middleware: middleware(`["/(.*)"]`) })).toEqual(["no-sign-in"]);
    expect(await found(post(remove), {}, { middleware: "export const middleware = () => NextResponse.next();" })).toEqual(["no-sign-in"]);
    const every = `\nexport const config = { matcher: ["/api/:path*"] };`;
    for (const guard of [`export { default } from "next-auth/middleware";`, `export { auth as middleware } from "@/auth";`, `import NextAuth from "next-auth"; export default NextAuth(options).auth;`, "export function middleware(request) { if (!getSessionCookie(request)) return NextResponse.redirect('/login'); }", "export const middleware = authMiddleware({});", `import { guard } from "@/lib/gone"; export const middleware = (r) => guard(r);`]) expect(await found(post(remove), {}, { middleware: guard + every }), guard).toEqual([]);
    const clerk = (open: string) => `import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";\nconst isPublicRoute = createRouteMatcher(${open});\nexport default clerkMiddleware(async (auth, r) => { if (!isPublicRoute(r)) await auth.protect(); });`;
    expect(await found(post(remove), {}, { middleware: clerk(`["/", "/sign-in(.*)"]`) })).toEqual([]);
    expect(await found(post(remove), {}, { middleware: clerk(`["/", "/api(.*)"]`) })).toEqual(["no-sign-in"]);
    expect(await found(post(remove), {}, { middleware: `import { clerkMiddleware } from "@clerk/nextjs/server";\nexport default clerkMiddleware();` })).toEqual(["no-sign-in"]);
    const some = (list: string) => clerk(list).replaceAll("isPublicRoute", "isProtectedRoute").replace("!isP", "isP");
    expect(await found(post(remove), {}, { middleware: some(`["/dashboard(.*)"]`) })).toEqual(["no-sign-in"]);
    expect(await found(post(remove), {}, { middleware: some(`["/dashboard(.*)", "/api(.*)"]`) })).toEqual([]);
    expect(await found(post(remove), {}, { middleware: clerk(`["/api/x"]`).replaceAll("isPublicRoute", "isNonPublicRoute") })).toEqual([]);
  });
});

describe("no limit", () => {
  const ask = "return streamText({ model, prompt: body.question });";
  it("finds AI that anyone can use, and leaves a limit, an account and other calls alone", async () => {
    expect(await found(post(ask))).toEqual(["ai-open"]);
    expect(await found(post(`const r = await fetch("https://api.openai.com/v1/responses", { method: "POST", headers: { authorization: key } }); return r;`))).toEqual(["ai-open"]);
    expect(await found(post("return client.chat.completions.create({ messages: body.messages });"))).toEqual(["ai-open"]);
    expect(await found(post(ask, `import { check } from "@/lib/rate-limit";`).replace("return", "await check(); return"))).toEqual([]);
    expect(await found(post(`await verifyTurnstile(body.token); ${ask}`))).toEqual([]);
    expect(await found(post(`const { userId } = await auth(); ${ask}`))).toEqual([]);
    expect(await found(post(`${ask.replace("return", "const r =")} if (r instanceof RateLimitError) return;`))).toEqual(["ai-open"]);
    expect(await found(post("return fetch(HOST, { method: 'POST' });", `const HOST = "https://api.anthropic.com/v1/messages";`))).toEqual(["ai-open"]);
    for (const other of ["await prisma.responses.create({ data: body });", "const { apiKey } = await request.json(); const model = createOpenAI({ apiKey })('x'); return streamText({ model });", "const model = createOpenAI({ apiKey: body.apiKey })('x'); return streamText({ model });"]) expect(await found(post(other)), other).toEqual([]);
    expect(await found(post("const { apiKey } = await request.json(); const model = createOpenAI({ apiKey: apiKey || process.env.OPENAI_API_KEY })('x'); return streamText({ model });"))).toEqual(["ai-open"]);
    expect(await found(post("return generateImage(body.title);", `import { generateImage } from "@/lib/og";`), { "lib/og.ts": "export const generateImage = (title: string) => draw(title);" })).toEqual([]);
    expect(await found(post("await twilio.messages.create({ body: 'hi' });"))).toEqual([]);
  });

  it("finds a password that can be tried without end", async () => {
    const login = `const ok = await bcrypt.compare(body.password, user.hash); if (!ok) return Response.json({}, { status: 401 });`;
    expect(await found(post(login, `import bcrypt from "bcryptjs";`))).toEqual(["login-limit"]);
    expect(await found(post(`await loginLimiter.consume(body.email); ${login}`, `import bcrypt from "bcryptjs";`))).toEqual([]);
    expect(await found(post("await supabase.auth.signInWithPassword(body);"))).toEqual([]);
    expect(await found(post("const ok = await bcrypt.compare(body.token, row.tokenHash);", `import bcrypt from "bcryptjs";`))).toEqual([]);
    expect(await found(login.replace(/^/, `import bcrypt from "bcryptjs"; export async function GET(request) { `) + " }", {}, { name: "GET", route: "/api/x" })).toEqual([]);
  });
});

describe("a strange project", () => {
  it("stays quick, and says nothing about what is too much", async () => {
    const many = Array.from({ length: 14 }, (_, i) => `p${i}`);
    const strange = {
      header: post(`request.headers.get("a${"-signature".repeat(40_000)}!");`),
      name: post(`getUser${"FromUser".repeat(40_000)}$();`),
      word: post(`await sql\`update a set b = 1 where ${"a".repeat(80_000)}\`;`),
      turning: `export async function POST(${many.join(", ")}) { ${many.map((_, i) => `await turn(${many.map((p, j) => (j === i ? "1" : p)).join(", ")});`).join(" ")} }\nasync function turn(${many.join(", ")}) { ${many.map((_, i) => `await turn(${[...many.slice(1), "1"].map((p, j) => (j === i ? "2" : p)).join(", ")});`).join(" ")} }`,
      deep: post(`${"(() => { const a = ".repeat(150)}1${"; })()".repeat(150)};`),
      chain: `${Array.from({ length: 1000 }, (_, i) => `const f${i} = (a) => f${i + 1}(a);`).join("\n")}\n${post("await f0(id);")}`,
    };
    for (const [name, code] of Object.entries(strange)) {
      const start = performance.now();
      expect(await found(code), name).toEqual([]);
      expect(performance.now() - start, name).toBeLessThan(3000);
    }
  });
});

describe("a secret with a public name", () => {
  const secrets = (code: string) => (parseFile("a.ts", code).secrets ?? []).map(([name]) => name);
  it("leaves a setting and a value for a demo alone, and knows more services", () => {
    expect(secrets("process.env.NEXT_PUBLIC_ENABLE_OPENAI_KEY; process.env.NEXT_PUBLIC_USE_ANTHROPIC; process.env.NEXT_PUBLIC_SHOW_FORGOT_PASSWORD; process.env.NEXT_PUBLIC_DEMO_PASSWORD; process.env.NEXT_PUBLIC_PRIVATE_KEY_ID; process.env.VITE_OPENAI_API_KEY;")).toEqual([]);
    expect(secrets("process.env.NEXT_PUBLIC_GEMINI_API_KEY; process.env.NEXT_PUBLIC_PRIVATE_KEY_SEPOLIA; process.env.NEXT_PUBLIC_SUPABASE_SERVICE_KEY; process.env.NEXT_PUBLIC_RESET_PASSWORD_SECRET;")).toHaveLength(4);
  });

  it("goes by the end of the name", () => {
    expect(secrets("process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY; import.meta.env.VITE_OPENAI_API_KEY; process.env['NEXT_PUBLIC_ADMIN_PASSWORD'];")).toEqual(["NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY", "VITE_OPENAI_API_KEY", "NEXT_PUBLIC_ADMIN_PASSWORD"]);
    expect(secrets("process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; process.env.NEXT_PUBLIC_MAPBOX_TOKEN; process.env.NEXT_PUBLIC_PASSWORD_LOGIN_ENABLED; process.env.NEXT_PUBLIC_OPENAI_MODEL; process.env.OPENAI_API_KEY; const x = 'NEXT_PUBLIC_MY_SECRET';")).toEqual([]);
  });
});
