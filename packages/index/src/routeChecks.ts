import type { Issue } from "@nightdog/protocol";
import { Node, Project, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";

// Doors in the site's own code (plan 0084, steps 3 and 4): API routes and server actions without a sign-in check or a limit.
// Syntax only, like parse.ts. When it is not clear, nothing is said: a false alarm costs more than a missed one.
const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true, jsx: 4 /* preserve */ } });
const HOPS = 2; // imports followed from a handler

export interface Door {
  file: string;
  name: string; // GET, POST, … or the name of the action
  route?: string; // the URL path of an API route; none for a server action
}
export type OpenImport = (from: string, spec: string) => { path: string; text: string } | undefined;

const NOUN = "User|Session|Auth|Authenticated|Authorized|Authed|Authentication|Authorization|Admin|Login|LoggedIn|SignedIn|Permissions?|Role|Token|Jwt|JWT|Viewer|Identity|Signature|Webhook|Secret|ApiKey|Claims|Principal|Actor";
const SIGN_IN = new RegExp(`^(?:auth|protect|constructEvent(?:Async)?|timingSafeEqual|validateRequest|unauthorized|forbidden|(?:require|ensure|assert|check|verify|validate|get|with|is|has|can|current|load|fetch|authenticate|authorize)\\w*(?:${NOUN})(?:Id|Server|Safe|Cached|OrThrow|OrRedirect|OrFail|From\\w+)?|(?:require|ensure|assert|check|verify|is|has|authenticate|authorize)\\w*(?:Owner|Member|Access|Account)|authenticate|authorize|authorized)$`);
const WRAPPED = /^(?:with|auth|authed|authenticated|authorized|protected|secured?|admin|private|user)\w*(?:Action|ActionClient|Client|Procedure|Handler|Route|Auth)$/;
const HEADER = /^(?:authorization|svix-\w+|[\w-]*(?:signature|secret|token|api-?key|auth)[\w-]*)$/i;
const REFUSED = /\bunauthori[sz]ed\b|\bunauthenticated\b|\bforbidden\b|\bnot (?:authenticated|authori[sz]ed|allowed|(?:signed|logged) in)\b|\b(?:sign|log) in first\b/i;
const LIMIT = /rate[-_]?limit|limiter|throttle|turnstile|captcha|arcjet|botid|checkbot|quota|credits/i;
const AI_CALL = /^(?:generateText|streamText|generateObject|streamObject|experimental_generateImage|generateImage|generateSpeech|generateContent(?:Stream)?)$/;
const AI_CHAIN = /\.(?:chat\.completions|responses|images|audio\.\w+)\.(?:create|generate|edit|stream|parse)$|\breplicate\.(?:run|stream)$/;
const AI_HOST = /^https:\/\/(?:api\.(?:openai|anthropic|groq|mistral|replicate|x|together|perplexity|deepseek|elevenlabs|cohere)\.(?:com|ai|io|xyz)|generativelanguage\.googleapis\.com|openrouter\.ai|(?:queue\.)?fal\.run)\//;
const ONE_TIME = /token|secret|hash|otp|nonce|signature|verif|confirm|invit|unsubscri|^(?:\w+_)?code$/i; // who knows it may do it: a link in a mail
const SIGN_IN_PAGE = /^(?:login|log-in|logout|log-out|signin|sign-in|signout|sign-out|signup|sign-up|register|auth|callback)$/i;
const SERVICE = /service_?role|supabase_?secret|admin/i;

interface Seen {
  signIn: boolean; // asks who it is
  refuses: boolean; // turns someone away
  limit: boolean;
  ai: boolean;
  password: boolean;
  reads: boolean; // of a database, past its own rules
  service: boolean; // a Supabase client that skips the policies
  policies: boolean; // a Supabase query: without such a client its policies decide
}
const NOTHING: Seen = { signIn: false, refuses: false, limit: false, ai: false, password: false, reads: false, service: false, policies: false };

export function routeIssues(doors: Door[], open: OpenImport, middleware?: { path: string; text: string }): Issue[] {
  const files = new Map<string, SourceFile | undefined>();
  const load = (path: string, text: string) => {
    if (!files.has(path)) files.set(path, project.createSourceFile(`/${path}`, text, { overwrite: true }));
    return files.get(path)!;
  };
  const opened = new Map<string, string | undefined>();
  const importOf = (sf: SourceFile, spec: string) => {
    const from = sf.getFilePath().slice(1);
    const key = `${from}\n${spec}`;
    if (!opened.has(key)) {
      const hit = open(from, spec);
      if (hit) load(hit.path, hit.text);
      opened.set(key, hit?.path);
    }
    const path = opened.get(key);
    return path === undefined ? undefined : files.get(path);
  };

  // The declaration an exported name stands for, also through a file that only passes it on.
  const exported = (sf: SourceFile, name: string, depth = 0): Node | undefined => {
    if (name === "default") {
      const fn = sf.getFunctions().find((f) => f.isDefaultExport()) ?? sf.getExportAssignment((e) => !e.isExportEquals())?.getExpression();
      return Node.isIdentifier(fn) ? local(sf, fn.getText()) : fn;
    }
    const own = local(sf, name);
    if (own || depth > 3) return own;
    for (const d of sf.getExportDeclarations()) {
      const named = d.getNamedExports().find((e) => (e.getAliasNode() ?? e.getNameNode()).getText() === name);
      if (!named && d.getNamedExports().length) continue;
      const spec = d.getModuleSpecifierValue();
      const target = named?.getNameNode().getText() ?? name;
      const hit = spec === undefined ? local(sf, target) : ((other) => other && exported(other, target, depth + 1))(importOf(sf, spec));
      if (hit) return hit;
    }
    return undefined;
  };
  // What a name in this file stands for, here or in the file it is imported from.
  const target = (id: Node): { node: Node; hop: 0 | 1 } | undefined => {
    const sf = id.getSourceFile();
    const own = local(sf, id.getText());
    if (own) return { node: own, hop: 0 };
    const from = importsOf(sf).get(id.getText());
    const other = from && importOf(sf, from[0]);
    const node = other && exported(other, from[1]);
    return node && { node, hop: 1 };
  };

  // Everything a handler uses: its own code and the declarations it names, up to HOPS files away.
  const look = (start: Node): Seen => {
    const reached = new Map<Node, number>([[start, 0]]);
    const s = { ...NOTHING };
    for (const [node, hops] of reached) {
      const own = factsOf(node);
      for (const k of Object.keys(s) as (keyof Seen)[]) s[k] ||= own.seen[k];
      for (const [to, hop] of own.names()) if (!reached.has(to) && hops + hop <= HOPS) reached.set(to, hops + hop);
    }
    if (s.policies && s.service) s.reads = true;
    return s;
  };

  // One declaration by itself, looked at once: many handlers share the same helpers.
  const facts = new Map<Node, { seen: Seen; names: () => Map<Node, 0 | 1> }>();
  const factsOf = (node: Node) => {
    const known = facts.get(node);
    if (known) return known;
    const s = { ...NOTHING };
    const ids = new Map<string, Node>();
    let names: Map<Node, 0 | 1> | undefined;
    facts.set(node, {
      seen: s,
      names: () => (names ??= new Map([...ids.values()].flatMap((id) => ((to) => (to ? [[to.node, to.hop] as const] : []))(target(id))))),
    });
    node.forEachDescendant((n) => {
        if (Node.isIdentifier(n)) {
          if (!propertyName(n)) ids.set(n.getText(), n);
          const name = n.getText();
          if (LIMIT.test(name)) s.limit = true;
          if (WRAPPED.test(name) && !Node.isPropertyAssignment(n.getParent())) s.signIn = true;
          if (SERVICE.test(name)) s.service = true;
          const from = propertyName(n) ? undefined : importsOf(n.getSourceFile()).get(name)?.[0];
          if (from && LIMIT.test(from)) s.limit = true;
          if (from && SERVICE.test(from)) s.service = true;
        } else if (Node.isCallExpression(n)) {
          const [name, callee] = [nameOf(n), n.getExpression().getText().replace(/\s+/g, "")];
          const first = n.getArguments()[0];
          const text = Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first) ? first.getLiteralText() : undefined;
          if (SIGN_IN.test(name)) s.signIn = true;
          if (name === "get" || name === "has") {
            if (text && HEADER.test(text) && /header/i.test(callee)) s.signIn = true;
            // `cookies.get(name)` alone is how a Supabase client is made; a cookie by its own name is looked at for a reason.
            if (/cookie/i.test(callee) && first && !/^(?:name|key)$/.test(first.getText())) s.signIn = true;
          }
          if (AI_CALL.test(name) || AI_CHAIN.test(callee) || (/\.messages\.(?:create|stream)$/.test(callee) && uses(n, /anthropic/i)) || (name === "fetch" && first && AI_HOST.test(first.getText().slice(1)))) s.ai = true;
          if ((/^compare(?:Sync)?$/.test(name) && uses(n, /bcrypt/)) || (name === "verify" && uses(n, /argon2/))) s.password = true;
          if (name === "from" && text !== undefined && !/^(?:Array|Buffer|\w*Array)\.from$/.test(callee)) s.policies = true;
          if (database(n)) s.reads = true;
        } else if (Node.isNewExpression(n)) {
          if (/^Chat(?:OpenAI|AzureOpenAI|Anthropic|Google\w*|Vertex\w*|Groq|Mistral\w*|XAI|DeepSeek)$/.test(n.getExpression().getText())) s.ai = true; // LangChain
        } else if (Node.isBinaryExpression(n) && /^[!=]==?$/.test(n.getOperatorToken().getText())) {
          const env = /process\.env\.(\w+)|process\.env\[["'](\w+)["']\]/.exec(n.getText());
          // A route that only answers on your own computer is no open door; `secure: NODE_ENV === "production"` says nothing.
          if (env && (!/^(?:NODE|VERCEL)_/.test(env[1] ?? env[2]) || n.getFirstAncestorByKind(SyntaxKind.IfStatement)?.getExpression().containsRange(n.getPos(), n.getEnd()))) s.signIn = true;
        } else if (Node.isPropertyAccessExpression(n)) {
          if (/^authorization$/i.test(n.getName()) && /headers\??$/i.test(n.getExpression().getText())) s.signIn = true;
        } else if (Node.isNumericLiteral(n)) {
          if (/^40[13]$/.test(n.getText()) && !Node.isBinaryExpression(n.getParent())) s.refuses = true;
        } else if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) {
          if (REFUSED.test(n.getLiteralText())) s.refuses = true;
        } else if (Node.isTaggedTemplateExpression(n) && /(?:^|\.)(?:sql|\$queryRaw|\$executeRaw)$/.test(n.getTag().getText())) s.reads = true;
    });
    return facts.get(node)!;
  };

  // The first change of a row that the request itself chooses: a parameter, or something read from it, stands in the filter.
  const chosenWrite = (start: Node, service: boolean): boolean => {
    const done = new Set<string>();
    const visit = (fn: Node, names: Set<string>, hops: number): boolean => {
      const id = `${fn.getSourceFile().getFilePath()}:${fn.getPos()}:${[...names].sort()}`;
      if (done.has(id)) return false;
      done.add(id);
      const from = (n: Node | undefined): boolean => !!n && [n, ...n.getDescendants()].some((d) => Node.isIdentifier(d) && names.has(d.getText()) && !propertyName(d));
      for (let grown = -1; grown !== names.size; ) {
        grown = names.size;
        fn.forEachDescendant((n) => {
          if (Node.isVariableDeclaration(n) || Node.isForOfStatement(n)) {
            const value = Node.isVariableDeclaration(n) ? n.getInitializer() : n.getExpression();
            const into = Node.isVariableDeclaration(n) ? n.getNameNode() : n.getInitializer();
            if (from(value) && !makesRow(value!)) for (const name of bound(into)) names.add(name);
          } else if ((Node.isArrowFunction(n) || Node.isFunctionExpression(n)) && Node.isCallExpression(n.getParent()) && from((n.getParent() as CallExpression).getExpression())) for (const p of n.getParameters()) for (const name of bound(p.getNameNode())) names.add(name);
        });
      }
      return [fn, ...fn.getDescendants()].some((n) => {
        const filter = filterOf(n, service);
        if (filter) return filter.by.some(from) && !filter.keys.some((k) => ONE_TIME.test(k));
        if (!Node.isCallExpression(n) || !Node.isIdentifier(n.getExpression())) return false;
        const given = n.getArguments().map(from);
        const to = given.some(Boolean) ? target(n.getExpression()) : undefined;
        const called = to && hops + to.hop <= HOPS ? functionOf(to.node) : undefined;
        return !!called && visit(called, new Set(called.getParameters().flatMap((p, i) => (given[i] ? bound(p.getNameNode()) : []))), hops + to!.hop);
      });
    };
    const fn = functionOf(start);
    const entries = fn ? [fn] : start.getDescendants().filter((n) => Node.isArrowFunction(n) || Node.isFunctionExpression(n)); // withSomething(async (req) => …)
    return entries.some((f) => visit(f, new Set(f.getParameters().flatMap((p) => bound(p.getNameNode()))), 0));
  };

  try {
    const guard = middleware && look(load(middleware.path, middleware.text));
    const covers = middleware ? matcherOf(load(middleware.path, middleware.text)) : () => false;
    const check = (door: Door): Issue[] => {
      const other = open(door.file, `./${door.file.split("/").pop()}`);
      if (!other) return [];
      const start = exported(load(other.path, other.text), door.name);
      if (!start) return [];
      const seen = look(start);
      const before = door.route !== undefined && covers(door.route) ? guard! : undefined;
      const limit = seen.limit || !!before?.limit;
      const checked = seen.signIn || !!before?.signIn;
      const what = door.route === undefined ? `the action ${door.name}` : `${door.name} ${door.route}`;
      const issue = (rule: string, title: string, fix: string): Issue => ({
        key: `access:${rule}:${door.file}#${door.name}`,
        source: "access",
        severity: "warning",
        title,
        place: { file: door.file, line: start.getStartLineNumber() },
        area: "security",
        fix,
      });
      const out: Issue[] = [];
      if (!checked && !seen.refuses && !seen.password) {
        const folders = door.file.split("/").map((p) => p.replace(/^\((.*)\)$/, "$1"));
        const admin = folders.includes("admin") && !folders.some((p) => SIGN_IN_PAGE.test(p)) && !SIGN_IN_PAGE.test(door.name) && seen.reads;
        if (admin || chosenWrite(start, seen.service))
          out.push(
            issue(
              "no-sign-in",
              `No sign-in check on ${what}`,
              `${door.route === undefined ? "A server action is a public address too: anyone can call it, also when the page around it needs an account." : "Anyone who knows the address can call it."} Check who is asking before anything else, with the way of signing in this project already has, and answer 401 without a user. Then check that the row belongs to that user, or that the user is an admin: being signed in alone is not enough. If this is meant to be open, or something outside the code protects it, leave it and say so.`,
            ),
          );
        if (seen.ai && !limit)
          out.push(
            issue(
              "ai-open",
              `Anyone can use your AI credit through ${what}`,
              "It calls an AI provider for whoever asks, and there is no sign-in check and no limit in the code. Ask for an account, or allow a number of questions per visitor per hour (a rate limiter the project already has, else one that fits its host). Also cap the length of the question and of the answer, and tell me to set a monthly limit at the provider. A limit set at the host cannot be seen from the code.",
            ),
          );
      }
      if (seen.password && !limit && !seen.signIn)
        out.push(issue("login-limit", `No limit on sign-in attempts at ${what}`, "It compares a password itself, and nothing in the code stops someone from trying thousands. Allow a few attempts per account and per visitor in a quarter of an hour, and give the same answer for a wrong name and a wrong password. A limit set at the host cannot be seen from the code."));
      return out;
    };
    return doors.flatMap((door) => {
      try {
        return check(door);
      } catch {
        return []; // one odd file never hides the others
      }
    });
  } finally {
    for (const sf of files.values()) if (sf) project.removeSourceFile(sf);
    names.clear();
  }
}

const names = new Map<SourceFile, Map<string, [spec: string, name: string]>>(); // per run: the imports of a file by their name there
function importsOf(sf: SourceFile) {
  const hit = names.get(sf);
  if (hit) return hit;
  const out = new Map<string, [string, string]>();
  for (const d of sf.getImportDeclarations()) {
    const spec = d.getModuleSpecifierValue();
    const [def, all] = [d.getDefaultImport(), d.getNamespaceImport()];
    if (def) out.set(def.getText(), [spec, "default"]);
    if (all) out.set(all.getText(), [spec, "*"]);
    for (const n of d.getNamedImports()) out.set((n.getAliasNode() ?? n.getNameNode()).getText(), [spec, n.getName()]);
  }
  names.set(sf, out);
  return out;
}
const local = (sf: SourceFile, name: string): Node | undefined => sf.getFunction(name) ?? sf.getVariableDeclaration(name) ?? sf.getClass(name);
const uses = (n: Node, spec: RegExp) => [...importsOf(n.getSourceFile()).values()].some(([s]) => spec.test(s));
const nameOf = (c: CallExpression) => ((e) => (Node.isPropertyAccessExpression(e) ? e.getName() : e.getText()))(c.getExpression());
// `b` in `a.b` and in `{ b: 1 }`: a name of something else's part, not of a value here.
const propertyName = (id: Node) => ((p) => (Node.isPropertyAccessExpression(p) && p.getNameNode() === id) || (Node.isPropertyAssignment(p) && p.getNameNode() === id) || (Node.isBindingElement(p) && p.getPropertyNameNode() === id))(id.getParent());
const bound = (n: Node | undefined): string[] => (!n ? [] : Node.isIdentifier(n) ? [n.getText()] : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName()).concat(n.getDescendantsOfKind(SyntaxKind.VariableDeclaration).map((d) => d.getName())));
const functionOf = (n: Node | undefined) => {
  const f = Node.isVariableDeclaration(n) ? n.getInitializer() : n;
  return Node.isFunctionDeclaration(f) || Node.isArrowFunction(f) || Node.isFunctionExpression(f) ? f : undefined;
};
// A row this request just made is its own, also when it was made from what was sent (a form that saves, then marks it as mailed).
// And what another service gives back for an id is that service's word, not the visitor's (a Stripe checkout session).
const makesRow = (value: Node) => [value, ...value.getDescendants()].some((n) => Node.isCallExpression(n) && /^(?:insert|create|upsert|save|add|register|submit|retrieve)/i.test(nameOf(n)) && !/^createHash|^create\w*Client/i.test(nameOf(n)));

const objectArg = (c: CallExpression) => ((a) => (Node.isObjectLiteralExpression(a) ? a : undefined))(c.getArguments()[0]);
const database = (c: CallExpression) =>
  /^(?:findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|findOne|findAll|findById|findByID|aggregate|groupBy|deleteMany|updateMany|createMany|selectFrom|deleteFrom|insertInto|updateTable)$/.test(nameOf(c)) ||
  (/^(?:find|create|update|delete|count)$/.test(nameOf(c)) && !!objectArg(c)?.getProperty("collection")) ||
  (/^(?:select|insert|update|delete)$/.test(nameOf(c)) && /^(?:db|tx|database|drizzle)$/i.test(/^\w+/.exec(c.getExpression().getText())?.[0] ?? ""));

// The part of an update or delete that says which rows, for the ways to write one that are common in Next.js.
function filterOf(n: Node, service: boolean): { by: Node[]; keys: string[] } | undefined {
  const sql = Node.isTaggedTemplateExpression(n) ? n.getTemplate().getText() : Node.isCallExpression(n) && /^(?:query|execute|run|unsafe|prepare)$/.test(nameOf(n)) ? n.getArguments()[0]?.getText() : undefined;
  if (sql && /^.\s*(?:update\s+\S+\s+set|delete\s+from)\b/i.test(sql)) {
    const where = /\bwhere\b[^]*$/i.exec(sql)?.[0] ?? "";
    return { by: Node.isCallExpression(n) ? n.getArguments() : [n], keys: where.match(/\w+(?=\s*=)/g) ?? [] };
  }
  if (!Node.isCallExpression(n)) return undefined;
  const [name, callee, args] = [nameOf(n), n.getExpression(), n.getArguments()];
  if (/^(?:findByIdAnd|findOneAnd)(?:Update|Delete|Remove|Replace)$|^(?:update|delete|replace)One$/.test(name)) return { by: args.slice(0, 1), keys: keysIn(args[0]) };
  if (!/^(?:update|delete|updateMany|deleteMany|deleteFrom|updateTable)$/.test(name) || !Node.isPropertyAccessExpression(callee)) return undefined;
  const object = objectArg(n);
  const where = object?.getProperty("where") ?? (object?.getProperty("collection") ? object.getProperty("id") : undefined);
  if (where) {
    if (/overrideAccess:\s*false|\bincrement:/.test(object!.getText())) return undefined; // Payload's own rules decide; a counter is for everyone
    return { by: [where], keys: keysIn(where) };
  }
  const receiver = callee.getExpression();
  if (Node.isCallExpression(receiver) && nameOf(receiver) === "doc") return { by: receiver.getArguments(), keys: [] };
  const supabase = Node.isCallExpression(receiver) && nameOf(receiver) === "from";
  if (supabase && !service) return undefined; // the policies decide, and accessChecks.ts looks at those
  const by: Node[] = [];
  for (let at: Node = n; ; ) {
    const [dot, call] = [at.getParent(), at.getParent()?.getParent()];
    if (!Node.isPropertyAccessExpression(dot) || !Node.isCallExpression(call)) break;
    if (supabase ? !/^(?:select|single|maybeSingle|order|limit|throwOnError|then)$/.test(dot.getName()) : dot.getName() === "where") by.push(...call.getArguments());
    at = call;
  }
  return by.length ? { by, keys: by.flatMap(keysIn) } : undefined;
}
const keysIn = (n: Node | undefined): string[] =>
  !n ? [] : [n, ...n.getDescendants()].flatMap((d) => (Node.isStringLiteral(d) ? [d.getLiteralText()] : Node.isPropertyAssignment(d) || Node.isShorthandPropertyAssignment(d) ? [d.getName()] : Node.isPropertyAccessExpression(d) ? [d.getName()] : []));

// Does the middleware run for this path? By the fixed start of each matcher and what it leaves out.
// shortcut: which paths it then asks to sign in for is not read; it counts for every path it runs on.
function matcherOf(sf: SourceFile): (path: string) => boolean {
  const list = (sf.getVariableDeclaration("config")?.getDescendantsOfKind(SyntaxKind.StringLiteral) ?? []).map((s) => s.getLiteralText()).filter((t) => t.startsWith("/"));
  if (!list.length) return () => true;
  return (path) =>
    list.some((m) => {
      const start = /^[^:(*]*/.exec(m)![0];
      const not = /\(\?!([^)]*)/.exec(m)?.[1].split("|") ?? [];
      return `${path}/`.startsWith(start) && !not.some((n) => n && path.slice(start.length).startsWith(n));
    });
}
