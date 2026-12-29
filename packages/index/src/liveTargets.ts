import type { Collection, Field, IndexedFile, LiveCollection, LiveLogin, LiveRoute, LiveTargets, Route } from "@nightdog/protocol";
import { setImmediate } from "node:timers/promises";
import { Node, Project, SyntaxKind, type SourceFile } from "ts-morph";
import { routeOf, stringProp } from "./parse.ts";
import { hookless } from "./payloadReads.ts";
import { DOES, handler, literal, PATH_DOES, reachOf, scoped, unwrap, words, type Reach, type Reader } from "./readsOnly.ts";
import { doorReader, functionOf, HOPS, importsOf, nameOf, uses, type OpenImport } from "./routeChecks.ts";

// What the live check (plan 0088, step 5) may ask of the real site, read from the code. The other way round from routeChecks.ts:
// there doubt means silence, here doubt means that an address is not asked for.

const USER = [/^e-?mail(?:_?address)?$/i, /^user_?name$/i, /^(?:user|login|identifier)$/i];
const PASSWORD = /^(?:pass(?:word|phrase|wd)?|pwd|pw|pin|secret)$/i;
const MAILS = /resend|nodemailer|postmark|sendgrid|mailgun|mailjet|brevo|loops|twilio|messagebird|vonage|client-ses|client-sns|plunk|novu/i;
const MAIL_WORD = /\b(?:send\w*|mail|mailer|sms|otp|notify|notification)\b/;
const ACCOUNT = /user|account|member|customer|staff|admin|profile|person|employee|client/i;

// The names under which a route takes an account and its password from the JSON it gets.
function loginOf(r: Reader, start: Node, reach: Reach): { user: string; password: string } | undefined {
  // A try may only look: no account made on the way, no mail or text message.
  for (const n of reach.nodes) {
    const from = Node.isIdentifier(n) ? importsOf(n.getSourceFile()).get(n.getText()) : undefined;
    if (from && (MAILS.test(from[0]) || MAIL_WORD.test(words(from[1])))) return undefined;
    if (Node.isNewExpression(n) && MAILS.test(n.getExpression().getText())) return undefined;
    if (/^\W*insert\s+into\s+\W?\w*(?:user|account|member|customer|staff|admin)/i.test(literal(n) ?? (Node.isTemplateExpression(n) ? n.getHead().getLiteralText() : ""))) return undefined;
    if (!Node.isCallExpression(n)) continue;
    const [name, text] = [nameOf(n), n.getExpression().getText().slice(-300)];
    if (name === "formData" || MAIL_WORD.test(words(name)) || /queue|inngest|qstash|\.(?:enqueue|dispatch|trigger|publish)$/i.test(text)) return undefined;
    if (/^(?:hash|hashSync|genSalt|genSaltSync)$/.test(name) && uses(n, /bcrypt|argon2/)) return undefined; // a password is being kept: a new account
    if (/^(?:create|insert|upsert|register|add|save|new|signUp|sign_up)/i.test(name) && ACCOUNT.test(`${text} ${n.getArguments()[0]?.getText().slice(0, 200) ?? ""}`) && !/client$/i.test(name) && !/session|token|cookie|attempt|\blogs?\b|audit|jwt/i.test(text)) return undefined;
    if (name === "fetch" || /^(?:axios|ky|got|undici|needle|superagent|node-fetch|ofetch|(?:node:)?https?)$/.test(importsOf(n.getSourceFile()).get(/^\w+/.exec(n.getText())?.[0] ?? "")?.[0] ?? "")) {
      if (!/turnstile|recaptcha|hcaptcha/i.test(n.getArguments()[0]?.getText() ?? "")) return undefined;
    }
  }
  // Each function with what its names hold: a field of the body, or the body itself ("").
  const fields = new Set<string>();
  let password: string | undefined;
  const done = new Set<Node>();
  const go = (fn: Node, given: Map<string, string>, hops: number): void => {
    if (done.has(fn)) return;
    done.add(fn);
    const names = new Map(given);
    const value = (n: Node | undefined): string | undefined => {
      const v = unwrap(n);
      if (Node.isIdentifier(v)) return names.get(v.getText());
      if (Node.isPropertyAccessExpression(v)) {
        if (value(v.getExpression()) !== "") return undefined;
        if (v.getName() === "data") return ""; // safeParse(body).data
        fields.add(v.getName());
        return v.getName();
      }
      if (Node.isBinaryExpression(v) && /^(?:\?\?|\|\|)$/.test(v.getOperatorToken().getText())) return value(v.getLeft());
      if (!Node.isCallExpression(v)) return undefined;
      const [at, name] = [v.getExpression(), nameOf(v)];
      if (name === "json" && Node.isPropertyAccessExpression(at) && /^(?:req|request|_?req(?:uest)?\w*)$/i.test(at.getExpression().getText())) return "";
      if (/^(?:safeParse|parse|parseAsync|safeParseAsync)$/.test(name) || name === "String") return value(v.getArguments()[0]);
      if (/^(?:trim|toLowerCase|toString|normalize|catch)$/.test(name) && Node.isPropertyAccessExpression(at)) return value(at.getExpression());
      return undefined;
    };
    const take = (pattern: Node | undefined, from: string) => {
      if (Node.isIdentifier(pattern)) names.set(pattern.getText(), from);
      if (from !== "" || !Node.isObjectBindingPattern(pattern)) return;
      for (const e of pattern.getElements()) {
        const field = (e.getPropertyNameNode()?.getText() ?? e.getName()).replace(/^["']|["']$/g, "");
        const inner = e.getNameNode();
        if (field === "data") take(inner, "");
        else if (Node.isIdentifier(inner) && !e.getDotDotDotToken()) {
          names.set(inner.getText(), field);
          fields.add(field);
        }
      }
    };
    fn.forEachDescendant((n) => {
      r.spend();
      if (Node.isVariableDeclaration(n)) {
        const from = value(n.getInitializer());
        if (from !== undefined) take(n.getNameNode(), from);
      } else if (Node.isBinaryExpression(n) && n.getOperatorToken().getText() === "=" && Node.isIdentifier(n.getLeft())) {
        const from = value(n.getRight());
        if (from !== undefined) names.set(n.getLeft().getText(), from);
      } else if (Node.isPropertyAccessExpression(n)) value(n);
      else if (Node.isCallExpression(n)) {
        const [at, name, args] = [n.getExpression(), nameOf(n), n.getArguments()];
        if (/^compare(?:Sync)?$/.test(name) && uses(n, /bcrypt/)) password ??= value(args[0]);
        else if (name === "verify" && uses(n, /argon2/)) password ??= value(args[1]);
        const to = Node.isIdentifier(at) ? (scoped(at) ? undefined : r.target(at)) : Node.isPropertyAccessExpression(at) ? r.member(at) : undefined;
        const called = to && hops + to.hop <= HOPS ? functionOf(to.node) : undefined;
        if (!called) return;
        const into = new Map<string, string>();
        called.getParameters().forEach((p, i) => {
          const [arg, pattern] = [unwrap(args[i]), p.getNameNode()];
          const from = value(arg);
          if (from === "" && Node.isObjectBindingPattern(pattern)) for (const e of pattern.getElements()) into.set(e.getName(), e.getPropertyNameNode()?.getText() ?? e.getName());
          else if (from !== undefined && Node.isIdentifier(pattern)) into.set(pattern.getText(), from);
          else if (Node.isObjectLiteralExpression(arg) && Node.isObjectBindingPattern(pattern))
            for (const e of pattern.getElements()) {
              const part = arg.getProperty(e.getPropertyNameNode()?.getText() ?? e.getName());
              const f = Node.isPropertyAssignment(part) ? value(part.getInitializer()) : Node.isShorthandPropertyAssignment(part) ? names.get(part.getName()) : undefined;
              if (f) into.set(e.getName(), f);
            }
        });
        for (const f of into.values()) if (f) fields.add(f);
        if (into.size) go(called, into, hops + to!.hop);
      }
    });
  };
  const fn = functionOf(start);
  if (!fn) return undefined;
  go(fn, new Map(), 0);
  const user = USER.map((k) => [...fields].find((f) => k.test(f))).find(Boolean);
  return user && password && PASSWORD.test(password) && user !== password ? { user, password } : undefined;
}

const SIGN_IN_PAGE = /^(?:login|log-in|signin|sign-in|admin|administrator|dashboard|backoffice|back-office|cms|studio|staff|manage|management|panel|control-panel|admin-panel|admin-login)$/i;

export interface LiveSource {
  files: IndexedFile[];
  collections: Collection[];
  tables: LiveTargets["tables"];
  open: OpenImport;
  read: (path: string) => string | undefined; // a file of the project
}

export async function liveTargets({ files, collections, tables, open, read }: LiveSource): Promise<LiveTargets> {
  const routes = files.flatMap((f) => routeOf(f) ?? []);
  const guard = files.find((f) => /^(?:src\/)?(?:middleware|proxy)\.(?:ts|js|mjs)$/.test(f.path));
  // Middleware that answers with another address: then a path does not say which code runs.
  const next = /\brewrite\b/.test((guard && read(guard.path)) ?? "") ? undefined : nextConfig(["ts", "mjs", "js", "mts", "cjs"].map((e) => read(`next.config.${e}`)).find((t) => t !== undefined));
  const url = (path: string) => (path === "/" ? next!.base || "/" : next!.base + path) + (next!.slash && path !== "/" ? "/" : "");
  const fixed = (path: string) => /^\/[\w./~-]*$/.test(path) && !path.includes(".."); // no parameter, slot or intercepted route
  const reader = doorReader(open, guard && open(guard.path, `./${guard.path.split("/").pop()}`));
  const configs = files.filter((f) => f.named.payload?.includes("buildConfig")).map((f) => f.path);
  const mayFind = collections.length || configs.length ? hookless(reader, collections, configs) : undefined;

  const found: LiveRoute[] = [];
  const logins: LiveLogin[] = [];
  let last = performance.now();
  const pause = async () => {
    if (performance.now() - last > 30) last = (await setImmediate(), performance.now()); // the app stays usable
  };
  const twice = (r: Route) => routes.some((o) => o !== r && o.kind === r.kind && o.path === r.path); // which one answers is not certain
  for (const route of next ? routes : []) {
    if (route.kind !== "api" || !fixed(route.path) || twice(route)) continue;
    if (reader.full()) break;
    const does = words(route.path);
    try {
      if (route.methods!.includes("GET") && !DOES.test(does) && !PATH_DOES.test(does)) {
        const hit = reader.read({ file: route.file, name: "GET", route: route.path });
        if (hit && !hit.seen.ai && handler(reader, hit.start) && reachOf(reader, hit.start, mayFind).reads)
          found.push({ path: url(route.path), file: route.file, admin: route.file.split("/").some((p) => /^\(?admin\)?$/.test(p)), checked: hit.checked });
      }
      if (route.methods!.includes("POST") && !DOES.test(does) && !/\b(?:register|sign ?up|create|new|change|confirm|forgot)\b/.test(does)) {
        const hit = reader.read({ file: route.file, name: "POST", route: route.path });
        if (hit?.seen.password && !hit.seen.signIn) {
          const reach = reachOf(reader, hit.start, mayFind, { first: false });
          const names = reach.whole && loginOf(reader, hit.start, reach);
          if (names) logins.push({ path: url(route.path), file: route.file, ...names });
        }
      }
    } catch {} // too much to look at, or an odd file: not asked for
    await pause();
  }
  const pages = new Set<string>();
  for (const r of next ? routes : []) {
    const path = r.path.replace(/\/\[\[\.\.\.[^\]]*\]\]$/, ""); // `/sign-in/[[...rest]]` also answers at /sign-in
    if (r.kind !== "page" || !fixed(path) || !SIGN_IN_PAGE.test(path.split("/").at(-1)!) || twice(r)) continue;
    if (drawsOnly(reader, r.file, files, mayFind, /log-?in|sign-?in/i.test(path.split("/").at(-1)!))) pages.add(url(path));
    await pause();
  }

  const api = configs.length && next ? payloadPrefix(read(configs[0])) : undefined;
  const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
  const own = new Map(collections.filter((c) => !c.global).map((c) => [c.slug, c]));
  const listed = [...own.values()].filter((c) => mayFind!(c.slug));
  const gets = routes.filter((r) => r.kind === "api" && !r.file.split("/").includes("(payload)") && r.methods!.includes("GET") && !found.some((f) => f.file === r.file)).length;
  return {
    routes: found.sort(byPath),
    logins: logins.sort(byPath),
    pages: [...pages].sort(),
    tables,
    collections: listed.map((c): LiveCollection => ({ slug: c.slug, file: c.file, auth: !!c.auth, fields: [...new Set(fieldNames(c.fields))] })),
    ...(api ? { payloadApi: next!.base + api } : {}),
    left: { routes: gets, collections: own.size - listed.length },
  };
}

// Drawing this page, and what stands around it, only reads. A page for signing in stays when that is not clear, unless it plainly writes.
function drawsOnly(r: Reader, file: string, files: IndexedFile[], mayFind: Parameters<typeof reachOf>[2], signIn: boolean): boolean {
  const folders = file.split("/").slice(0, -1);
  const around = files.filter((f) => /^(?:layout|template)\.(?:tsx|ts|jsx|js)$/.test(f.path.split("/").at(-1)!) && folders.join("/").concat("/").startsWith(f.path.split("/").slice(0, -1).join("/") + "/"));
  // Payload's own admin, which it generates itself.
  if (folders.includes("(payload)") && files.find((f) => f.path === file)?.imports.some((i) => i.startsWith("@payloadcms/next"))) return true;
  try {
    for (const path of [file, ...around.map((f) => f.path)]) {
      const sf = r.source(path);
      if (!sf) return signIn;
      for (const name of ["default", "generateMetadata", "generateViewport"]) {
        const start = r.exported(sf, name);
        if (!start && name !== "default") continue;
        if (!start) return signIn;
        const reach = reachOf(r, start, mayFind, { first: !signIn, page: true });
        if (signIn ? reach.writes : !reach.reads) return false;
      }
    }
    return true;
  } catch {
    return signIn;
  }
}

const fieldNames = (fields: Field[]): string[] => fields.flatMap((f) => [f.name, ...fieldNames(f.fields ?? [])]).filter(Boolean);

const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
function parsed<T>(text: string, get: (sf: SourceFile) => T): T {
  const sf = project.createSourceFile("/config.ts", text, { overwrite: true });
  try {
    return get(sf);
  } finally {
    project.removeSourceFile(sf);
  }
}
// Every value a config file gives a key. undefined among them: one that cannot be read.
const valuesOf = (sf: SourceFile, key: string): (string | undefined)[] =>
  sf.getDescendantsOfKind(SyntaxKind.Identifier).flatMap((id) => {
    if (id.getText() !== key) return [];
    const p = id.getParent();
    if (Node.isVariableDeclaration(p) || (Node.isPropertyAccessExpression(p) && !(Node.isBinaryExpression(p.getParent()) && (p.getParent() as Node).getText().startsWith(`${p.getText()} =`)))) return [];
    const v = Node.isPropertyAssignment(p) && p.getNameNode() === id ? unwrap(p.getInitializer()) : Node.isShorthandPropertyAssignment(p) ? id : undefined;
    const value = Node.isIdentifier(v) ? unwrap(sf.getVariableDeclaration(v.getText())?.getInitializer()) : v;
    if (value?.getText() === "false") return []; // of one redirect
    return [literal(value)];
  });

// Where Next.js puts every address. undefined: it says so in a way that cannot be read, and then no address is certain.
function nextConfig(text: string | undefined): { base: string; slash: boolean } | undefined {
  if (!text) return { base: "", slash: false };
  return parsed(text, (sf) => {
    if (/["'`]basePath["'`]|\bbeforeFiles\b/.test(text)) return undefined; // a rewrite before the site's own routes
    const bases = valuesOf(sf, "basePath");
    if (bases.length > 1 || bases.some((b) => b === undefined || (b && !/^\/[\w./-]*[\w-]$/.test(b)))) return undefined;
    return { base: bases[0] ?? "", slash: /\btrailingSlash:\s*true\b/.test(text) };
  });
}

function payloadPrefix(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return parsed(text, (sf) => {
    const config = sf.getDescendantsOfKind(SyntaxKind.CallExpression).find((c) => nameOf(c) === "buildConfig")?.getArguments()[0];
    if (!Node.isObjectLiteralExpression(config)) return undefined;
    const routes = config.getProperty("routes");
    if (!routes) return "/api";
    if (!Node.isPropertyAssignment(routes)) return undefined;
    const object = unwrap(routes.getInitializer());
    if (!Node.isObjectLiteralExpression(object) || object.getProperties().some((p) => Node.isSpreadAssignment(p))) return undefined;
    if (!object.getProperty("api")) return "/api";
    const api = stringProp(object, "api");
    return api && /^\/[\w./-]*[\w-]$/.test(api) ? api : undefined;
  });
}
