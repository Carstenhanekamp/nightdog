import type { Issue } from "@nightdog/protocol";
import { setImmediate } from "node:timers/promises";
import { Node, Project, SyntaxKind, type BinaryExpression, type CallExpression, type ObjectLiteralExpression, type PropertyAccessExpression, type SourceFile } from "ts-morph";

// Doors in the site's own code (plan 0084, steps 3 and 4): API routes and server actions without a sign-in check or a limit.
// Syntax only, like parse.ts. When it is not clear, nothing is said: a false alarm costs more than a missed one.
export const HOPS = 2; // imports followed from a handler
// Work in parts of the code looked at, so that a strange project never keeps the app busy: past it, nothing is said about that door, or the rest.
const [DOOR_WORK, ALL_WORK, FILE_SIZE] = [150_000, 15_000_000, 500_000];

export interface Door {
  file: string;
  name: string; // GET, POST, … or the name of the action
  route?: string; // the URL path of an API route; none for a server action
}
export type OpenImport = (from: string, spec: string) => { path: string; text: string } | undefined;

const NOUN = "User|Session|Auth|Authenticated|Authorized|Authed|Authentication|Authorization|Admin|Login|LoggedIn|SignedIn|Permissions?|Role|Token|Jwt|JWT|Viewer|Identity|Signature|Webhook|Secret|ApiKey|Claims|Principal|Actor|SessionCookie";
const SIGN_IN = new RegExp(`^(?:auth|protect|constructEvent(?:Async)?|timingSafeEqual|createHmac|Webhooks|jwtVerify|jwtDecrypt|\\w*auth\\w*Middleware|unauthorized|forbidden|(?:require|ensure|assert|check|verify|validate|get|with|is|has|can|current|load|fetch|unstable_get|authenticate|authorize)\\w*(?:${NOUN})(?:Id|Server|Safe|Cached|OrThrow|OrRedirect|OrFail|AppRouter|From\\w+)?|(?:require|ensure|assert|check|verify|is|has|authenticate|authorize)\\w*(?:Owner|Member|Access|Account)|authenticate|authorize|authorized)$`);
const WRAPPED = /^(?:with|auth|authed|authenticated|authorized|protected|secured?|admin|private|user)\w*(?:Action|ActionClient|Procedure|Handler|Route|Auth)$/;
const AUTH_FROM = /auth|clerk|kinde|session|workos|supertokens|descope|logto|stytch/i; // a package or file that is about signing in
export const IN_PROJECT = /^(?:\.|@\/|~|#|@?(?:lib|src|utils|server|app|helpers|services|actions|components|features|modules)\/)/; // an import from the project itself
const SENT = /^(?:authorization|svix-\w+|[\w-]+-(?:signature|hmac)[\w-]*)$/i; // headers of one kind of request only
const HEADER = /^(?:authorization|cookie|svix-\w+|[\w-]*(?:signature|secret|token|api-?key|auth)[\w-]*)$/i;
const REFUSED = /\bunauthori[sz]ed\b|\bunauthenticated\b|\bforbidden\b|\bnot (?:authenticated|authori[sz]ed|allowed|(?:signed|logged) in)\b|\b(?:sign|log) in first\b/i;
const LIMIT = /rate[-_]?limit|limiter|throttle|turnstile|captcha|arcjet|botid|checkbot|quota|credits/i;
const AI_CALL = /^(?:generateText|streamText|generateObject|streamObject|experimental_generateImage|generateImage|generateSpeech|generateContent(?:Stream)?)$/;
const AI_CHAIN = /^(?!(?:prisma|db|tx|payload|supabase)\b).*\.(?:chat\.completions|responses|images|audio\.\w+)\.(?:create|generate|edit|stream|parse)$|\breplicate\.(?:run|stream)$/;
export const AI_HOST = /^https:\/\/(?:api\.(?:openai|anthropic|groq|mistral|replicate|x|together|perplexity|deepseek|elevenlabs|cohere)\.(?:com|ai|io|xyz)|generativelanguage\.googleapis\.com|openrouter\.ai|(?:queue\.)?fal\.run)\//;
const ONE_TIME = /token|secret|hash|otp|nonce|signature|verif|confirm|invit|unsubscri|^(?:\w+_)?code$/i; // who knows it may do it: a link in a mail
const SIGN_IN_PAGE = /^(?:login|log-in|logout|log-out|signin|sign-in|signout|sign-out|signup|sign-up|register|auth|callback)$/i;
const TASTE = /theme|locale|lang|cart|sidebar|consent|currency|timezone/i; // a cookie that says nothing about who it is
// A field that goes up by one, or stock that goes down: open to everyone on purpose. Any other amount may be the visitor's choice.
const COUNTER = /^["']?(?:\w+["']?\s*:\s*\{\s*(?:increment|decrement):\s*1\b|(?:stock|quantity|inventory|available|seats)\w*["']?\s*:\s*\{\s*decrement\b|\$inc["']?\s*:\s*\{\s*[\w"'.$]+\s*:\s*-?1\s*,?\s*\}|\w+["']?\s*:[^{]*\bincrement\(\s*1\s*\)|\w+["']?\s*:\s*(?!\{)[^]*[\w)}\]]\s?\+\s?1\b[`\s]*$)/;
const SQL_COUNTER = /\bset\s+\w+\s*=\s*\w+\s*\+\s*1\s+where\b/i;
const KEPT = /token|secret|hash|otp|nonce|signature|^(?:\w+_)?code$/i; // compared with what was sent: a check
const DATABASE = /^(?:prisma|db|database|drizzle|tx|pool|sql|conn\w*|payload|supabase\w*|[A-Z]\w*)$/;
const LOOKUP = /^(?:find\w*|query|execute|where|eq|match|getDocs?)$/;
const SERVICE = /service_?role|supabase_?secret|admin/i;

interface Seen {
  signIn: boolean; // asks who it is
  unclear: boolean; // calls something of the project, or about signing in, that cannot be read
  refuses: boolean; // turns someone away
  limit: boolean;
  ai: boolean;
  ownKey: boolean; // of the visitor, for the AI
  siteKey: boolean; // of the site, when the visitor has none
  password: boolean;
  reads: boolean; // of a database, past its own rules
  service: boolean; // a Supabase client that skips the policies
  policies: boolean; // a Supabase query: without such a client its policies decide
}
const NOTHING: Seen = { signIn: false, unclear: false, refuses: false, limit: false, ai: false, ownKey: false, siteKey: false, password: false, reads: false, service: false, policies: false };

// Reads the code behind doors: what a name stands for, and what a handler does. Also for the live check (liveTargets.ts).
export function doorReader(open: OpenImport, middleware?: { path: string; text: string }) {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true, jsx: 4 /* preserve */ } });
  let [work, all] = [0, 0];
  const spend = (n = 1) => {
    work += n;
    all += n;
    if (work > DOOR_WORK) throw new TooMuch("too much to look at");
  };
  const files = new Map<string, SourceFile>();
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
      if (hit && hit.text.length <= FILE_SIZE) load(hit.path, hit.text);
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
  // The same for `orders.remove`: from a whole imported file, or from an object with functions.
  const member = (e: PropertyAccessExpression): ReturnType<typeof target> => {
    const owner = e.getExpression();
    if (!Node.isIdentifier(owner)) return undefined;
    const from = importsOf(e.getSourceFile()).get(owner.getText());
    if (from?.[1] === "*") {
      const other = importOf(e.getSourceFile(), from[0]);
      const node = other && exported(other, e.getName());
      return node && { node, hop: 1 };
    }
    const to = target(owner);
    const object = Node.isVariableDeclaration(to?.node) ? to.node.getInitializer() : undefined;
    const part = Node.isObjectLiteralExpression(object) ? object.getProperty(e.getName()) : undefined;
    if (Node.isShorthandPropertyAssignment(part)) return ((t) => t && { node: t.node, hop: (to!.hop || t.hop) as 0 | 1 })(target(part.getNameNode()));
    const node = Node.isPropertyAssignment(part) ? part.getInitializer() : part;
    return node && { node, hop: to!.hop };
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
    const envs = new Set<string>(); // names here that hold a value of the server's environment
    const isEnv = (x: Node) => /\bprocess\.env\b|\benv\.[A-Z]/.test(x.getText().slice(0, 500)) || (Node.isIdentifier(x) && (envs.has(x.getText()) || ((d) => Node.isVariableDeclaration(d) && /\bprocess\.env\b/.test(d.getInitializer()?.getText().slice(0, 500) ?? ""))(local(x.getSourceFile(), x.getText()))));
    // Against a secret of the server, or a token against the one that was kept. Against a fixed word only when it then stops: a route for your own computer.
    const compares = (b: BinaryExpression) => {
      const sides = [b.getLeft(), b.getRight()];
      if (!sides.some(isFixed)) return sides.some((x) => isEnv(x) || KEPT.test(lastName(x)));
      const when = b.getFirstAncestorByKind(SyntaxKind.IfStatement);
      const where = /^!/.test(b.getOperatorToken().getText()) || /(?:NODE|VERCEL)_ENV/.test(b.getText().slice(0, 500)); // not `AI === "openai"`, which only chooses
      return where && sides.some(isEnv) && sides.some((x) => Node.isStringLiteral(x)) && !!when?.getExpression().containsRange(b.getPos(), b.getEnd()) && stops(when.getThenStatement());
    };
    let names: Map<Node, 0 | 1> | undefined;
    node.forEachDescendant((n) => {
      spend();
      if (Node.isIdentifier(n)) {
        if (!propertyName(n)) ids.set(n.getText(), n);
        const name = short(n.getText());
        if (LIMIT.test(name) && !/(?:Error|Exception)$/.test(name)) s.limit = true;
        if (WRAPPED.test(name) && !/error/i.test(name) && !Node.isPropertyAssignment(n.getParent())) s.signIn = true;
        if (SERVICE.test(name)) s.service = true;
        const from = propertyName(n) ? undefined : importsOf(n.getSourceFile()).get(name)?.[0];
        if (from && LIMIT.test(from)) s.limit = true;
        if (from && SERVICE.test(from)) s.service = true;
      } else if (Node.isCallExpression(n)) {
        const [name, callee, at] = [short(nameOf(n)), n.getExpression().getText().slice(-500).replace(/\s+/g, ""), n.getExpression()];
        const first = n.getArguments()[0];
        const text = Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first) ? short(first.getLiteralText()) : undefined;
        // `getUser(id)` looks someone up; it does not ask who is there.
        if (SIGN_IN.test(name) && !(/^(?:get|load|fetch)(?!\w*Session)\w*$/.test(name) && first && /(?:id|email|slug|username)$/i.test(lastName(first)))) s.signIn = true;
        if (name === "validateRequest" && !first) s.signIn = true; // Lucia; with something in it, it is about the form
        if (name === "unwrap" && /webhooks/i.test(callee)) s.signIn = true;
        if (name === "verify" && (/^(?:jwt|jose|jsonwebtoken)\./i.test(callee) || uses(n, /jsonwebtoken/))) s.signIn = true;
        const from = importsOf(n.getSourceFile()).get(/^\w+/.exec(callee)?.[0] ?? "")?.[0];
        if (from && AUTH_FROM.test(from) && !IN_PROJECT.test(from)) s.unclear = true;
        if (from && IN_PROJECT.test(from) && (Node.isIdentifier(at) ? !target(at) : !DATABASE.test(/^\w+/.exec(callee)![0]) && !importOf(n.getSourceFile(), from))) s.unclear = true;
        if (name === "get" || name === "has") {
          if (text && (SENT.test(text) || (HEADER.test(text) && /header/i.test(callee)))) s.signIn = true;
          // `cookies.get(name)` alone is how a Supabase client is made; a cookie by its own name is looked at for a reason.
          if (/cookie/i.test(callee) && first && !/^(?:name|key)$/.test(first.getText()) && !TASTE.test(text ?? "")) s.signIn = true;
        }
        const url = Node.isIdentifier(first) ? ((d) => (Node.isVariableDeclaration(d) ? d.getInitializer() : undefined))(local(first.getSourceFile(), first.getText())) : first;
        const ai = (AI_CALL.test(name) && !(Node.isIdentifier(at) && target(at))) || AI_CHAIN.test(callee) || (/\.messages\.(?:create|stream)$/.test(callee) && uses(n, /anthropic/i)) || (name === "fetch" && url && AI_HOST.test(url.getText().slice(1, 200)));
        if (ai && !uses(n, /ollama/)) s.ai = true;
        if ((/^compare(?:Sync)?$/.test(name) && uses(n, /bcrypt/)) || (name === "verify" && uses(n, /argon2/))) s[name !== "verify" && first && ONE_TIME.test(lastName(first)) ? "signIn" : "password"] = true;
        if (name === "from" && text !== undefined && !/^(?:Array|Buffer|\w*Array)\.from$/.test(callee)) s.policies = true;
        if (database(n)) s.reads = true;
      } else if (Node.isNewExpression(n)) {
        if (/^Chat(?:OpenAI|AzureOpenAI|Anthropic|Google\w*|Vertex\w*|Groq|Mistral\w*|XAI|DeepSeek)$/.test(n.getExpression().getText())) s.ai = true; // LangChain
        if (n.getExpression().getText() === "Webhook") s.signIn = true;
      } else if (Node.isBinaryExpression(n) && /^[!=]==?$/.test(n.getOperatorToken().getText())) {
        if (compares(n)) s.signIn = true;
      } else if (Node.isBinaryExpression(n) && /^(?:\|\||\?\?)$/.test(n.getOperatorToken().getText())) {
        if (/key/i.test(n.getLeft().getText().slice(0, 100)) && isEnv(n.getRight())) s.siteKey = true;
      } else if (Node.isVariableDeclaration(n)) {
        const value = n.getInitializer()?.getText().slice(0, 500) ?? "";
        if (Node.isIdentifier(n.getNameNode()) && /\bprocess\.env\b/.test(value)) envs.add(n.getName());
        if (/\.json\(\)|\bbody\b/.test(value) && bound(n.getNameNode()).some((b) => /api_?key/i.test(b))) s.ownKey = true;
      } else if (Node.isPropertyAssignment(n)) {
        if (/^api_?key$/i.test(n.getName()) && /^(?:body|json|data|input|req|request|params|formData)\b/.test(n.getInitializer()?.getText() ?? "")) s.ownKey = true;
      } else if (Node.isPropertyAccessExpression(n)) {
        if (/^authorization$/i.test(n.getName()) && /headers\??$/i.test(n.getExpression().getText())) s.signIn = true;
        if (Node.isIdentifier(n.getExpression())) ids.set(n.getText(), n);
      } else if (Node.isNumericLiteral(n)) {
        if (/^40[13]$/.test(n.getText()) && !Node.isBinaryExpression(n.getParent())) s.refuses = true;
      } else if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) {
        if (REFUSED.test(n.getLiteralText())) s.refuses = true;
      } else if (Node.isTaggedTemplateExpression(n) && /(?:^|\.)(?:sql|\$queryRaw|\$executeRaw)$/.test(n.getTag().getText())) s.reads = true;
    });
    facts.set(node, {
      seen: s,
      names: () => (names ??= new Map([...ids.values()].flatMap((id) => ((to) => (to ? [[to.node, to.hop] as const] : []))(Node.isPropertyAccessExpression(id) ? member(id) : target(id))))),
    });
    return facts.get(node)!;
  };

  // The first change of a row that the request itself chooses: a parameter, or something read from it, stands in the filter.
  const chosenWrite = (start: Node, service: boolean): boolean => {
    const done = new Map<Node, Set<string>>();
    const parts = (n: Node) => ((all) => (spend(all.length), all))([n, ...n.forEachDescendantAsArray()]);
    const visit = (fn: Node, given: string[], hops: number): boolean => {
      const names = done.get(fn) ?? new Set<string>();
      if (done.has(fn) && given.every((g) => names.has(g))) return false;
      for (const g of given) names.add(g);
      done.set(fn, names);
      const from = (n: Node | undefined): boolean => !!n && parts(n).some((d) => Node.isIdentifier(d) && names.has(d.getText()) && !propertyName(d));
      const nodes = parts(fn);
      // What gets its value from what: names that lead to other names.
      const steps = nodes.flatMap((n): { by: Set<string>; into: string[] }[] => {
        const [value, into] = Node.isVariableDeclaration(n)
          ? [n.getInitializer(), bound(n.getNameNode())]
          : Node.isForOfStatement(n)
            ? [n.getExpression(), bound(n.getInitializer())]
            : (Node.isArrowFunction(n) || Node.isFunctionExpression(n)) && Node.isCallExpression(n.getParent())
              ? [(n.getParent() as CallExpression).getExpression(), n.getParameters().flatMap((p) => bound(p.getNameNode()))]
              : [undefined, []];
        if (!value || !into.length) return [];
        const inside = parts(value);
        // A row this request made, or found by a token from a mail, is not one that a stranger can choose.
        if (!Node.isArrowFunction(n) && !Node.isFunctionExpression(n) && inside.some((c) => makesRow(c) || (Node.isCallExpression(c) && LOOKUP.test(nameOf(c)) && c.getArguments().some((a) => keysIn((Node.isObjectLiteralExpression(a) && a.getProperty("where")) || a).some((k) => ONE_TIME.test(k)))) || (Node.isTaggedTemplateExpression(c) && sqlKeys(c.getText()).some((k) => ONE_TIME.test(k))))) return [];
        return [{ by: new Set(inside.filter((d) => Node.isIdentifier(d) && !propertyName(d)).map((d) => d.getText())), into }];
      });
      for (let grown = -1; grown !== names.size; ) {
        grown = names.size;
        spend(steps.length);
        for (const step of steps) if (!step.into.every((n) => names.has(n)) && [...names].some((n) => step.by.has(n))) for (const n of step.into) names.add(n);
      }
      // `userId: user.id` next to it, with a user that the request did not bring.
      const asker = (n: Node) => parts(n).some((d) => Node.isIdentifier(d) && !propertyName(d) && ((/^(?:user|session|currentUser|viewer|me|member)$/.test(d.getText()) && !names.has(d.getText())) || (/^(?:ctx|context)$/.test(d.getText()) && /^(?:ctx|context)\??\.(?:user|session|auth)\b/.test(d.getParent()?.getText() ?? ""))));
      // Only the counter itself, not together with something the request brings.
      const counts = (n: Node) =>
        SQL_COUNTER.test(n.getText().slice(0, 5000)) ||
        parts(statementOf(n)).some((p) => Node.isPropertyAssignment(p) && COUNTER.test(p.getText().slice(0, 300)) && Node.isObjectLiteralExpression(p.getParent()) && (p.getParent() as ObjectLiteralExpression).getProperties().every((o) => o === p || !from(o)));
      const makes = (n: Node) => nodes.some((c) => makesRow(c) && modelOf(c) === modelOf(n));
      return nodes.some((n) => {
        const filter = filterOf(n, service);
        if (filter)
          return (
            filter.by.some(from) &&
            !filter.by.some(asker) &&
            !filter.keys.some((k) => ONE_TIME.test(k)) &&
            !counts(n) &&
            !(filter.keys.some((k) => /^e?mail/i.test(k)) && !filter.keys.some((k) => /id$/i.test(k)) && makes(n)) // a list of addresses: added, or changed when already there
          );
        if (!Node.isCallExpression(n)) return false;
        const callee = n.getExpression();
        if (!Node.isIdentifier(callee) && !Node.isPropertyAccessExpression(callee)) return false;
        const given = n.getArguments().map(from);
        let to = given.some(Boolean) ? (Node.isIdentifier(callee) ? target(callee) : member(callee)) : undefined;
        const alias = Node.isVariableDeclaration(to?.node) ? to.node.getInitializer() : undefined; // `const remove = drop`
        if (Node.isIdentifier(alias)) to = ((t) => t && { node: t.node, hop: (to!.hop || t.hop) as 0 | 1 })(target(alias));
        const called = to && hops + to.hop <= HOPS ? functionOf(to.node) : undefined;
        return !!called && visit(called, called.getParameters().flatMap((p, i) => (given[i] ? bound(p.getNameNode()) : [])), hops + to!.hop);
      });
    };
    const fn = functionOf(start);
    const entries = fn ? [fn] : start.forEachDescendantAsArray().filter((n) => Node.isArrowFunction(n) || Node.isFunctionExpression(n)); // withSomething(async (req) => …)
    return entries.some((f) => {
      const given = f.getParameters().flatMap((p) => bound(p.getNameNode()));
      return !(f !== fn && given.some((g) => /^(?:user|userId|session|currentUser|viewer)$/.test(g))) && visit(f, given, 0); // a wrapper that hands over the user has asked
    });
  };

  // What middleware does; one that hands the work to a package for signing in, or cannot be read, counts as a check.
  const guardOf = (text: string): Seen => {
    try {
      const sf = load(middleware!.path, text);
      const clerk = sf.getDescendantsOfKind(SyntaxKind.CallExpression).filter((c) => nameOf(c) === "clerkMiddleware");
      if (clerk.length && clerk.every((c) => !c.getArguments().some((a) => !Node.isObjectLiteralExpression(a)))) return NOTHING; // knows who it is, stops nobody
      const about = [...sf.getImportDeclarations(), ...sf.getExportDeclarations()].some((d) => AUTH_FROM.test(d.getModuleSpecifierValue() ?? ""));
      return ((s) => ({ ...s, signIn: s.signIn || s.unclear || about }))(look(sf));
    } catch {
      return { ...NOTHING, signIn: true };
    }
  };
  const guard = middleware && guardOf(middleware.text.slice(0, FILE_SIZE));
  const covers = middleware ? matcherOf(load(middleware.path, middleware.text.slice(0, FILE_SIZE))) : () => false;
  // One file or door by itself; the work is counted from here.
  const source = (path: string) => {
    work = 0;
    const other = open(path, `./${path.split("/").pop()}`);
    return other && other.text.length <= FILE_SIZE ? load(other.path, other.text) : undefined;
  };
  const read = (door: Door) => {
    const sf = source(door.file);
    const start = sf && exported(sf, door.name);
    if (!start) return undefined;
    const seen = look(start);
    const before = door.route !== undefined && covers(door.route) ? guard! : undefined;
    return { start, seen, limit: seen.limit || !!before?.limit, checked: seen.signIn || seen.unclear || !!before?.signIn };
  };
  return { read, source, exported, chosenWrite, importOf, target, member, spend, full: () => all > ALL_WORK };
}

export async function routeIssues(doors: Door[], open: OpenImport, middleware?: { path: string; text: string }, strict = false): Promise<Issue[]> {
  const { read, chosenWrite, full } = doorReader(open, middleware);
  const check = (door: Door): Issue[] => {
    const hit = read(door);
    if (!hit) return [];
    const { start, seen, limit, checked } = hit;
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
            `${door.route === undefined ? "A server action is an address of its own: whoever can open a page that uses it can call it with any value they like." : "Anyone who knows the address can call it."} Check who is asking before anything else, with the way of signing in this project already has, and ${door.route === undefined ? "return an error" : "answer 401"} without a user. Then check that the row belongs to that user, or that the user is an admin: being signed in alone is not enough. If this is meant to be open, or something outside the code protects it, leave it and say so.`,
          ),
        );
      if (seen.ai && !limit && !(seen.ownKey && !seen.siteKey))
        out.push(
          issue(
            "ai-open",
            `Anyone can use your AI credit through ${what}`,
            "It calls an AI provider for whoever asks, and there is no sign-in check and no limit in the code. Ask for an account, or allow a number of questions per visitor per hour (a rate limiter the project already has, else one that fits its host). Also cap the length of the question and of the answer, and tell me to set a monthly limit at the provider. A limit set at the host cannot be seen from the code.",
          ),
        );
    }
    if (seen.password && !limit && !seen.signIn && door.name !== "GET")
      out.push(issue("login-limit", `No limit on sign-in attempts at ${what}`, "It compares a password itself, and nothing in the code stops someone from trying thousands. Allow a few attempts per account and per visitor in a quarter of an hour, and give the same answer for a wrong name and a wrong password. A limit set at the host cannot be seen from the code."));
    return out;
  };
  const out: Issue[] = [];
  let last = performance.now();
  for (const door of doors) {
    if (full()) {
      if (strict) throw new TooMuch("too much to look at");
      break;
    }
    try {
      out.push(...check(door));
    } catch (error) {
      if (strict && error instanceof TooMuch) throw error; // else one odd file never hides the others
    }
    if (performance.now() - last > 30) last = (await setImmediate(), performance.now()); // the app stays usable
  }
  return out;
}

class TooMuch extends Error {}
const short = (name: string) => (name.length > 100 ? "" : name); // no real name is longer, and some patterns are slow on one that is

const names = new WeakMap<SourceFile, Map<string, [spec: string, name: string]>>(); // the imports of a file by their name there
export function importsOf(sf: SourceFile) {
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
const locals = new WeakMap<SourceFile, Map<string, Node>>();
function local(sf: SourceFile, name: string): Node | undefined {
  if (!locals.has(sf)) locals.set(sf, new Map([...sf.getClasses(), ...sf.getVariableDeclarations(), ...sf.getFunctions()].map((n) => [n.getName() ?? "", n])));
  return locals.get(sf)!.get(name);
}
const lastName = (n: Node) => (Node.isIdentifier(n) ? n.getText() : Node.isPropertyAccessExpression(n) ? n.getName() : "");
const isFixed = (n: Node) => Node.isStringLiteral(n) || Node.isNumericLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n) || Node.isTypeOfExpression(n) || /^(?:undefined|null|true|false)$/.test(n.getText().slice(0, 10));
const stops = (n: Node | undefined): boolean => Node.isReturnStatement(n) || Node.isThrowStatement(n) || (Node.isBlock(n) && stops(n.getStatements().at(-1)));
// `db.update(a).set(b).where(c)` for the call `db.update(a)`.
function statementOf(n: Node): Node {
  for (let at = n; ; ) {
    const [dot, call] = [at.getParent(), at.getParent()?.getParent()];
    if (!Node.isPropertyAccessExpression(dot) || !Node.isCallExpression(call)) return at;
    at = call;
  }
}
export const uses = (n: Node, spec: RegExp) => [...importsOf(n.getSourceFile()).values()].some(([s]) => spec.test(s));
export const nameOf = (c: CallExpression) => ((e) => (Node.isPropertyAccessExpression(e) ? e.getName() : e.getText()))(c.getExpression());
// `b` in `a.b` and in `{ b: 1 }`: a name of something else's part, not of a value here.
export const propertyName = (id: Node) => ((p) => (Node.isPropertyAccessExpression(p) && p.getNameNode() === id) || (Node.isPropertyAssignment(p) && p.getNameNode() === id) || (Node.isBindingElement(p) && p.getPropertyNameNode() === id))(id.getParent());
export const bound = (n: Node | undefined): string[] => (!n ? [] : Node.isIdentifier(n) ? [n.getText()] : n.getDescendantsOfKind(SyntaxKind.BindingElement).map((b) => b.getName()).concat(n.getDescendantsOfKind(SyntaxKind.VariableDeclaration).map((d) => d.getName())));
export const functionOf = (n: Node | undefined) => {
  const f = Node.isVariableDeclaration(n) ? n.getInitializer() : n;
  return Node.isFunctionDeclaration(f) || Node.isMethodDeclaration(f) || Node.isArrowFunction(f) || Node.isFunctionExpression(f) ? f : undefined;
};
// A row this request just made is its own, also when it was made from what was sent (a form that saves, then marks it as mailed).
// And what another service gives back for an id is that service's word, not the visitor's (a Stripe checkout session).
const makesRow = (n: Node) => Node.isCallExpression(n) && /^(?:insert|create|upsert|save|add|register|submit|retrieve)/i.test(nameOf(n)) && !/^createHash|^create\w*Client|Schema$/i.test(nameOf(n));

// The table or model a call is about, in its own words: `prisma.order`, `db orders`, `supabase.from("orders")`.
const modelOf = (n: Node) => {
  if (!Node.isCallExpression(n)) return "";
  const [callee, first] = [n.getExpression(), n.getArguments()[0]];
  return [Node.isPropertyAccessExpression(callee) ? callee.getExpression().getText().slice(0, 200) : "", Node.isIdentifier(first) ? first.getText() : "", objectArg(n)?.getProperty("collection")?.getText() ?? ""].join(" ");
};
const objectArg = (c: CallExpression) => ((a) => (Node.isObjectLiteralExpression(a) ? a : undefined))(c.getArguments()[0]);
const database = (c: CallExpression) =>
  /^(?:findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|findOne|findAll|findById|findByID|aggregate|groupBy|deleteMany|updateMany|createMany|selectFrom|deleteFrom|insertInto|updateTable)$/.test(nameOf(c)) ||
  (/^(?:find|create|update|delete|count)$/.test(nameOf(c)) && !!objectArg(c)?.getProperty("collection")) ||
  (/^(?:select|insert|update|delete|create|upsert|count|query|execute)$/.test(nameOf(c)) && /^(?:db|tx|database|drizzle|prisma|pool|connection|conn)\b/i.test(c.getExpression().getText().slice(0, 20))) ||
  (/^(?:find|insertOne|countDocuments)$/.test(nameOf(c)) && /^[A-Z]\w*\.find$|\.collection\(/.test(c.getExpression().getText().slice(0, 200)));

// The part of an update or delete that says which rows, for the ways to write one that are common in Next.js.
function filterOf(n: Node, service: boolean): { by: Node[]; keys: string[] } | undefined {
  const sql = Node.isTaggedTemplateExpression(n) ? n.getTemplate().getText() : Node.isCallExpression(n) && /^(?:query|execute|run|unsafe|prepare)$/.test(nameOf(n)) ? n.getArguments()[0]?.getText() : undefined;
  if (sql && /^.\s*(?:update\s+\S+\s+set|delete\s+from)\b/i.test(sql)) {
    return { by: Node.isCallExpression(n) ? n.getArguments() : [n], keys: sqlKeys(sql) };
  }
  if (!Node.isCallExpression(n)) return undefined;
  const [name, callee, args] = [nameOf(n), n.getExpression(), n.getArguments()];
  if (/^(?:findByIdAnd|findOneAnd)(?:Update|Delete|Remove|Replace)$|^(?:update|delete|replace)One$/.test(name)) return { by: args.slice(0, 1), keys: keysIn(args[0]) };
  if (!/^(?:update|delete|updateMany|deleteMany|deleteFrom|updateTable)$/.test(name) || !Node.isPropertyAccessExpression(callee)) return undefined;
  const object = objectArg(n);
  const where = object?.getProperty("where") ?? (object?.getProperty("collection") ? object.getProperty("id") : undefined);
  if (where) {
    if (/overrideAccess:\s*false/.test(object!.getText())) return undefined; // Payload's own rules decide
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
const sqlKeys = (sql: string): string[] => (/\bwhere\b[^]*$/i.exec(sql.slice(0, 10_000))?.[0] ?? "").match(/\b\w+(?=\s*=)/g) ?? [];
const keysIn = (n: Node | undefined): string[] =>
  !n ? [] : [n, ...n.forEachDescendantAsArray()].flatMap((d) => (Node.isStringLiteral(d) ? (Node.isCallExpression(d.getParent()) && (d.getParent() as CallExpression).getArguments()[0] === d ? [d.getLiteralText()] : []) : Node.isPropertyAssignment(d) || Node.isShorthandPropertyAssignment(d) ? [d.getName()] : Node.isPropertyAccessExpression(d) ? [d.getName()] : []));

// Does the middleware guard this path? By the fixed start of each matcher and what it leaves out, less the paths it calls public.
// shortcut: other ways to let a path through are not read; it then counts for every path it runs on.
function matcherOf(sf: SourceFile): (path: string) => boolean {
  const list = (sf.getVariableDeclaration("config")?.getDescendantsOfKind(SyntaxKind.StringLiteral) ?? []).map((s) => s.getLiteralText()).filter((t) => t.startsWith("/"));
  const listed = (name: RegExp, not: RegExp) =>
    sf
      .forEachDescendantAsArray()
      .filter((n) => (Node.isVariableDeclaration(n) || Node.isPropertyAssignment(n)) && name.test(n.getName()) && !not.test(n.getName()))
      .flatMap((n) => n.getDescendantsOfKind(SyntaxKind.StringLiteral).map((s) => s.getLiteralText()))
      .map((t) => [/^[^:(*]*/.exec(t)![0], /[:(*]/.test(t)] as const);
  const within = (list: ReturnType<typeof listed>, path: string) => list.some(([start, more]) => (more ? start.length > 1 && path.startsWith(start) : path === start));
  const open = listed(/public/i, /non|not|get|post|read/i);
  // Only these pages ask for an account, unless it says something about the API elsewhere.
  const config = sf.getVariableDeclaration("config");
  const closed = sf.getDescendantsOfKind(SyntaxKind.StringLiteral).some((s) => /^\/?api\b/.test(s.getLiteralText()) && !s.getAncestors().includes(config as Node)) ? [] : listed(/protected/i, /non|not|un/i);
  return (path) =>
    !within(open, path) &&
    (!closed.length || within(closed, path)) &&
    (!list.length || list.some((m) => {
      const start = /^[^:(*]*/.exec(m)![0];
      const not = /\(\?!([^)]*)/.exec(m)?.[1].split("|") ?? [];
      return `${path}/`.startsWith(start) && !not.some((n) => n && path.slice(start.length).startsWith(n));
    }));
}
