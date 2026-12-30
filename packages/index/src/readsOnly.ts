import { Node, SyntaxKind, type CallExpression, type FunctionDeclaration, type Identifier, type MethodDeclaration, type NewExpression, type PropertyAccessExpression, type SourceFile, type VariableDeclaration } from "ts-morph";
import { AI_HOST, bound, doorReader, functionOf, HOPS, importsOf, IN_PROJECT, nameOf, propertyName, uses } from "./routeChecks.ts";

// Does this code only read? For the live check (liveTargets.ts), so everything here is a list of what is known to be safe.
// A package, method or value that is not on it makes the answer no.

export type Reader = ReturnType<typeof doorReader>;

// Words that change something, in a path or in the name of a function.
export const DOES = /\b(?:clean|cleanup|delet\w*|destroy|remov\w*|purg\w*|prun\w*|flush|clear|drop|truncat\w*|(?:re)?sync\w*|cron\w*|(?:re)?send|run|rerun|(?:re)?set|reset\w*|seed\w*|migrat\w*|log ?out|sign ?out|(?:un)?subscrib\w*|revok\w*|imports?|importer|exports?|updat(?:e|er)|upsert|save|insert|write|upload|notify|enqueue|queue|dispatch|trigger|publish|unpublish|approve|reject|cancel|(?:re)?validate path|revalidat\w*|invalidat\w*|mark|toggle|deploy|restore|rollback|charge|refund|pay|process|rebuild|reindex|ingest|crawl|scrape|archive|expire|rotate|increment|decrement|del)\b/;
// In a path also words that say little about a function whose code is read anyway.
export const PATH_DOES = /\b(?:create|new|add|start|stop|restart|execute|webhooks?|hooks?|callback|confirm|accept|register|invite|disable|enable|generate|refresh|backfill|warm|job|worker|setup|install|init|sign ?up)\b/;
export const words = (s: string) => s.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z\d]+/).join(" ").slice(0, 300);

// Packages of which every call only computes.
const PURE = /^(?:zod|tailwind-merge|class-variance-authority|valibot|yup|superjson|date-fns|date-fns-tz|dayjs|luxon|lodash|lodash-es|ramda|clsx|nanoid|uuid|slugify|qs|query-string|ms|bcrypt|bcryptjs|jose|jsonwebtoken|(?:node:)?(?:path|url|crypto|util|buffer|querystring))(?:\/|$)/;
// Functions of packages that read or connect.
const CALLS: [RegExp, RegExp][] = [
  [/^next\/headers$/, /^(?:cookies|headers|draftMode)$/],
  [/^next\/navigation$/, /^(?:redirect|permanentRedirect|notFound|unauthorized|forbidden)$/],
  [/^next\/cache$/, /^(?:unstable_cache|unstable_noStore|cacheTag|cacheLife|unstable_cacheTag|unstable_cacheLife)$/],
  [/^next\/server$/, /^(?:connection|userAgent)$/],
  [/^react$/, /^cache$/],
  [/^drizzle-orm/, /^(?!migrate$)/],
  [/^@supabase\//, /^create\w*Client$/],
  [/^next-auth/, /^(?:getServerSession|getToken|NextAuth|default)$/],
  [/^@clerk\//, /^(?:auth|currentUser|getAuth|clerkClient)$/],
  [/^@kinde/, /^getKindeServerSession$/],
  [/^better-auth/, /^betterAuth$/],
  [/^payload$/, /^(?:getPayload|getPayloadHMR)$/],
  [/^firebase(?:-admin)?\//, /^(?:getDocs?|doc|collection|collectionGroup|query|where|orderBy|limit|getFirestore|initializeApp|getApps?|cert)$/],
  [/^(?:postgres|@neondatabase\/serverless)$/, /^(?:default|neon)$/],
  [/^@libsql\//, /^createClient$/],
  [/^@payloadcms\/next\//, /^(?:RootPage|RootLayout|generatePageMetadata)$/],
  [/^next\/font\//, /./],
  [/^(?:node:)?fs(?:\/promises)?$/, /^(?:readFile|readdir|stat|access|existsSync|readFileSync|readdirSync|statSync)$/],
];
// Packages whose objects may be used at all, each call then by its name. What another package does cannot be seen.
const KNOWN = /^(?:next|react|drizzle-(?:orm|zod)|@supabase|next-auth|@auth|@clerk|@kinde-oss|better-auth|payload|@payloadcms|firebase|firebase-admin|postgres|@neondatabase|@libsql|@prisma|mongoose|mongodb|kysely|pg|better-sqlite3|(?:node:)?(?:sqlite|fs)|@upstash\/redis|@vercel\/(?:postgres|kv|edge-config)|ioredis|redis)(?:\/|$)/;
const NEW = /^(?:Date|URL|URLSearchParams|Map|Set|WeakMap|WeakSet|Array|Response|NextResponse|\w*Error|RegExp|Headers|TextEncoder|TextDecoder|Uint8Array|Blob|Intl\.\w+|PrismaClient|Prisma[A-Z]\w*|Pool|Redis|Client|MongoClient|ObjectId|Database|DatabaseSync|(?:mongoose\.)?Schema)$/;
const GLOBALS = /^(?:String|Number|Boolean|BigInt|Date|Symbol|parseInt|parseFloat|isNaN|isFinite|encodeURI|encodeURIComponent|decodeURI|decodeURIComponent|structuredClone|atob|btoa)$/;
const BUILT_IN = /^(?:Object|Math|JSON|Array|Number|String|Date|Promise|Buffer|Intl|crypto|performance|Symbol|URL|console|Response|NextResponse|AbortSignal|BigInt)$/;
// Methods that read or compute, whatever they belong to.
const METHODS = new RegExp(
  `^(?:${[
    "map|filter|reduce|reduceRight|forEach|some|every|find|findIndex|findLast|flat|flatMap|includes|indexOf|lastIndexOf|join|slice|concat|sort|reverse|toSorted|toReversed|keys|values|entries|at|split|trim|trimStart|trimEnd|replace|replaceAll|match|matchAll|test|startsWith|endsWith|padStart|padEnd|charAt|charCodeAt|codePointAt|substring|substr|repeat|normalize|localeCompare|then|catch|finally",
    "setDate|setHours|setMinutes|setSeconds|setMilliseconds|setMonth|setFullYear|setUTC\\w+|valueOf|format|digest",
    "parse|safeParse|parseAsync|safeParseAsync|get|has|auth|protect|decode|readFile|readdir|stat|existsSync|readFileSync|readdirSync|statSync",
    // Databases: Prisma, Drizzle, Supabase, Payload, Mongoose, MongoDB, Kysely, Firestore.
    "findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|findOne|findById|findByID|findAll|findGlobal|findVersions|count|countDocuments|estimatedDocumentCount|aggregate|groupBy|select|selectDistinct|selectDistinctOn|selectFrom|selectAll|from|where|eq|neq|ne|gt|gte|lt|lte|like|ilike|is|in|contains|containedBy|overlaps|textSearch|not|or|and|order|orderBy|limit|offset|skip|range|single|maybeSingle|returns|overrideTypes|throwOnError|having|leftJoin|innerJoin|rightJoin|fullJoin|distinct|lean|populate|project|toArray|collection|doc|as|with|\\$with|\\$count|\\$dynamic|\\$type|executeTakeFirst|executeTakeFirstOrThrow|asc|desc|model|index|db|list",
  ].join("|")})$`,
);
const READS = /^(?:get|find|list|count|is|has|to)[A-Z]/;
const BODY = /^(?:json|text|formData|arrayBuffer|blob|bytes|clone)$/;
// Where a function is handed over that is then called: as the first argument, or as the second.
const FIRST = /^(?:map|filter|reduce|reduceRight|forEach|some|every|find|findIndex|findLast|findLastIndex|flatMap|sort|toSorted|then|catch|finally|cache|unstable_cache|\$transaction|transaction)$/;
const SECOND = /^(?:then|replace|replaceAll|from|fromAsync|parse|stringify|groupBy)$/;
const BY_NAME = /^(?:invoke|invokeMap|result|bind|bindKey|bindAll|method|methodOf|partial|partialRight|mixin|template|functions|runInContext)$/; // lodash: calls a function by a text
const WRITES = /^(?:create|createMany\w*|insert\w*|update\w*|delete\w*|upsert\w*|save|remove\w*|destroy|replaceOne|bulkWrite|bulkCreate|findOneAnd\w+|findByIdAnd\w+|\$executeRaw\w*|revalidate\w*)$/;
const HTTP = /^(?:axios|ky|got|undici|needle|superagent|node-fetch|ofetch|(?:node:)?https?)$/;
// Set up by the package: what stands in it runs for a visitor who is signed in, and the live check never is.
const SET_UP = /^(?:NextAuth|betterAuth|buildConfig)$/;
const SESSION_ONLY = /^(?:create(?:Server|Browser|RouteHandler|ServerComponent|MiddlewareSupabase)?Client|getServerSession|getPayload|getPayloadHMR|NextAuth|betterAuth)$/;
const SCHEMA_CALL = /^(?:\w*Table|\w*TableCreator|\w*Enum|\w*Schema|relations|defineRelations|\w*View)$/;

const SQL_WRITES = /\b(?:insert|update|delete|merge|drop|alter|create|truncate|call|do|grant|revoke|refresh|vacuum|copy|lock|set|into|replace\s+into|listen|notify|attach|pragma|begin|execute|perform)\b|;\s*\S/i;
const SQL_CALLS = /^(?:count|sum|avg|min|max|total|coalesce|lower|upper|trim|btrim|length|date|time|date_trunc|date_part|extract|now|to_char|to_date|concat|concat_ws|round|floor|ceil|ceiling|abs|nullif|ifnull|greatest|least|\w+_agg|jsonb?_build_\w+|row_number|rank|dense_rank|lag|lead|cast|substring|substr|left|right|datetime|strftime|julianday|group_concat|generate_series|unnest|similarity|in|exists|any|all|some|over|values|as|filter|from|where|and|or|on|not|using|interval|between|like|ilike|by|then|when|else|case|distinct|select|join|within|limit|offset|union|except|intersect|numeric|decimal|varchar|char|with|having|lateral|is)$/i;
const readsOnly = (sql: string) => !/--|\/\*|\\|["`\]]\s*\(/.test(sql) && !SQL_WRITES.test(sql.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""')) && [...sql.matchAll(/([\w$.]+)\s*\(/g)].every((m) => SQL_CALLS.test(m[1]));
const WRITE_TEXT = /^\s*(?:insert\s+into|update\s+\S+\s+set|delete\s+from|drop\s|truncate\s|alter\s|mutation\b)|^\$(?:out|merge)$|^set-cookie$|method-override/i;

export const unwrap = (n: Node | undefined): Node | undefined =>
  Node.isParenthesizedExpression(n) || Node.isAsExpression(n) || Node.isSatisfiesExpression(n) || Node.isNonNullExpression(n) || Node.isAwaitExpression(n) ? unwrap(n.getExpression()) : n;
// `a` in `(await a()).b?.c(d)`.
const baseOf = (n: Node): Node => {
  const e = unwrap(n)!;
  return Node.isCallExpression(e) || Node.isPropertyAccessExpression(e) || Node.isElementAccessExpression(e) || Node.isNewExpression(e) ? baseOf(e.getExpression()) : e;
};
export const literal = (n: Node | undefined) => (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n) ? n.getLiteralText() : undefined);
const last = (n: Node) => ((e) => (Node.isIdentifier(e) ? e.getText() : Node.isPropertyAccessExpression(e) ? e.getName() : Node.isCallExpression(e) ? nameOf(e) : ""))(unwrap(n));
// Only this name holds the value, so `function (x) { x() }` is not taken for a function x at the top of the file.
export function scoped(id: Node): Node | undefined {
  const name = id.getText();
  const has = (n: Node | undefined) => bound(n).includes(name);
  for (const a of id.getAncestors()) {
    if (Node.isSourceFile(a)) return undefined;
    if (Node.isParametered(a)) for (const p of a.getParameters()) if (has(p.getNameNode())) return p;
    if (Node.isFunctionExpression(a) && a.getName() === name) return a;
    if (Node.isCatchClause(a) && a.getVariableDeclaration()?.getName() === name) return a.getVariableDeclaration();
    if (Node.isForOfStatement(a) || Node.isForInStatement(a) || Node.isForStatement(a)) {
      const init = a.getInitializer();
      const hit = Node.isVariableDeclarationList(init) ? init.getDeclarations().find((d) => has(d.getNameNode())) : undefined;
      if (hit) return hit;
    }
    if (Node.isBlock(a) || Node.isCaseClause(a) || Node.isDefaultClause(a))
      for (const s of a.getStatements()) {
        if ((Node.isFunctionDeclaration(s) || Node.isClassDeclaration(s)) && s.getName() === name) return s;
        const hit = Node.isVariableStatement(s) ? s.getDeclarations().find((d) => has(d.getNameNode())) : undefined;
        if (hit) return hit;
      }
  }
  return undefined;
}

// `let f = …`: it may be something else by the time it is called.
const loose = (n: Node) => Node.isVariableDeclaration(n) && n.getVariableStatement()?.getDeclarationKind() !== "const";

export interface Reach {
  nodes: Node[]; // every node a request can come by
  reads: boolean; // and all of it only reads
  whole: boolean; // nothing of the project was out of sight
  writes: boolean; // a write to a database was seen; only when not stopped at the first doubt
}

// `const x`, by its own name.
export const constant = (d: Node | undefined) => (Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode()) && !loose(d) ? d : undefined);
const says = (n: Node | undefined, text: string) => (Node.isBlock(n) || Node.isSourceFile(n)) && ((s) => Node.isExpressionStatement(s) && literal(s.getExpression()) === text)(n.getStatements()[0]);
export const isFunction = (n: Node): boolean => Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isFunctionDeclaration(n) || Node.isMethodDeclaration(n) || Node.isGetAccessorDeclaration(n) || Node.isSetAccessorDeclaration(n) || Node.isConstructorDeclaration(n);
export const keyOf = (p: Node) => (Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) || Node.isMethodDeclaration(p) || Node.isGetAccessorDeclaration(p) ? p.getName().replace(/^["']|["']$/g, "") : undefined);
// Payload: may this collection or global be read without setting off a hook?
export type MayFind = (slug: string | undefined) => boolean;

// Follows a handler through what it calls. first: stop at the first thing that is not known to only read.
// alone: without what its file does when it is loaded.
// page: a page that is drawn on the server. What runs in the browser, and actions that wait for a click, are not looked at.
export function reachOf(r: Reader, start: Node, mayFind: MayFind | undefined, { first = true, page = false, alone = false } = {}): Reach {
  const out: Reach = { nodes: [], reads: true, whole: true, writes: false };
  const reached = new Map<Node, number>([[start, 0]]);
  const loaded = new Set<SourceFile>();
  let hops = 0;
  const no = (unseen = false) => {
    out.reads = false;
    if (unseen) out.whole = false;
  };
  const follow = (to: { node: Node; hop: 0 | 1 }) => {
    if (reached.has(to.node)) return;
    if (hops + to.hop > HOPS) no(true);
    else reached.set(to.node, hops + to.hop);
  };
  const importOf = (id: Node) => importsOf(id.getSourceFile()).get(id.getText());
  const local = (spec: string, from: SourceFile) => IN_PROJECT.test(spec) || !!r.importOf(from, spec);
  // `import { PrismaClient } from "../generated/prisma"`: made by a command, so often not in the project.
  const prisma = (spec: string) => /prisma/i.test(spec) && /generated|client/i.test(spec);
  const valueOf = (n: Node | undefined): Node | undefined => {
    const id = unwrap(n);
    if (!Node.isIdentifier(id)) return id;
    return unwrap(constant(scoped(id) ?? r.target(id)?.node)?.getInitializer());
  };
  // The start of an address, with a constant in front filled in.
  const urlOf = (n: Node | undefined, depth = 0): string | undefined => {
    const v = valueOf(n);
    if (!v || depth > 3) return undefined;
    if (literal(v) !== undefined) return literal(v);
    if (Node.isTemplateExpression(v)) {
      const head = v.getHead().getLiteralText();
      const rest = v.getTemplateSpans().map((s) => `*${s.getLiteral().getLiteralText()}`).join("");
      const base = head ? "" : urlOf(v.getTemplateSpans()[0].getExpression(), depth + 1);
      return base === undefined ? undefined : base ? base + rest.slice(1) : head + rest;
    }
    if (Node.isBinaryExpression(v) && v.getOperatorToken().getText() === "+") return ((a) => a && `${a}${urlOf(v.getRight(), depth + 1) ?? "*"}`)(urlOf(v.getLeft(), depth + 1));
    if (Node.isNewExpression(v) && v.getExpression().getText() === "URL" && v.getArguments().length === 1) return urlOf(v.getArguments()[0], depth + 1);
    return undefined;
  };
  // Another service, by a fixed name, asked for something: not this site itself (that route may do anything), a deploy hook or an AI.
  const asks = (c: CallExpression) => {
    const [to, options] = c.getArguments();
    const url = urlOf(to);
    const text = `${url} ${to?.getText().slice(0, 500)}`;
    if (!url || !/^https:\/\/[\w-]+(?:\.[\w-]+)+(?:[/?#]|$)/.test(url) || /^https:\/\/[^/]+\/api\//.test(url) || AI_HOST.test(url) || DOES.test(words(text)) || PATH_DOES.test(words(text)) || /hc-ping|ping/i.test(text)) return false;
    if (!options) return true;
    // Only settings that are known: a spread, or a key in another spelling, may hold a method.
    return (
      Node.isObjectLiteralExpression(options) &&
      options.getProperties().every((p) => (keyOf(p) === "method" ? Node.isPropertyAssignment(p) && /^(?:GET|HEAD)$/i.test(literal(p.getInitializer()) ?? "") : /^(?:headers|next|cache|signal|redirect|credentials|mode)$/.test(keyOf(p) ?? "")))
    );
  };
  const sqlOf = (n: Node | undefined) => ((v) => (Node.isTaggedTemplateExpression(v) ? "select" : literal(v)))(valueOf(n)); // a tagged one is looked at where it stands

  const packaged = ([spec, name]: [string, string]) =>
    PURE.test(spec) ? !BY_NAME.test(name) : CALLS.some(([s, names]) => s.test(spec) && names.test(name === "default" && s.test("next-auth") ? "NextAuth" : name));
  // Something that will be called later, by who gets it: only what can be followed, or is known.
  const handed = (n: Node | undefined, depth = 0): boolean => {
    const v = unwrap(n);
    if (!v || depth > 4) return !v;
    if (isFunction(v) || Node.isLiteralExpression(v) || Node.isTemplateExpression(v) || Node.isObjectLiteralExpression(v) || Node.isArrayLiteralExpression(v) || /^(?:null|undefined|true|false)$/.test(v.getText())) return true;
    if (Node.isConditionalExpression(v)) return handed(v.getWhenTrue(), depth + 1) && handed(v.getWhenFalse(), depth + 1);
    if (Node.isIdentifier(v)) {
      const d = scoped(v) ?? r.target(v)?.node;
      if (d) return !DOES.test(words(v.getText())) && (Node.isFunctionDeclaration(d) || Node.isFunctionExpression(d) || (!!constant(d) && handed((d as VariableDeclaration).getInitializer(), depth + 1)));
      const from = importOf(v);
      return from ? !local(from[0], v.getSourceFile()) && packaged(from) : GLOBALS.test(v.getText());
    }
    if (Node.isPropertyAccessExpression(v)) return method(v, []);
    if (Node.isCallExpression(v)) {
      const at = unwrap(v.getExpression())!;
      if (!Node.isIdentifier(at) || scoped(at)) return false;
      const fn = functionOf(r.target(at)?.node);
      if (!fn) return !r.target(at) && !!importOf(at) && packaged(importOf(at)!);
      const body = fn.getBody(); // sort(by("name")): what it gives back
      const back = Node.isBlock(body) ? body.getDescendantsOfKind(SyntaxKind.ReturnStatement).filter((s) => s.getFirstAncestor(isFunction) === fn).map((s) => s.getExpression()) : [body];
      return back.every((b) => handed(b, depth + 1));
    }
    return false;
  };
  const slots = (c: CallExpression): Node[] => {
    const [at, name, args] = [unwrap(c.getExpression())!, nameOf(c), c.getArguments()];
    const base = baseOf(at);
    const spec = Node.isIdentifier(base) && !scoped(base) ? (importOf(base)?.[0] ?? "") : "";
    if (/^(?:lodash|ramda|(?:node:)?util)/.test(spec)) return args.slice(/^lodash/.test(spec) ? 1 : 0);
    if (/^(?:zod|valibot|yup)/.test(spec) && /^(?:transform|refine|superRefine|preprocess|custom|default|catch|overwrite|lazy|check|test|when|prefault)$/.test(name)) return args;
    return args.filter((_, i) => (i === 0 && FIRST.test(name)) || (i === 1 && SECOND.test(name)));
  };

  const called = (c: CallExpression): boolean => {
    const at = unwrap(c.getExpression())!;
    const args = c.getArguments();
    if (args.some(Node.isSpreadElement) && slots(c).length) return false;
    if (!slots(c).every((a) => handed(a))) return false;
    if (Node.isIdentifier(at)) {
      const name = at.getText();
      const inside = scoped(at);
      if (inside) return !!functionOf(inside) && !loose(inside) && !DOES.test(words(name)); // else a parameter or a value: it can be anything
      const to = r.target(at);
      const from = importOf(at);
      if (to) {
        if (DOES.test(words(name))) return false;
        if (functionOf(to.node)) return !loose(to.node); // what stands in it is looked at
        const value = Node.isVariableDeclaration(to.node) ? unwrap(to.node.getInitializer()) : undefined;
        return Node.isCallExpression(value) && /^(?:cache|unstable_cache)$/.test(nameOf(value)); // cache(async () => …)
      }
      if (!from) return name === "fetch" ? asks(c) : GLOBALS.test(name);
      if (local(from[0], at.getSourceFile())) {
        if (setUp(r, r.importOf(at.getSourceFile(), from[0]), from[1])) return from[1] === "auth";
        out.whole = false;
        return false;
      }
      if (HTTP.test(from[0])) return from[1] === "default" && /fetch/.test(from[0]) && asks(c);
      return packaged(from);
    }
    return Node.isPropertyAccessExpression(at) && method(at, args, c); // else jobs[name](), import()
  };
  // `a.b()`, or `a.b` handed over to be called.
  const method = (at: PropertyAccessExpression, args: Node[], c?: CallExpression): boolean => {
    const [name, owner] = [at.getName(), unwrap(at.getExpression())!];
    const to = Node.isIdentifier(owner) && !scoped(owner) ? r.member(at) : undefined;
    if (to) return !DOES.test(words(name)) && !!functionOf(to.node) && !loose(to.node);
    const thing = valueOf(owner); // new Orders().all(), of a class here: all of it is looked at
    const its = Node.isNewExpression(thing) && Node.isIdentifier(thing.getExpression()) ? (scoped(thing.getExpression()) ?? r.target(thing.getExpression())?.node) : undefined;
    if (Node.isClassDeclaration(its) && its.getInstanceMethod(name)) return !DOES.test(words(name));
    const base = baseOf(owner);
    const from = Node.isIdentifier(base) && !scoped(base) ? importOf(base) : undefined;
    if (from && local(from[0], base.getSourceFile()) && !r.target(base)) {
      const other = r.importOf(base.getSourceFile(), from[0]);
      if (from[1] === "*" ? !(Node.isPropertyAccessExpression(base.getParent()) && r.member(base.getParent() as never)) : !setUp(r, other, from[1])) return no(true), false;
    }
    if (from && PURE.test(from[0])) return !BY_NAME.test(name);
    if (from && HTTP.test(from[0])) return name === "get" && !!c && asks(c);
    if (from && /^drizzle-orm/.test(from[0]) && base === owner) return /^(?:join|empty|identifier|placeholder|param)$/.test(name); // sql.raw is text we cannot read
    if (Node.isIdentifier(owner) && !scoped(owner) && !r.target(owner) && BUILT_IN.test(owner.getText()) && (!from || /^next\/server$|crypto|buffer/.test(from[0]))) return true;
    if (/^(?:set|add|append|delete|push|unshift|pop|shift|splice)$/.test(name)) return ownThing(owner);
    if (name === "exec") return (!args.length && /\.(?:find\w*|count\w*|aggregate|distinct)\(/.test(owner.getText())) || Node.isRegularExpressionLiteral(valueOf(owner));
    if (name === "update") return /^(?:crypto\.)?create(?:Hash|Hmac)\(/.test(owner.getText().slice(0, 100));
    if (/^(?:query|execute|prepare)$/.test(name)) return name === "execute" && !args.length ? /\.selectFrom\(/.test(owner.getText()) : ((sql) => sql !== undefined && /^\s*(?:select|with)\b/i.test(sql) && readsOnly(sql))(sqlOf(args[0]));
    if (/^(?:connect|release|end|close|disconnect|\$connect|\$disconnect|\$transaction|transaction)$/.test(name)) return /mongo|pool|client|conn|db|prisma|sql/i.test(last(owner));
    if (BODY.test(name)) return !args.length && isMessage(owner);
    if (mayFind && /^(?:find|findByID|findGlobal|findVersions|findVersionByID|findGlobalVersions|count)$/.test(name)) {
      const o = args[0] && valueOf(args[0]);
      if (isFunctionLike(args[0])) return true; // of an array
      const key = Node.isObjectLiteralExpression(o) ? o.getProperties().filter((p) => /^(?:collection|slug)$/.test(keyOf(p) ?? "")) : [];
      if (!mayFind(key.length === 1 && Node.isPropertyAssignment(key[0]) ? literal(unwrap(key[0].getInitializer())) : undefined)) return false;
    }
    if (/^https?:/.test(urlOf(args[0]) ?? "") && name === "get") return false; // a client for the web, by another name
    if (!METHODS.test(name) && (!READS.test(name) || DOES.test(words(name)) || /And[A-Z]|Or(?!Throw|Null|Undefined)[A-Z]|Next|Generat|Creat/.test(name))) return false;
    return true;
  };
  // A list, map or address made here: changing it changes nothing outside this request. Cookies are the visitor's.
  const OWN = /^(?:Map|Set|WeakMap|WeakSet|URLSearchParams|Headers|Array)$/;
  const isOwn = (v: Node | undefined) => Node.isArrayLiteralExpression(v) || (Node.isNewExpression(v) && OWN.test(v.getExpression().getText()));
  const ownThing = (owner: Node): boolean => {
    if (Node.isPropertyAccessExpression(owner)) return /^(?:searchParams|headers)$/.test(owner.getName()) && ((b) => Node.isIdentifier(b) && !!scoped(b))(baseOf(owner));
    if (!Node.isIdentifier(owner)) return isOwn(owner);
    const d = scoped(owner);
    if (!Node.isVariableDeclaration(d) || !Node.isIdentifier(d.getNameNode()) || !isOwn(unwrap(d.getInitializer()))) return false;
    return !loose(d) || !d.getSourceFile().getDescendantsOfKind(SyntaxKind.BinaryExpression).some((b) => b.getOperatorToken().getText() === "=" && b.getLeft().getText() === owner.getText() && !isOwn(unwrap(b.getRight())));
  };
  // The request, or an answer: only there `json()` and `text()` read a body.
  const isMessage = (owner: Node): boolean => {
    const v = unwrap(owner);
    const answers = (c: Node | undefined): boolean => Node.isCallExpression(c) && (c.getExpression().getText() === "fetch" || HTTP.test(importOf(baseOf(c))?.[0] ?? "") || (BODY.test(nameOf(c)) && Node.isPropertyAccessExpression(c.getExpression()) && isMessage((c.getExpression() as PropertyAccessExpression).getExpression())));
    if (!Node.isIdentifier(v)) return answers(v);
    const d = scoped(v);
    if (Node.isVariableDeclaration(d)) return !!constant(d) && answers(unwrap(d.getInitializer()));
    if (!Node.isParameterDeclaration(d)) return false;
    if (/^(?:Next)?(?:Request|Response)$/.test(d.getTypeNode()?.getText() ?? "")) return true;
    const fn = d.getParent();
    const use = fn?.getParent();
    if (Node.isCallExpression(use) && nameOf(use) === "then") return answers(unwrap((use.getExpression() as PropertyAccessExpression).getExpression()));
    return (fn === functionOf(start) || (Node.isCallExpression(use) && use === handled)) && (fn as FunctionDeclaration).getParameters()[0] === d;
  };
  const handled = Node.isVariableDeclaration(start) ? unwrap(start.getInitializer()) : start; // GET = auth(async (req) => …)
  const made = (n: NewExpression): boolean => {
    const name = n.getExpression().getText();
    const base = baseOf(n.getExpression());
    if (Node.isIdentifier(base)) {
      const own = scoped(base) ?? r.target(base)?.node;
      if (own) return Node.isClassDeclaration(own) && !DOES.test(words(name)); // all of it is looked at
      const from = importOf(base);
      if (from && local(from[0], base.getSourceFile()) && !(name === "PrismaClient" && prisma(from[0]))) return no(true), false;
    }
    return NEW.test(name);
  };

  // calm: only what is called right away, not the functions in it that wait for something else.
  const visit = (n: Node, calm = false): void => {
    if (first && !out.reads) return;
    if (Node.isExpressionWithTypeArguments(n)) return visit(n.getExpression()); // class A extends B
    if (Node.isTypeNode(n) || Node.isInterfaceDeclaration(n) || Node.isTypeAliasDeclaration(n)) return;
    if (isFunction(n) && (calm || (page && says((n as FunctionDeclaration).getBody(), "use server")))) return;
    r.spend();
    out.nodes.push(n);
    const deeper = (x: Node) => visit(x, calm);
    if (Node.isCallExpression(n)) {
      if (!called(n)) {
        no();
        if (WRITES.test(nameOf(n)) && !ownThing(unwrap((n.getExpression() as PropertyAccessExpression).getExpression?.()) ?? n)) out.writes = true;
      }
      const at = n.getExpression();
      const setsUp = Node.isIdentifier(at) && SESSION_ONLY.test(at.getText()) && !scoped(at) && !r.target(at); // cookies are set, and the sign-in asked, only with a session
      if (calm || setsUp) {
        visit(at); // and so followed
        const later = slots(n);
        for (const a of n.getArguments()) visit(a, setsUp || !later.includes(a));
        return;
      }
    } else if (Node.isNewExpression(n)) {
      if (!made(n)) no();
    } else if (Node.isTaggedTemplateExpression(n)) {
      const text = n.getTemplate();
      const sql = Node.isTemplateExpression(text) ? [text.getHead(), ...text.getTemplateSpans().map((s) => s.getLiteral())].map((t) => t.getLiteralText()).join(" 0 ") : (literal(text) ?? "");
      const tag = n.getTag().getText();
      if (tag !== "String.raw" && !(/(?:^|\.)(?:sql|\$queryRaw)$/.test(tag) && readsOnly(sql))) {
        no();
        if (/sql|Raw/.test(tag) && /^\s*(?:insert|update|delete)\b/i.test(sql)) out.writes = true;
      }
    } else if (literal(n) !== undefined || Node.isTemplateHead(n)) {
      const text = Node.isTemplateHead(n) ? n.getLiteralText() : literal(n)!;
      if (WRITE_TEXT.test(text) || AI_HOST.test(text)) no();
    } else if (Node.isPropertyAssignment(n) && /^["']?\$(?:out|merge)["']?$/.test(n.getName())) no();
    else if (Node.isBinaryExpression(n) && /^(?:|\?\?|\|\||&&)=$/.test(n.getOperatorToken().getText())) {
      // A function that is replaced is not the one that was looked at.
      const left = unwrap(n.getLeft());
      const to = Node.isIdentifier(left) ? (scoped(left) ?? r.target(left)?.node) : Node.isPropertyAccessExpression(left) && Node.isIdentifier(left.getExpression()) && !scoped(left.getExpression()) ? r.member(left)?.node : undefined;
      if (to && (functionOf(to) || Node.isClassDeclaration(to)) && !(Node.isVariableDeclaration(to) && loose(to))) no();
      if (Node.isPropertyAccessExpression(left) && BUILT_IN.test(baseOf(left).getText())) no(); // Array.prototype.map = …
    } else if (Node.isPropertyAccessExpression(n)) {
      const owner = n.getExpression();
      const p = n.getParent();
      const given = (Node.isCallExpression(p) && p.getArguments().includes(n)) || Node.isArrayLiteralExpression(p) || (Node.isPropertyAssignment(p) && !calm);
      if (given && (DOES.test(words(n.getName())) || PATH_DOES.test(words(n.getName())))) no(); // ids.forEach(prisma.order.delete)
      const to = Node.isIdentifier(owner) && !scoped(owner) ? r.member(n) : undefined;
      if (to) return follow(to); // only this part of it
      return deeper(owner);
    } else if (Node.isIdentifier(n)) return named(n, calm);
    n.forEachChild(deeper);
  };
  // A name by itself: what it stands for is looked at too.
  const named = (n: Identifier, calm: boolean): void => {
    let [at, p] = [n as Node, n.getParent() as Node];
    if (propertyName(n) || scoped(n)) return;
    const isTag = Node.isJsxOpeningElement(p) || Node.isJsxSelfClosingElement(p) || Node.isJsxClosingElement(p);
    if (isTag ? /^[a-z]/.test(n.getText()) : !Node.isShorthandPropertyAssignment(p) && (p as MethodDeclaration).getNameNode?.() === (n as Node)) return; // <div>, or the name of a method
    while (p && unwrap(p) !== p) [at, p] = [p, p.getParent()!];
    const isCalled = (Node.isCallExpression(p) || Node.isNewExpression(p)) && p.getExpression() === at;
    const isOwner = (Node.isPropertyAccessExpression(p) || Node.isElementAccessExpression(p)) && p.getExpression() === at;
    const to = r.target(n);
    const from = importOf(n);
    if (to) {
      if (calm && !isCalled && !isOwner) return;
      if (page && !isCalled && says(to.node.getSourceFile(), "use server")) return;
      return follow(to);
    }
    if (from && !local(from[0], n.getSourceFile())) {
      if (isTag && page) return; // a component of a package draws
      if (!PURE.test(from[0]) && !KNOWN.test(from[0]) && !HTTP.test(from[0])) return no();
    }
    if (isCalled || isOwner || isTag || calm || Node.isTypeOfExpression(p) || Node.isTaggedTemplateExpression(p) || (Node.isBinaryExpression(p) && /^(?:[!=]==?|instanceof|in)$/.test(p.getOperatorToken().getText()))) return;
    // Handed on, kept or given back: it may be a function, called where that is not seen.
    if (!from) {
      const name = n.getText();
      if (!GLOBALS.test(name) && !BUILT_IN.test(name) && !NEW.test(name) && !/^(?:undefined|NaN|Infinity|globalThis|global|process|Request|File|FormData|arguments)$/.test(name)) no();
    } else if (Node.isCallExpression(p) && nameOf(p) === "drizzle") return; // drizzle(sql)
    else if (local(from[0], n.getSourceFile())) {
      const whole = Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) ? p.getParent()?.getParent() : undefined; // drizzle(pool, { schema })
      if (from[1] === "*" && Node.isCallExpression(whole) && nameOf(whole) === "drizzle") return;
      if (!/\.(?:json|css|svg|png|jpe?g|webp|txt|md)$/.test(from[0]) && !(prisma(from[0]) && from[1] !== "*")) no(true);
    } else if (!packaged(from)) no();
  };

  // What a file does by itself when it is loaded.
  const load = (sf: SourceFile) => {
    if (loaded.has(sf)) return;
    loaded.add(sf);
    for (const s of sf.getStatements()) {
      if (Node.isImportDeclaration(s) || Node.isExportDeclaration(s) || Node.isFunctionDeclaration(s) || Node.isInterfaceDeclaration(s) || Node.isTypeAliasDeclaration(s) || literal(Node.isExpressionStatement(s) ? s.getExpression() : undefined) !== undefined) continue;
      if (Node.isVariableStatement(s)) {
        for (const d of s.getDeclarations()) {
          const value = unwrap(d.getInitializer());
          // POST = withSomething(async () => …) beside a GET: made here, called for another method.
          if (!value || isSetUp(r, d) || (/^(?:POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(d.getName()) && Node.isCallExpression(value) && !DOES.test(words(last(value))))) continue;
          visit(value, true);
        }
      } else if (Node.isClassDeclaration(s)) {
        if (s.getDecorators().length) no();
        for (const m of [...s.getStaticBlocks(), ...s.getStaticProperties()]) if (Node.isClassStaticBlockDeclaration(m)) visit(m.getBody());
        else if (Node.isPropertyDeclaration(m) && m.getInitializer()) visit(m.getInitializer()!, true);
      } else if (Node.isEnumDeclaration(s) || Node.isModuleDeclaration(s)) {
        if (s.getDescendantsOfKind(SyntaxKind.CallExpression).length) no();
      } else visit(s, Node.isExportAssignment(s));
    }
    for (const d of sf.getImportDeclarations()) if (!d.getImportClause() && IN_PROJECT.test(d.getModuleSpecifierValue()) && !/\.s?css$/.test(d.getModuleSpecifierValue())) no(true);
  };
  // Files that are loaded with it, though this handler names nothing of them: only what plainly starts something.
  const beside = (sf: SourceFile, depth: number, done = new Set<SourceFile>()) => {
    if (done.has(sf) || (page && says(sf, "use client"))) return;
    done.add(sf);
    for (const s of sf.getStatements()) {
      const starts = Node.isExpressionStatement(s) ? [s.getExpression()] : Node.isVariableStatement(s) ? s.getDeclarations().map((d) => d.getInitializer()) : [];
      for (const c of starts.map(unwrap)) if (Node.isCallExpression(c) && !/client$|config$/i.test(nameOf(c)) && (DOES.test(words(nameOf(c))) || PATH_DOES.test(words(nameOf(c))) || WRITES.test(nameOf(c)) || /^(?:schedule|listen|setInterval|bootstrap)/.test(nameOf(c)))) no();
    }
    if (depth < HOPS) for (const d of sf.getImportDeclarations()) if (!d.isTypeOnly()) ((o) => o && beside(o, depth + 1, done))(r.importOf(sf, d.getModuleSpecifierValue()));
  };

  for (const [node, at] of reached) {
    hops = at;
    if (isSetUp(r, node) || (page && says(node.getSourceFile(), "use client"))) continue;
    if (!alone) {
      if (node === start) beside(node.getSourceFile(), 0);
      load(node.getSourceFile());
    }
    visit(node);
    if (first && !out.reads) break;
  }
  return out;
}
const isFunctionLike = (n: Node | undefined) => !!n && isFunction(unwrap(n)!);

// The settings of a sign-in package, Payload or a table: made once, and not what a visitor without an account sets off.
function isSetUp(r: Reader, n: Node): boolean {
  const value = Node.isVariableDeclaration(n) ? unwrap(n.getInitializer()) : n;
  if (Node.isVariableDeclaration(n) && Node.isObjectLiteralExpression(value) && /^(?:NextAuth(?:Options|Config)|AuthOptions|BetterAuthOptions)$/.test(n.getTypeNode()?.getText() ?? "")) return true;
  if (!Node.isCallExpression(value)) return false;
  const base = baseOf(value);
  if (!Node.isIdentifier(base)) return false;
  const spec = importsOf(n.getSourceFile()).get(base.getText())?.[0];
  if (SET_UP.test(base.getText())) return /^(?:next-auth|better-auth|payload)(?:\/|$)/.test(spec ?? "");
  if (spec && /^drizzle-/.test(spec)) return SCHEMA_CALL.test(base.getText());
  const maker = r.target(base)?.node; // const createTable = pgTableCreator(…)
  const made = Node.isVariableDeclaration(maker) ? unwrap(maker.getInitializer()) : undefined;
  return Node.isCallExpression(made) && /TableCreator$|^pgSchema$/.test(nameOf(made)) && uses(maker!, /^drizzle-orm\//);
}
// `export const { auth, handlers } = NextAuth({ … })`.
const setUp = (r: Reader, sf: SourceFile | undefined, name: string) => !!sf?.getVariableDeclarations().some((d) => !Node.isIdentifier(d.getNameNode()) && bound(d.getNameNode()).includes(name) && isSetUp(r, d));

// What the exported name is, when that can be called: a function, or what a package or `auth(…)` makes of one.
export function handler(r: Reader, start: Node, depth = 0): Node | undefined {
  if (functionOf(start)) return start;
  const value = Node.isVariableDeclaration(start) ? unwrap(start.getInitializer()) : unwrap(start);
  if (Node.isCallExpression(value)) return start;
  const to = Node.isIdentifier(value) ? r.target(value) : Node.isPropertyAccessExpression(value) ? r.member(value) : undefined;
  return to && depth < 3 && handler(r, to.node, depth + 1) ? start : undefined;
}
