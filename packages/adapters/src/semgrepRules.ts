// Nightdog's own Semgrep rules for Next.js (plan 0088). A TS object, not a yml file: the sidecar is one bundled file.
// Limits: Semgrep CE follows a value inside one function only. Input that goes through a helper in another function or file is not
// seen. An unknown call is taken as safe, because `db.find(id).url` is not the visitor's input; calls that do pass text on are in TEXT.

type Pattern = string | Record<string, unknown>;

const as = (p: Pattern) => (typeof p === "string" ? { pattern: p } : p);
const all = (...p: Pattern[]) => ({ patterns: p.map(as) });
const any = (...p: Pattern[]) => ({ "pattern-either": p.map(as) });
const inside = (pattern: string) => ({ "pattern-inside": pattern });
const not = (pattern: string) => ({ "pattern-not": pattern });
const notInside = (pattern: string) => ({ "pattern-not-inside": pattern });
const focus = (metavariable: string) => ({ "focus-metavariable": metavariable });
const like = (metavariable: string, regex: string) => ({ "metavariable-regex": { metavariable, regex } });

/** Not in a function that also calls this. */
const without = (call: string) => ["function $FN(...) {%}", "(...) => {%}"].flatMap((f) => [notInside(f.replace("%", ` ... $V = <... ${call} ...>; ... `)), notInside(f.replace("%", ` ... ${call}; ... `)), notInside(f.replace("%", ` ... await ${call}; ... `))]);

const LANGUAGES = ["javascript", "typescript"]; // these include JSX and TSX
const paths = { exclude: ["**/*.test.*", "**/*.spec.*", "**/*.stories.*", "**/__tests__/**", "**/e2e/**", "**/*.min.js"] };
const serverOnly = notInside('"use client";\n...');

// ---------------------------------------------------------------------------
// Where a visitor's input comes in.

const REQUEST = "^_?(req|request|nextReq|nextRequest)$";
/** A function that takes this parameter, with and without a TypeScript type. */
const takes = (parameter: string, ...functions: string[]) => any(...functions.flatMap((f) => [inside(f.replace("%", parameter)), inside(f.replace("%", `${parameter}: $TYPE`))]));
const PAGE = "export default function $PAGE(..., %, ...) {...}";
const METHOD = "^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$";

const fromRequest = (...reads: string[]) => [
  all(any(...reads.map((r) => `$REQ.${r}`)), like("$REQ", REQUEST)),
  // Not both: Semgrep reports a place once for each source it matches.
  ...["NextRequest", "Request", "NextApiRequest"].map((type) => all(any(...reads.map((r) => `($REQ: ${type}).${r}`)), like("$REQ", `(?!${REQUEST})`))),
];

const BODY = fromRequest("json()", "formData()", "text()", "body");
// Semgrep loses `rest` in `const { id, ...rest } = body`, so it counts as input itself.
const REST_OF_BODY = ["$REQ.json()", "$REQ.body"].flatMap((read) =>
  [`const {..., ...$R} = await ${read};\n...`, `const {..., ...$R} = ${read};\n...`, `const $B = await ${read};\n...\nconst {..., ...$R} = $B;\n...`].map((code) => all(inside(code), like("$REQ", REQUEST), "$R")),
);
const QUERY = [
  ...fromRequest("query", "nextUrl.search", "nextUrl.searchParams"),
  all(any("$URL.searchParams.get(...)", "$URL.searchParams.getAll(...)"), like("$URL", "^(?![\\s\\S]*nextUrl$)")),
  "searchParams.get(...)",
  "searchParams.getAll(...)",
  all(takes("{..., searchParams, ...}", PAGE), "searchParams"),
  all(takes("{..., searchParams: {..., $P, ...}, ...}", PAGE), "$P"),
  all("$PROPS.searchParams", like("$PROPS", "(?i)props$")),
];
// `params` in a route handler is decoded: `..%2F` arrives as `../`. In a page it stays encoded, so it cannot leave a folder or name a host.
const ROUTE_PARAMS = [
  all(takes("{..., params, ...}", "export function $METHOD(..., %, ...) {...}", "export const $METHOD = (..., %, ...) => {...}"), like("$METHOD", METHOD), "params"),
  all(takes("{..., params, ...}", "($REQ, %, ...) => {...}", "($REQ: $R, %, ...) => {...}", "function ($REQ, %, ...) {...}"), like("$REQ", REQUEST), "params"),
  all("$CTX.params", like("$CTX", "^_?(ctx|context|segmentData|routeContext)$")),
];
const PAGE_PARAMS = [
  all(takes("{..., params, ...}", PAGE), "params"),
  all(takes("{..., params: {..., $P, ...}, ...}", PAGE), "$P"),
  all("$PROPS.params", like("$PROPS", "(?i)props$")),
];
// Anyone can call a server action with any argument, whatever its TypeScript type says.
const ACTION = [
  all(inside('"use server";\n...'), any(inside("export async function $F(..., $ARG, ...) {...}"), inside("export const $F = async (..., $ARG, ...) => {...}")), focus("$ARG")),
  all(inside('"use server";\n...'), takes("{..., $ARG, ...}", "export async function $F(..., %, ...) {...}", "export const $F = async (..., %, ...) => {...}"), "$ARG"),
  all(any(inside('async function $F(..., $ARG, ...) { "use server"; ... }'), inside('async (..., $ARG, ...) => { "use server"; ... }')), focus("$ARG")),
];
const HEADERS = [
  ...fromRequest("headers.get(...)", "headers[...]", "cookies.get(...)"),
  "headers().get(...)",
  "(await headers()).get(...)",
  "cookies().get(...)",
  "(await cookies()).get(...)",
];
const INPUT = [...BODY, ...QUERY, ...ROUTE_PARAMS, ...ACTION];

// Calls that hand the input on.
// Not by side effect: that would also mark the other arguments, such as the folder in path.join(folder, name).
// `$TO` matches every expression, so all calls share one propagator: a separate one for each made the scan far slower.
const passesOn = (...calls: Pattern[]) => ({ "by-side-effect": false, ...all("$TO", any(...calls)), from: "$FROM", to: "$TO" });
const TEXT = [
  all("$FROM.$METHOD(...)", like("$METHOD", "^(trim|toString|toLowerCase|toUpperCase|slice|substring|replace|replaceAll|concat|split|join|get|getAll|at)$")),
  all("$CALL($FROM, ...)", like("$CALL", "^(String|decodeURIComponent|decodeURI|JSON\\.parse|Object\\.fromEntries|Buffer\\.from)$")),
  "new URL($FROM, ...)",
  "$BASE.concat(..., $FROM, ...)",
  all("$SCHEMA.$PARSE($FROM, ...)", like("$PARSE", "^(parse|safeParse)(Async)?$")), // a zod schema that says "text" lets any text through
];
const PATHS = all("$CALL(..., $FROM, ...)", like("$CALL", "^(path\\.)?(join|resolve|normalize)$"));

// ---------------------------------------------------------------------------
// What makes input harmless.

const checked = (...p: Pattern[]) => ({ "by-side-effect": true, ...all(...p, focus("$X")) });
/** `$X` in and after an if, or in a ? :, that looks at it. Semgrep does not see which way the test went: any look counts as a check. */
const guarded = (tests: string[], ...where: Pattern[]) => all(any(...tests.flatMap((t) => [inside(`if (<... ${t} ...>) $THEN\n...`), inside(`if (<... ${t} ...>) $THEN`), inside(`<... ${t} ...> ? $A : $B`)])), "$X", ...where);
const PARSE = like("$PARSE", "^(parse|safeParse)(Async)?$");
const STRICT_SCHEMA = "^z\\b(?![\\s\\S]*\\.object\\()[\\s\\S]*\\.(enum|nativeEnum|literal|number|uuid|cuid2?|ulid|nanoid|regex|int|date|boolean)\\(";
const CHECK = "(?i)^(is|check|validate|assert|ensure|verify)\\w*$";
const SAFE = [
  any("Number(...)", "parseInt(...)", "parseFloat(...)", "Number.parseInt(...)", "Number.parseFloat(...)", "BigInt(...)", "Boolean(...)"),
  all("$SCHEMA.$PARSE(...)", PARSE, like("$SCHEMA", STRICT_SCHEMA)),
  all("$SCHEMA.$PARSE(...)", PARSE, inside("const $SCHEMA = $Z;\n..."), like("$Z", STRICT_SCHEMA)),
  // Compared with a list, or tested with a pattern.
  checked(any("$LIST.includes($X)", "$LIST.has($X)", "$RE.test($X)", "$X.match(...)", "$X in $LIST")),
  checked("$RE.exec($X)", like("$RE", "^(/|\\w*(RE|[rR]egex|[pP]attern)$)")), // not db.exec(sql)
  checked("$CHECK(..., $X, ...)", like("$CHECK", CHECK)),
  guarded(["$LIST.includes($X)", "$LIST.has($X)", "$LIST.includes($X.$FIELD)", "$LIST.has($X.$FIELD)", "$LIST[$X]", "$RE.test($X)"]),
  guarded(["$CHECK(..., $X, ...)", "$CHECK(..., $X.$FIELD, ...)"], like("$CHECK", CHECK)),
  all("$X.replace($RE, ...)", like("$RE", "^/\\[\\^")), // keeps only the characters on a list
];
// Only the start of an address decides where it goes. What follows a fixed host is a path, and `/` at the start stays on the site.
const FIXED_START = [
  all("`...`", "$T", like("$T", "^`(https?://[^$`/?#]+[/?#]|/(?!/))")),
  all("`${$BASE}...${$X}...`", focus("$X")),
  all("`https://${$BASE}...${$X}...`", focus("$X")),
  all("`http://${$BASE}...${$X}...`", focus("$X")),
  all("$BASE + $X", like("$BASE", "^(?![\"'`]https?://[^/]*[\"'`]$)"), focus("$X")),
  all("new URL($PATH, ...)", like("$PATH", "^[\"'`](/(?!/)|\\./|https?://[^$/]+/)")),
  "encodeURIComponent(...)",
];
const OWN_HOST = [
  guarded(["$X.hostname", "$X.host", "$X.origin"]),
  // startsWith("/") alone still lets //other-site through, and startsWith("http") lets everything through.
  guarded(["$X.startsWith($START)"], like("$START", "^(?![\"'`](/|https?(://)?)[\"'`]$)")),
];
// Naming the fields one by one is safe; a spread (...body) is not.
const NAMED = all("$OBJECT = $LITERAL", like("$LITERAL", "^\\{(?![\\s\\S]*\\.\\.\\.)"), focus("$LITERAL"));
const notLiteral = like("$X", "^[^{\\[]*$"); // also not ...(name && { name })

// ---------------------------------------------------------------------------

type Severity = "ERROR" | "WARNING" | "INFO";
const rule = (id: string, severity: Severity, message: string, body: Record<string, unknown>) => ({ id, severity, message, languages: LANGUAGES, paths, ...body });

/** Input that reaches a sink. In each sink `$X` is the place where the input may not come. */
const flow = (id: string, severity: Severity, message: string, o: { from: Pattern[]; sinks: Pattern[]; safe?: Pattern[]; via?: Pattern[]; anywhere?: boolean; trustNoTypes?: boolean }) =>
  rule(id, severity, message, {
    mode: "taint",
    options: { taint_assume_safe_functions: true, taint_assume_safe_indexes: true, taint_assume_safe_booleans: true, taint_assume_safe_numbers: !o.trustNoTypes },
    "pattern-sources": o.from.map(as),
    "pattern-propagators": [passesOn(...(o.via ?? TEXT))],
    "pattern-sanitizers": [...SAFE, ...(o.safe ?? [])].map(as),
    "pattern-sinks": o.sinks.map((s) => all(s, ...(o.anywhere ? [] : [serverOnly]), focus("$X"))),
  });
const find = (id: string, severity: Severity, message: string, ...p: Pattern[]) => rule(id, severity, message, all(...p));

const DATABASE = "(?i)^(\\w+\\.)*_?(db|database|pool|client|conn|connection|pg|postgres|mysql|sqlite|knex|sequelize|dataSource|queryRunner|manager|entityManager|pgClient|pgPool|dbClient)$";
const WRITE = "^(create|createMany|createManyAndReturn|update|updateMany|upsert)$";
const SESSION = "(?i)^[\"'`](?!.*(csrf|xsrf|public)).*(session|token|jwt|auth).*[\"'`]$";

export const SEMGREP_RULES: { rules: object[] } = {
  rules: [
    flow("sql-from-request", "ERROR", "A visitor can change this database query. Text from the request is put into the SQL itself, so someone can read or delete other data. Pass the value separately, as a parameter or in a tagged template such as sql`...${id}`, and choose column names from a fixed list.", {
      from: [...INPUT, ...PAGE_PARAMS, ...HEADERS],
      trustNoTypes: true, // (id: number) in a server action can still arrive as text
      safe: ["$LIST.length"],
      sinks: [
        any("$DB.$queryRawUnsafe($X, ...)", "$DB.$executeRawUnsafe($X, ...)", "Prisma.raw($X)", "sql.raw($X)", "sql.unsafe($X, ...)", "$DB.unsafe($X, ...)", "sequelize.literal($X)"),
        any("$Q.whereRaw($X, ...)", "$Q.orderByRaw($X, ...)", "$Q.havingRaw($X, ...)", "$Q.selectRaw($X, ...)", "$Q.joinRaw($X, ...)"),
        all("$DB.$RUN($X, ...)", like("$DB", DATABASE), like("$RUN", "^(query|execute|exec|raw|prepare|run|all)$"), not("$DB.$RUN({...}, ...)")),
        all(any("$Q.where($X, ...)", "$Q.andWhere($X, ...)", "$Q.orWhere($X, ...)"), like("$X", "^`")), // TypeORM and Knex take SQL text here
      ],
    }),
    flow("supabase-filter-from-request", "WARNING", "A visitor can add their own conditions to this Supabase filter. The text of .or() is a small query language, so a comma or bracket in the input changes which rows come back. Allow only letters and digits in the value, or use .eq() and .ilike() with the value on its own.", {
      from: [...INPUT, ...PAGE_PARAMS],
      sinks: ["$Q.or($X, ...)", all("$Q.filter($COLUMN, $OP, $X)", like("$OP", "^[\"'`](not\\.)?(in|cs|cd|ov)[\"'`]$"))],
    }),
    flow("nosql-from-request", "WARNING", "A visitor can turn this database search into a different one. The request body can hold operators such as $ne or $gt, which match every record, for example any reset token. Make the value text first with String(value), or check it with a schema.", {
      from: BODY,
      via: ["Object.fromEntries($FROM)"],
      safe: [any("String(...)", "$ANY.toString()", "$ANY.trim()"), { "by-side-effect": true, ...all("typeof $X", focus("$X")) }, NAMED],
      sinks: [
        all("$MODEL.$FIND($X, ...)", like("$FIND", "^(findOne|find|findOneAndUpdate|findOneAndDelete|updateOne|updateMany|deleteOne|deleteMany|countDocuments)$"), not("$MODEL.$FIND({...}, ...)"), not("$LIST.find(($ITEM) => ...)")),
        all("$MODEL.$FIND({..., $FIELD: $X, ...}, ...)", like("$FIND", "^(findOne|findOneAndUpdate|findOneAndDelete|updateOne|deleteOne)$"), like("$FIELD", "(?i)\\w*(token|password|secret|otp|code)$"), like("$X", "^[^`]")),
        "{..., $where: $X, ...}",
      ],
    }),
    flow("fetch-url-from-request", "ERROR", "A visitor decides which address your server calls. They can point it at internal systems that are not on the internet and read the answer. Build the address from a fixed host, or compare new URL(value).hostname with a list of allowed hosts first.", {
      from: [...INPUT],
      safe: [...FIXED_START, ...OWN_HOST],
      sinks: [
        any("fetch($X, ...)", "axios($X, ...)", "got($X, ...)", "ky($X, ...)", "undici.request($X, ...)", "undici.fetch($X, ...)", "nodeFetch($X, ...)"),
        all(any("axios.$VERB($X, ...)", "got.$VERB($X, ...)", "ky.$VERB($X, ...)"), like("$VERB", "^(get|post|put|patch|delete|head|request|stream)$"), not("axios.request({...})")),
        any("axios({..., url: $X, ...})", "axios.request({..., url: $X, ...})", "http.get($X, ...)", "https.get($X, ...)", "http.request($X, ...)", "https.request($X, ...)"),
        "$TAB.goto($X, ...)", // Puppeteer and Playwright: a browser on the server
      ],
    }),
    flow("redirect-from-request", "WARNING", "A link to your site can send people to someone else's site. Attackers use this to make a fake sign-in page look like yours. Only accept paths that start with / and not with //, or compare new URL(value).origin with your own.", {
      from: [...BODY, ...QUERY, ...ACTION],
      safe: [...FIXED_START, ...OWN_HOST],
      sinks: [
        any("redirect($X, ...)", "permanentRedirect($X, ...)", "NextResponse.redirect($X, ...)", "Response.redirect($X, ...)"),
        all(any("$RES.redirect($X)", "$RES.redirect($STATUS, $X)"), like("$RES", "^(res|response)$")),
      ],
    }),
    flow("command-from-request", "ERROR", "A visitor can run commands on your server. Text from the request ends up in a shell command, which gives full control over the machine. Use execFile with a fixed program and the value as a separate argument, and check the value against a fixed list.", {
      from: [...INPUT, ...PAGE_PARAMS, ...HEADERS],
      sinks: [
        any("exec($X, ...)", "execSync($X, ...)", "execAsync($X, ...)", "execPromise($X, ...)", "promisify(exec)($X, ...)", "execaCommand($X, ...)", "execa.command($X, ...)", "spawn($X, ...)", "spawnSync($X, ...)", "execFile($X, ...)", "execFileSync($X, ...)"),
        all("$CP.$RUN($X, ...)", like("$CP", "^(child_process|childProcess|cp)$"), like("$RUN", "^(exec|execSync|spawn|spawnSync|execFile|execFileSync)$")),
        any("spawn($BIN, $X, {..., shell: true, ...})", "spawnSync($BIN, $X, {..., shell: true, ...})", 'spawn("sh", ["-c", $X], ...)', 'spawn("bash", ["-c", $X], ...)', 'execFile("sh", ["-c", $X], ...)', 'execFile("bash", ["-c", $X], ...)'),
      ],
    }),
    flow("code-from-request", "ERROR", "A visitor can run their own code on your server. Text from the request is executed as JavaScript, which gives access to your keys and data. Remove eval and new Function here; read data with JSON.parse, and do sums with a small expression parser.", {
      from: [...INPUT, ...PAGE_PARAMS, ...HEADERS],
      sinks: ["eval($X)", "new Function(..., $X)", "Function(..., $X)", any("vm.runInNewContext($X, ...)", "vm.runInThisContext($X, ...)", "vm.runInContext($X, ...)", "new vm.Script($X, ...)", "runInNewContext($X, ...)")],
    }),
    flow("file-path-from-request", "ERROR", "A visitor can choose which file your server opens. With ../ in the name they reach files outside the folder, such as your settings with keys. Use path.basename(name), or check that path.resolve(folder, name) still starts with the folder.", {
      from: [...INPUT, ...HEADERS],
      via: [...TEXT, PATHS],
      safe: [any("path.basename(...)", "basename(...)"), any("encodeURIComponent(...)", "slugify(...)", "path.extname(...)", "extname(...)"), checked(any("$X.startsWith(...)", '$X.includes("..")', '$X.includes("/")', "path.relative($BASE, $X)"))],
      sinks: [
        all(any("$FS.$OPEN($X, ...)", "$FS.promises.$OPEN($X, ...)"), like("$FS", "^(fs|fsp|fsPromises|promises)$"), like("$OPEN", "^(readFile|writeFile|appendFile|unlink|rm|rmdir|readdir|createReadStream|createWriteStream|open|copyFile|rename|cp)(Sync)?$")),
        any("readFile($X, ...)", "readFileSync($X, ...)", "writeFile($X, ...)", "writeFileSync($X, ...)", "createReadStream($X, ...)", "createWriteStream($X, ...)", "unlink($X)", "unlinkSync($X)"),
        any("$FS.rename($OLD, $X)", "$FS.renameSync($OLD, $X)", "$FS.copyFile($OLD, $X, ...)"),
        all("$RES.sendFile($X, ...)", like("$RES", "^(res|response)$")),
      ],
    }),
    flow("html-from-request", "ERROR", "A link can run someone else's script on your page. Text from the address or the request is placed on the page as HTML, so an attacker can act as the visitor who opens it. Show it as normal text ({value}), or clean it first with DOMPurify or sanitize-html.", {
      from: [...INPUT, "useSearchParams().get(...)", all(inside("const $PARAMS = useSearchParams();\n..."), "$PARAMS.get(...)")],
      anywhere: true, // this one also goes wrong in the browser
      safe: ["encodeURIComponent(...)"],
      sinks: ["<$TAG dangerouslySetInnerHTML={{__html: $X}} />", "$EL.innerHTML = $X", 'new Response($X, {..., headers: {..., "Content-Type": "=~/text.html/", ...}, ...})', 'new NextResponse($X, {..., headers: {..., "Content-Type": "=~/text.html/", ...}, ...})'],
    }),
    flow("whole-request-saved", "WARNING", "A visitor can fill in fields that are not on the form. The whole request is saved, so someone can add for example role or price and change it. Name the fields you save one by one, or check the request with a schema first.", {
      from: [...BODY, ...REST_OF_BODY, ...ACTION],
      via: ["Object.fromEntries($FROM)", "JSON.parse($FROM)"],
      safe: [NAMED, all("$OBJECT.$FIELD = $X", focus("$X")), any("String(...)", "`...`", "$ANY.trim()", "$ANY.toString()"), "$FORM.get(...)", { "by-side-effect": true, ...all("delete $X.$FIELD", focus("$X")) }],
      sinks: [
        all("$DB.$WRITE({..., data: $X, ...})", notLiteral, like("$WRITE", WRITE)),
        all("$DB.$WRITE({..., data: {..., ...$X, ...}, ...})", notLiteral, like("$WRITE", WRITE)),
        all(notLiteral, any("$DB.from($TABLE).$WRITE($X, ...)", "$DB.from($TABLE).$WRITE([$X], ...)", "$DB.from($TABLE).$WRITE({..., ...$X, ...}, ...)", "$DB.from($TABLE).$WRITE([{..., ...$X, ...}], ...)"), like("$WRITE", "^(insert|update|upsert)$")),
        all(notLiteral, any("$DB.insert($TABLE).values($X)", "$DB.insert($TABLE).values({..., ...$X, ...})", "$DB.update($TABLE).set($X)", "$DB.update($TABLE).set({..., ...$X, ...})")),
        all(notLiteral, any("$MODEL.findByIdAndUpdate($ID, $X, ...)", "$MODEL.findOneAndUpdate($WHERE, $X, ...)", "$MODEL.findByIdAndUpdate($ID, {..., $set: $X, ...}, ...)", "$MODEL.updateOne($WHERE, {..., $set: $X, ...}, ...)", "$DB.collection(...).insertOne($X, ...)")),
      ],
    }),
    flow("payload-write-without-access", "WARNING", "Anyone may be able to change or delete this item. Payload skips your access rules when code on the server calls it, and the visitor chooses the item. Add overrideAccess: false and pass the signed-in user.", {
      from: [...INPUT],
      sinks: [
        all(
          any("$PAYLOAD.update({..., id: $X, ...})", "$PAYLOAD.delete({..., id: $X, ...})"),
          like("$PAYLOAD", "^(\\w+\\.)?payload(Client)?$"),
          not("$PAYLOAD.$WRITE({..., overrideAccess: false, ...})"),
          // Code that looks up the user first may well check access itself.
          ...["$ANY.auth(...)", "auth(...)", "getServerSession(...)", "getUser(...)", "getCurrentUser(...)", "getMeUser(...)", "requireUser(...)", "requireAuth(...)", "requireAdmin(...)"].flatMap((c) => [notInside(`$S = await ${c};\n...`), notInside(`await ${c};\n...`)]),
          notInside("if (<... $R.user ...>) {...}\n..."),
        ),
      ],
    }),

    // Settings that are wrong wherever they stand.
    flow("token-read-without-check", "ERROR", "Anyone can pretend to be someone else here. The sign-in token is read but its signature is never checked, so a visitor can write their own. Use jwt.verify (or jwtVerify from jose) instead of decode.", {
      from: [...fromRequest("headers.get(...)", "headers.authorization", "cookies.get(...)", "cookies.$NAME", "cookies"), "headers().get(...)", "(await headers()).get(...)", "cookies().get(...)", "(await cookies()).get(...)", all(any(inside("const $JAR = await cookies();\n..."), inside("const $JAR = cookies();\n...")), "$JAR.get(...)"), all(inside("const $H = await headers();\n..."), "$H.get(...)")],
      sinks: [all(any("jwt.decode($X, ...)", "decodeJwt($X, ...)", "jwtDecode($X, ...)", "jwt_decode($X, ...)", "jsonwebtoken.decode($X, ...)"), ...without("jwt.verify(...)"), ...without("jwtVerify(...)"))],
    }),
    find("token-without-signature", "ERROR", "Anyone can make a valid sign-in token. The algorithm \"none\" means the token has no signature. Name one real algorithm, such as HS256 or RS256.", any('jwt.verify($T, $K, {..., algorithms: [..., "none", ...], ...}, ...)', 'jwt.sign($T, $K, {..., algorithm: "none", ...}, ...)', 'jwtVerify($T, $K, {..., algorithms: [..., "none", ...], ...})')),
    find("weak-password-hash", "ERROR", "Stolen passwords can be guessed quickly. This hash is made to be fast, so an attacker tries billions of passwords per second. Use bcrypt, scrypt or argon2 for passwords.",
      any("$C.createHash($ALGORITHM).update($X, ...)", "createHash($ALGORITHM).update($X, ...)", "CryptoJS.MD5($X)", "CryptoJS.SHA1($X)", "CryptoJS.SHA256($X)", "md5($X)", "sha256($X)", "sha1($X)"),
      like("$X", "(?i)^[\\s\\S]*\\b\\w*(password|passwd|passphrase)\\b"), ...without("fetch(`https://api.pwnedpasswords.com/range/${...}`, ...)")),
    find("guessable-token", "ERROR", "This secret value can be guessed. Math.random is predictable, so someone can work out the next token or code. Use crypto.randomUUID() or crypto.randomBytes(32), and crypto.randomInt for a short code.",
      any("const $NAME = <... Math.random() ...>;", "let $NAME = <... Math.random() ...>;", "$OBJ.$NAME = <... Math.random() ...>", "{..., $NAME: <... Math.random() ...>, ...}", "function $NAME(...) { ... return <... Math.random() ...>; }", "const $NAME = (...) => <... Math.random() ...>;", "const $NAME = (...) => { ... return <... Math.random() ...>; };"),
      like("$NAME", "(?i)^(?!.*(fake|mock|demo|sample|example|placeholder|color|count|usage)).*(token|secret|passw(or)?d|otp|api_?key|session_?id|(reset|verif\\w*|login|auth|access|invite)_?code)$")),
    find("certificate-check-off", "WARNING", "This connection can be listened in on. The check of the other side's certificate is turned off, so anyone in between can read and change the data. Remove this setting, or give the certificate of the provider with ca.",
      any("{..., rejectUnauthorized: false, ...}", 'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"', "process.env.NODE_TLS_REJECT_UNAUTHORIZED = 0")),
    flow("cors-any-site-with-cookies", "ERROR", "Any website can use your visitors' sign-in. The answer allows whichever site asks and also allows cookies, so another site can read a visitor's data. Compare the origin with a fixed list before you send it back.", {
      from: [...fromRequest('headers.get("origin")', 'headers.get("Origin")', "headers.origin"), 'headers().get("origin")', '(await headers()).get("origin")'],
      sinks: [
        all(any('{..., "Access-Control-Allow-Origin": $X, ..., "Access-Control-Allow-Credentials": "true", ...}', '{..., "Access-Control-Allow-Credentials": "true", ..., "Access-Control-Allow-Origin": $X, ...}')),
        all(any('$H.set("Access-Control-Allow-Origin", $X)', '$H.setHeader("Access-Control-Allow-Origin", $X)'), any(inside('$H.set("Access-Control-Allow-Credentials", "true");\n...'), inside('$H.setHeader("Access-Control-Allow-Credentials", "true");\n...'), inside('...\n$H.set("Access-Control-Allow-Credentials", "true");'), inside('...\n$H.setHeader("Access-Control-Allow-Credentials", "true");'))),
      ],
    }),
    find("image-proxy-for-any-site", "WARNING", "Anyone can use your site to load and resize images from any other site. That costs you bandwidth and hides where the image comes from. List only the hosts you use under images.remotePatterns.",
      "{..., remotePatterns: [..., {..., hostname: $HOST, ...}, ...], ...}", like("$HOST", "^[\"'`]\\*{1,2}[\"'`]$"), focus("$HOST")),
    find("session-cookie-readable", "WARNING", "A script on the page can steal the sign-in. This cookie can be read by JavaScript, so one bad script takes over the account. Set httpOnly: true, secure: true and sameSite: \"lax\" on it.",
      any(
        all("$JAR.set($NAME, $VALUE)"),
        all("$JAR.set($NAME, $VALUE, {...})", not("$JAR.set($NAME, $VALUE, {..., httpOnly: $H, ...})"), not("$JAR.set($NAME, $VALUE, {..., ...$REST, ...})")),
        "$JAR.set($NAME, $VALUE, {..., httpOnly: false, ...})",
        all("$JAR.set({..., name: $NAME, value: $VALUE, ...})", not("$JAR.set({..., httpOnly: $H, ...})"), not("$JAR.set({..., ...$REST, ...})")),
      ),
      like("$JAR", "^(\\(?(await )?cookies\\(\\)\\)?|cookieStore|cookieJar|(\\w+\\.)?cookies)$"), like("$NAME", SESSION),
      not('$JAR.set($NAME, "", ...)'), not("$JAR.set($NAME, $VALUE, {..., maxAge: 0, ...})"), serverOnly),
    find("secret-with-default", "WARNING", "A secret has a value that everyone can read in the code. When the setting is missing on the server, this fallback is used and anyone can sign their own tokens. Stop with an error when the variable is missing.",
      any("process.env.$NAME || $DEFAULT", "process.env.$NAME ?? $DEFAULT"), like("$NAME", "\\w*(SECRET|PRIVATE_KEY|ENCRYPTION_KEY)$"), like("$DEFAULT", "^[\"'`][^\"'`$]{3,}[\"'`]$")),
  ],
};
