import type { DataTable, Field, Finding, LiveTargets, Policy, Severity } from "@nightdog/protocol";
import { randomBytes } from "node:crypto";
import { NoProof, proveSite, publicKeyOf, safePath, Stopped, type Answer, type LiveNet, type Locked, type ProvenSite } from "./liveProof.ts";

// The live check (plan 0090): tries the open doors on the project's own site. The gate is in liveProof.ts; this file cannot
// send anything but through the client that `proveSite` gives out. Answers are looked at in memory. A finding names paths,
// kinds and the names of fields, never a value.

const MAX = { scripts: 20, maps: 20, routes: 60, cors: 10, pages: 20, collections: 25, tables: 40, tries: 10 };
const ORIGIN = "https://nightdog.invalid"; // a site that cannot exist, to ask whether any site is let in
const JWT = /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g;

export const isHtml = (r: Answer) => /html/i.test(r.headers.get("content-type") ?? "") || /^\s*<(?:!doctype|html|head|body|script|\?xml)/i.test(r.body);
const okay = (r: Answer | undefined): r is Answer => !!r && r.status >= 200 && r.status < 300;
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
// A firewall or an error in between: this answer says nothing about the address behind it.
const BLOCK_PAGE = /attention required|just a moment|captcha|access denied|request (?:was |has been )?(?:blocked|rejected)|you have been blocked|firewall|incapsula|imperva|akamai|sucuri|security checkpoint|unusual traffic|challenge-platform/i;
export const blocked = (r: Answer) =>
  ["cf-mitigated", "x-vercel-mitigated", "x-amzn-waf-action", "x-sucuri-block"].some((h) => r.headers.has(h)) || ((r.status === 401 || r.status === 403 || r.status === 406) && (isHtml(r) || (json(r.body) === undefined && BLOCK_PAGE.test(r.body))));
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const claims = (jwt: string) => {
  const c = json(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
  return isRecord(c) ? c : {};
};
// Paths and names come from the repo or the site and end up in texts that people and AI tools read: one line, not long.
export const short = (text: string, max = 60) => {
  const line = text.replace(/[\p{C}\p{Z}]+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
const cap = (names: string[], n = 8) => list([...names.slice(0, n).map((x) => short(x, 40)), ...(names.length > n ? [`${names.length - n} more`] : [])]);
const word = (name: string) => name.toLowerCase().replace(/[_\s-]/g, "");

// ---------------------------------------------------------------------------------------------------------------------
// Which fields are private. By name and by the look of the value: a translation file has the key "password" as well.

const PASSWORD = /^(?:(?:user|hashed|encrypted)?(?:password|passwd|pwd)(?:hash|digest|encrypted)?|passhash)$/;
const TOKEN = /^(?:(?:access|refresh|session|reset|resetpassword|verification|verify|invite|bearer|auth|bot|id)token|(?:client|totp|twofactor|webhook|jwt|api|app)?secret|(?:secret|private|servicerole)key|apikey|recoverycodes?|token|hash|salt)$/;
const PERSONAL = /^(?:(?:user|customer|contact|billing|client|guest|private|personal)?(?:e?mail|emailaddress|phone|phonenumber|mobile|telephone|telefoon|telefoonnummer)|(?:street|home|billing|shipping|postal)?address(?:line)?1?|adres|iban|bankaccount|accountnumber|birth(?:date|day)?|dateofbirth|dob|geboortedatum|bsn|ssn|passportnumber)$/;
const PERSON = /^(?:birth(?:date|day)?|dateofbirth|dob|geboortedatum|bsn|ssn|passportnumber|firstname|lastname|surname|voornaam|achternaam|userid|customerid)$/;

const isEmail = (v: unknown) => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function personal(name: string, v: unknown): boolean {
  if (!PERSONAL.test(name) || v === null || v === undefined) return false;
  if (/mail/.test(name)) return isEmail(v);
  if (/address|adres/.test(name)) return isRecord(v) ? Object.values(v).some((x) => typeof x === "string" && /\d/.test(x)) : typeof v === "string" && /\d/.test(v);
  return (typeof v === "string" || typeof v === "number") && (String(v).match(/\d/g)?.length ?? 0) >= 6;
}
const looksHashed = (v: string) => /^(?:\$\w+\$|[0-9a-f]{32,}$|\w+[:$].{20,})/i.test(v);
const looksSecret = (v: unknown) => typeof v === "string" && /^[\w\-./+=$:]{16,}$/.test(v) && /\d/.test(v) && !/^(?:https?:|pk_|pk\.|sb_publishable_|AIza)/.test(v) && !(/^eyJ/.test(v) && v.split(".").length === 3 && claims(v).role === "anon");

// unsure: nothing found, but a private field was empty or there was no row to look at. cut: more in it than was looked at.
type Private = { password: Set<string>; token: Set<string>; personal: Set<string>; unsure: boolean; cut: boolean };
// Only names out of the lists above ever leave this function, so nothing from the answer itself can end up in a finding.
function privateFields(answer: unknown): Private {
  const found: Private = { password: new Set(), token: new Set(), personal: new Set(), unsure: false, cut: false };
  let [nodes, rows, empty] = [0, 0, 0];
  const visit = (v: unknown, depth: number, inList: boolean) => {
    if (++nodes > 50_000 || depth > 12) return void (found.cut = true);
    if (Array.isArray(v)) {
      if (!v.length) empty++;
      if (v.length > 2000) found.cut = true;
      return v.slice(0, 2000).forEach((x) => visit(x, depth + 1, true));
    }
    if (!isRecord(v)) return;
    if (inList) rows++;
    // A stored form names its fields in the data: { field: "email", value: "..." }.
    const pair = typeof v.field === "string" && "value" in v ? [[v.field, v.value] as const] : [];
    const entries = [...Object.entries(v), ...pair];
    if (entries.some(([k, x]) => (x === null || x === "") && [PASSWORD, TOKEN, PERSONAL].some((p) => p.test(word(k))))) found.unsure = true;
    const people = entries.filter(([k, x]) => personal(word(k), x)).map(([k]) => k);
    const known = entries.some(([k, x]) => isEmail(x) || (/^(?:id|userid)$/.test(word(k)) && x !== null && x !== ""));
    // One record with an address and a phone number is mostly the company itself; a list, or a named person, is not.
    if (inList || (people.length > 1 && entries.some(([k, x]) => PERSON.test(word(k)) && x))) people.forEach((k) => found.personal.add(k));
    for (const [k, x] of entries) {
      const name = word(k);
      if (typeof x === "string" && x.length >= 4 && !/^[*•.x\s]+$/i.test(x)) {
        if (PASSWORD.test(name) && (known || looksHashed(x))) found.password.add(k);
        // "token" and "hash" alone can be a file or a form; next to a person they are not.
        else if (TOKEN.test(name) && looksSecret(x) && (!/^(?:token|hash|salt)$/.test(name) || entries.some(([, y]) => isEmail(y)))) found.token.add(k);
      }
      if (x && typeof x === "object") visit(x, depth + 1, inList);
    }
  };
  visit(answer, 0, false);
  if (empty && !rows) found.unsure = true;
  return found;
}

const STATUS = /^(?:ok|success|status|message|error|errors|code|statuscode)$/;
const NO = /unauthori[sz]ed|unauthenticated|forbidden|not (?:signed|logged) in|not allowed|access denied|(?:sign|log)[ -]?in|permission|niet ingelogd|geen toegang/i;
const refuses = (v: unknown) => isRecord(v) && (v.success === false || v.ok === false || !!v.error || !!v.errors || [v.message, v.status].some((x) => typeof x === "string" && NO.test(x)));
// Something came back besides "fine": `{ user: null }` and `{ authenticated: false }` are a no as well.
const answers = (v: unknown) => Array.isArray(v) || (isRecord(v) && Object.entries(v).some(([k, x]) => !STATUS.test(word(k)) && x !== null && x !== false && x !== "" && !(isRecord(x) && !Object.keys(x).length)));

// ---------------------------------------------------------------------------------------------------------------------
// Secret keys in the JavaScript of the site. Public keys (anon, publishable, Google Maps) belong there.

const SECRETS: [kind: string, name: string, pattern: RegExp][] = [
  ["openai", "OpenAI key", /\bsk-(?:(?:proj|svcacct|admin)-[\w-]{20,}|[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})/],
  ["anthropic", "Anthropic key", /\bsk-ant-[a-z]+\d*-[\w-]{20,}/],
  ["openrouter", "OpenRouter key", /\bsk-or-v1-[0-9a-f]{40,}/],
  ["groq", "Groq key", /\bgsk_[A-Za-z0-9]{40,}/],
  ["xai", "xAI key", /\bxai-[A-Za-z0-9]{40,}/],
  ["perplexity", "Perplexity key", /\bpplx-[A-Za-z0-9]{40,}/],
  ["replicate", "Replicate key", /\br8_[A-Za-z0-9]{30,}/],
  ["huggingface", "Hugging Face key", /\bhf_[A-Za-z0-9]{30,}/],
  ["supabase", "Supabase secret key", /\bsb_secret_[\w-]{20,}/],
  ["github", "GitHub key", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,})/],
  ["aws", "AWS secret key", /\bAKIA[0-9A-Z]{16}\b[^]{0,300}?["'`][A-Za-z0-9/+]{40}["'`]|["'`][A-Za-z0-9/+]{40}["'`][^]{0,300}?\bAKIA[0-9A-Z]{16}\b/],
  ["sendgrid", "SendGrid key", /\bSG\.[\w-]{20,24}\.[\w-]{40,}/],
  ["slack", "Slack key", /\bxox[bp]-\d+-[\w-]{20,}/],
  // With the key itself: crypto libraries carry the line above it.
  ["private-key", "Private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----(?:\\[nr]|\s)*[A-Za-z0-9+/=]{40,}/],
  ["database", "Database address with its password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s:"'`@/${}<>]+:[^\s"'`@${}<>]{4,}@(?!localhost|127\.|example|host\b)[\w-]+\.[\w.-]+/],
];
function secretsIn(text: string): [kind: string, name: string][] {
  const found = SECRETS.filter(([, , p]) => {
    const hit = p.exec(text)?.[0];
    return hit && !/x{6}|\.{3}|:(?:pass(?:word)?|secret|your[\w-]*)@/i.test(hit); // an example, not a key
  }).map(([kind, name]): [string, string] => [kind, name]);
  if ((text.match(JWT) ?? []).some((t) => claims(t).role === "service_role")) found.push(["service-role", "Supabase service role key"]);
  return found;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x !== undefined)?.replaceAll("&amp;", "&");
// The paths of the scripts on the site itself; `away` when a page loads its scripts from another address.
function scriptPaths(html: string, page: string): { paths: string[]; away: boolean } {
  const base = new URL(page);
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) ?? [];
  const srcs = tags.map((t) => (/^<script/i.test(t) ? attr(t, "src") : /\b(?:modulepreload|as\s*=\s*["']?script)/i.test(t) ? attr(t, "href") : undefined)).filter((s) => s !== undefined);
  const urls = srcs.filter((s) => URL.canParse(s, page)).map((s) => new URL(s, page));
  const own = urls.filter((u) => u.origin === base.origin).map((u) => u.pathname + u.search).filter(safePath);
  return { paths: [...new Set(own)], away: !own.length && urls.some((u) => u.origin !== base.origin) };
}

// ---------------------------------------------------------------------------------------------------------------------

const FILES: [rule: string, paths: string[], holds: (text: string) => boolean][] = [
  ["open-env", ["/.env", "/.env.local", "/.env.production", "/.env.development"], (t) => {
    const lines = t.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
    const set = lines.filter((l) => /^\s*(?:export\s+)?[A-Za-z_]\w*\s*=/.test(l));
    return set.some((l) => /^\s*(?:export\s+)?[A-Z][A-Z0-9_]+\s*=\s*\S/.test(l)) && set.length * 2 > lines.length;
  }],
  ["open-git", ["/.git/HEAD", "/.git/config"], (t) => /^(?:ref: refs\/|[0-9a-f]{40}\s*$)/.test(t) || /^\s*\[core\]\s*$/m.test(t)],
  ["open-dump", ["/backup.sql", "/dump.sql", "/database.sql", "/db.sql", "/database.sqlite", "/db.sqlite", "/dev.db", "/payload.db"], (t) => t.startsWith("SQLite format 3") || /^(?:-- (?:PostgreSQL database|MySQL|MariaDB) dump|\s*(?:CREATE TABLE|INSERT INTO|COPY \S+ .*FROM stdin)\b)/im.test(t)],
];
const FILE_TEXT: Record<string, [title: string, detail: string, fix: string]> = {
  "open-env": ["The file with your secret keys is online", "Anyone can open this file and use the keys in it.", "Remove the file from the public folder or the server, then make new keys for everything in it: the old ones may have been read."],
  "open-git": ["The Git history of the project is online", "With this folder anyone can download the whole source code and its history.", "Do not put the .git folder on the server, or block every address that starts with /.git. Replace keys that were ever committed."],
  "open-dump": ["A copy of the database is online", "Anyone can download this file.", "Remove the file from the public folder or the server and check what was in it. If it holds personal data, this may have to be reported as a data leak."],
};

const TOOLS: [path: string, name: string, holds: RegExp][] = [
  ["/phpmyadmin/", "phpMyAdmin", /pma_username|phpMyAdmin\s*<\/title>/i],
  ["/adminer.php", "Adminer", /auth\[driver\]/i],
  ["/adminer/", "Adminer", /auth\[driver\]/i],
  ["/pgadmin4/login", "pgAdmin", /<title>\s*pgAdmin/i],
  ["/_studio", "Prisma Studio", /<title>\s*(?:Prisma|Drizzle) Studio/i],
  ["/studio", "Prisma Studio", /<title>\s*(?:Prisma|Drizzle) Studio/i],
];

const ADMIN = /(?:^|\/)(?:admin|dashboard|beheer|backoffice)(?:\/|$)/i;
const LOGIN = /(?:^|[/-])(?:log-?in|sign-?in|inloggen|aanmelden)(?:\/|$)/i;
const hasPassword = (html: string) => /<input\b[^>]*type\s*=\s*["']?password/i.test(html);
const COOKIES = "cookies"; // stands for every cookie rule of one page
const SESSION = /sess|auth|token|jwt|(?:^|[_.-])sid$/i;
const sessionCookies = (r: Answer) =>
  r.headers.getSetCookie().flatMap((line) => {
    const [pair, ...flags] = line.split(";").map((s) => s.trim());
    const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
    const has = (flag: string) => flags.some((f) => f.toLowerCase() === flag);
    const gone = !value.replace(/"/g, "") || flags.some((f) => /^max-age=(?:0|-\d+)$/i.test(f)) || /expires=thu, 01 jan 1970/i.test(line);
    return !gone && /^[\w.-]{1,60}$/.test(name) && SESSION.test(name) && !/csrf|xsrf|state|nonce|verifier|pkce/i.test(name) ? [{ name, httpOnly: has("httponly"), secure: has("secure") }] : [];
  });

// Supabase: what the migrations say. No select policy that a visitor falls under means that nothing should come back.
const holdsFor = (p: Policy, role: string, command: string) => !p.restrictive && (p.command === "all" || p.command === command) && (p.roles.includes("public") || p.roles.includes(role));
const closed = (t: DataTable) => t.rls !== undefined && ((t.rls && !(t.policies ?? []).some((p) => holdsFor(p, "anon", "select"))) || (!!t.api && !t.api.anon.includes("select")));
const always = (c?: string) => /^(?:true|1=1)$/i.test((c ?? "").replace(/[\s()]/g, ""));
const wide = (t: DataTable) => !!t.api?.authenticated.length && (t.rls === false || (t.policies ?? []).some((p) => ["select", "insert", "update", "delete"].some((c) => holdsFor(p, "authenticated", c)) && (always(p.using) || always(p.check))));
// By name alone, so stricter than for an answer: a shop's `address`, or a file's `hash`, is no secret.
const privateColumn = (f: Field) => {
  const name = word(f.name);
  return PASSWORD.test(name) || (TOKEN.test(name) && name !== "hash") || (PERSONAL.test(name) && !/address|adres/.test(name)) || /mail.*address/.test(name);
};

const WRONG = /\bbad credentials|credentials ?signin|\b(?:invalid|incorrect|wrong|onjuiste?|ongeldige?|verkeerde?)\b.{0,40}(?:credential|password|login|combination|gegevens|wachtwoord|inlog)|(?:password|credentials|wachtwoord|gegevens)\b.{0,30}(?:incorrect|invalid|wrong|not match|onjuist|ongeldig|klopt niet)|(?:no (?:such )?(?:user|account)|(?:user|account) (?:was )?not found|(?:user|account) does ?n[o']t exist)/i;
const saysWrong = (body: string) => WRONG.test(body.replaceAll("_", " ")) && !/required|must|at least|format/i.test(body);
const LIMITED = /captcha|turnstile|too many|rate.?limit|try again (?:later|in)|temporarily (?:locked|blocked)|te veel pogingen/i;

const LARGE = "Some answers are too large to judge.";

class Skip extends Error {} // this part cannot run here; the text says why

export interface LiveResult {
  site: string;
  findings: Finding[];
  partial?: string;
  looked(f: Pick<Finding, "key" | "url">): boolean; // the address behind this finding was tried and judged now, and the problem is gone
}

export async function checkLive(site: string, code: string, targets: LiveTargets, o: LiveNet & { login?: boolean; onStep?: (label: string) => void } = {}): Promise<LiveResult> {
  const plain = (p: string) => safePath(p) && !/[?#[\]*]/.test(p);
  const api = targets.payloadApi !== undefined && plain(`${targets.payloadApi}/x`) ? targets.payloadApi.replace(/\/$/, "") : undefined;
  const collections = (api === undefined ? [] : targets.collections).filter((c) => /^[\w-]{1,100}$/.test(c.slug));
  const doors = [
    ...targets.logins.filter((l) => plain(l.path) && [l.user, l.password].every((n) => /^[\w.-]{1,60}$/.test(n))).slice(0, 3).map((l) => ({ ...l, payload: false })),
    ...collections.filter((c) => c.auth).slice(0, 2).map((c) => ({ path: `${api}/${c.slug}/login`, file: c.file, user: "email", password: "password", payload: true })),
  ];

  o.onStep?.("Checking that the site is yours");
  const own = await proveSite(site, code, o, o.login === true ? doors.map((d) => d.path) : []);
  try {
    return await probe(own);
  } finally {
    own.close();
  }

  async function probe(own: ProvenSite): Promise<LiveResult> {
    const host = new URL(own.origin).host;
    const findings = new Map<string, Finding>();
    const notes = new Set<string>();
    const done = new Set<string>(); // keys that were judged, in parts during which the site did not start to block
    let judged = new Set<string>(); // the same, of the part that runs now
    let stopped: Stopped | undefined;

    // name: the address or thing within the rule, the same from run to run.
    const keyOf = (rule: string, name: string) => `live:${rule}:${host}:${name}`;
    const add = (rule: string, severity: Severity, name: string, path: string, title: string, detail: string, fix: string, file?: string, origin = own.origin) => {
      const key = keyOf(rule, name);
      if (!findings.has(key)) findings.set(key, { key, source: "live", rule, title: short(title, 140), severity, url: origin + path.split("?")[0], ...(file ? { file } : {}), detail: short(detail, 500), fix: short(fix, 700) });
    };
    const judge = (name: string, ...rules: string[]) => rules.forEach((rule) => judged.add(keyOf(rule, name)));
    // Only an answer of the site itself counts. An error, a firewall or silence leaves the address open, and the result says so.
    const real = (r: Answer | undefined): r is Answer => {
      if (r && blocked(r)) notes.add("The site blocked some of the requests, so those addresses are not judged.");
      else if (!r || r.status >= 500) notes.add("Some addresses gave an error or no answer, so they are not judged.");
      else return true;
      return false;
    };
    const part = async (label: string, run: () => Promise<void>) => {
      if (stopped) return;
      o.onStep?.(label);
      judged = new Set();
      try {
        await run();
      } catch (e) {
        if (e instanceof Stopped) stopped = e;
        else if (!(e instanceof Skip)) throw e;
        notes.add(e.message);
      }
      // A firewall that has had enough answers everything with a refusal, which looks just like a door that was closed.
      const open = await own.still().catch((e) => {
        if (e instanceof Stopped) return false;
        throw e;
      });
      if (open) judged.forEach((k) => done.add(k));
      else if (!stopped || stopped.full) notes.add((stopped = new Stopped("The site started to block the check, so it stopped early.")).message);
    };
    // The client itself keeps to four at a time. All of them end before an error counts, so what was found stays.
    const each = async <T>(items: T[], run: (item: T) => Promise<unknown>) => {
      const bad = (await Promise.allSettled(items.map(run))).find((r) => r.status === "rejected");
      if (bad) throw bad.reason;
    };
    // all: how many there are in the project, also those that cannot be tried.
    const few = <T>(items: T[], max: number, what: string, all = items.length) => {
      const some = items.slice(0, max);
      if (some.length < all) notes.add(`${some.length} of ${all} ${what} were ${what === "scripts" ? "read" : "tried"}.`);
      return some;
    };

    const memo = new Map<string, Promise<Answer | undefined>>();
    const page = (path: string) => memo.get(path) ?? (memo.set(path, own.get(path)), memo.get(path)!);
    const pages = few([...new Set(targets.pages.filter(plain))], MAX.pages, "pages");
    const isPage = (r: Answer | undefined): r is Answer => okay(r) && isHtml(r) && !blocked(r);
    // The home page; when it sends visitors on to a page of the same site (/ to /nl), that one, once. Else the first page that shows.
    // The client follows nothing itself: the new path goes through the same lock as every other.
    const front = async () => {
      const home = await page("/");
      const to = home && home.status >= 300 && home.status < 400 ? home.headers.get("location") : undefined;
      const next = to && URL.canParse(to, own.origin) ? new URL(to, own.origin) : undefined;
      const moved = next?.origin === own.origin && next.pathname !== "/" && plain(next.pathname) ? next.pathname : undefined;
      for (const path of ["/", ...(moved ? [moved] : []), ...pages.slice(0, 5)]) {
        const r = await page(path);
        if (!isPage(r)) continue;
        if (path !== "/" && path !== moved) notes.add(`The home page itself did not show, so ${short(path)} was read in its place.`);
        return { path, r };
      }
      throw new Skip("No page of the site could be read, so its scripts and protection headers were not checked.");
    };
    const signInPage = async () => {
      for (const path of pages.filter((p) => LOGIN.test(p)).slice(0, 3)) {
        const r = await page(path);
        if (isPage(r)) return { path, r };
      }
      return undefined;
    };
    let sentCode = ""; // everything the site sends to every visitor, for the Supabase address
    let codeRead = false;

    // Kept back: the sign-in tries, the files that come last, and the proof after each part.
    const last = FILES.reduce((n, [, paths]) => n + paths.length, 0) + 12;
    own.reserve(last + (o.login === true ? doors.length * MAX.tries : 0));
    const free = (n: number) => {
      own.reserve(n);
      if ((stopped as Stopped | undefined)?.full) stopped = undefined;
    };

    await part("Reading the scripts of the site", async () => {
      const start = await front();
      const login = await signInPage();
      const read = [start, ...(login ? [login] : [])];
      const found = read.map(({ path, r }) => ({ path, body: r.body, cut: r.cut, ...scriptPaths(r.body, own.origin + path) }));
      if (found.some((f) => f.away)) notes.add("The scripts of the site are at another address, so they were not read.");
      // page: where the script was found. A script changes its name with every build, so it is no part of the key.
      const secret = (text: string, path: string, page: string) => {
        for (const [kind, name] of secretsIn(text))
          add("script-secret", "critical", `${page}:${kind}`, path, `${name} in the code that every visitor gets`, `It is in ${short(path.split("?")[0], 120)}. Anyone who opens the site can read and use it.`, "Make a new key at the service and withdraw this one first. Then use the key only on the server, in an API route or server action that checks who is asking, under a name without NEXT_PUBLIC_.");
      };
      for (const f of found) (secret(f.body, f.path, f.path), (sentCode += f.body));
      const paths = few([...new Set(found.flatMap((f) => f.paths))], MAX.scripts, "scripts");
      const scripts: { path: string; body: string }[] = [];
      const gone = new Set<string>(); // named by the page, but not there
      await each(paths, async (path) => {
        const r = await own.get(path);
        if (!real(r)) return;
        if (r.status === 404 || (okay(r) && isHtml(r))) return void gone.add(path);
        if (!okay(r)) return;
        if (r.cut) notes.add("Some scripts are so large that only their first part was read.");
        else scripts.push({ path, body: r.body });
        secret(r.body, path, found.find((f) => f.paths.includes(path))!.path);
        sentCode += `\n${r.body}`;
      });
      codeRead = true;
      const whole = new Set([...gone, ...scripts.map((x) => x.path)]);
      const complete = (f: (typeof found)[number]) => !f.cut && !f.away && f.paths.every((x) => whole.has(x));
      for (const f of found.filter(complete)) for (const kind of [...SECRETS.map(([k]) => k), "service-role"]) judge(`${f.path}:${kind}`, "script-secret");

      const open = (path: string) =>
        add("source-map", "low", "scripts", path, "The original source code of the pages can be read", "The scripts come with their source maps, so anyone can read the code of the pages as it was written, with its comments. Keys in it would be readable too.", "Turn source maps off for production (productionBrowserSourceMaps: false in next.config), or upload them only to your error tracker.");
      let clear = found.every(complete) && (!!login || !pages.some((p) => LOGIN.test(p)));
      for (const x of scripts.sort((a, b) => (a.path < b.path ? -1 : 1)).slice(0, MAX.maps)) {
        const named = /\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/.exec(x.body)?.[1];
        if (named?.startsWith("data:")) {
          if (json(Buffer.from(named.slice(named.indexOf(",") + 1), "base64").toString("utf8"))) return open(x.path);
          continue;
        }
        const at = named && URL.canParse(named, own.origin + x.path) ? new URL(named, own.origin + x.path) : new URL(`${x.path.split("?")[0]}.map`, own.origin);
        const path = at.pathname + at.search;
        const r = at.origin === own.origin && safePath(path) ? await own.get(path) : undefined;
        if (r && okay(r) && !isHtml(r) && /^\s*(?:\)\]\}'?\s*)?\{/.test(r.body) && /"sourcesContent"\s*:\s*\[/.test(r.body)) return open(x.path);
        if (at.origin !== own.origin || !real(r) || (okay(r) && r.cut)) clear = false;
      }
      if (clear) judge("scripts", "source-map");
    });

    await part("Checking protection headers and cookies", async () => {
      const { path, r } = await front();
      const login = await signInPage();
      const policy = (a: Answer) => [a.headers.get("content-security-policy") ?? "", ...(a.body.match(/<meta\b[^>]*content-security-policy[^>]*>/gi) ?? []).map((t) => attr(t, "content") ?? "")].join(";");
      // A rule in a <meta> tag does not stop framing, so only the header counts there.
      const framable = (a: Answer) => {
        const by = /frame-ancestors([^;]*)/i.exec(a.headers.get("content-security-policy") ?? "")?.[1];
        return by === undefined ? !/^\s*(?:deny|sameorigin)/i.test(a.headers.get("x-frame-options") ?? "") : /(?:^|\s)(?:\*|https?:)(?:\s|$)/.test(by);
      };
      const missing = (rule: string, severity: Severity, at: string, title: string, detail: string, fix: string) => add(rule, severity, at, at, title, detail, fix);
      judge(path, "no-csp", "no-hsts", "no-nosniff");
      for (const a of [{ path, r }, ...(login ? [login] : [])]) {
        judge(a.path, COOKIES);
        if (!framable(a.r)) judge(a.path, "framable");
      }
      if (!/[a-z]+-src|script/i.test(policy(r))) missing("no-csp", "low", path, "No rule for which scripts may run", "The site sends no Content-Security-Policy. If someone manages to put a script in a page, nothing stops it.", "Add a Content-Security-Policy header. Start with Content-Security-Policy-Report-Only to see what it would block.");
      if (!(Number(/max-age\s*=\s*"?(\d+)/i.exec(r.headers.get("strict-transport-security") ?? "")?.[1]) > 0)) missing("no-hsts", "low", path, "Browsers are not told to always use https", "The site sends no Strict-Transport-Security, so a first visit over http can be read or changed on a shared network.", "Add the header Strict-Transport-Security: max-age=31536000.");
      if (login && framable(login.r)) missing("framable", "medium", login.path, "Another site can show your sign-in page inside its own", "A visitor who thinks they use your site can be made to click or type in a hidden copy of it.", "Add the header Content-Security-Policy: frame-ancestors 'self' for every page.");
      else if (framable(r)) missing("framable", "low", path, "Another site can show your pages inside its own", "The site sends neither X-Frame-Options nor frame-ancestors.", "Add the header Content-Security-Policy: frame-ancestors 'self'. Leave it out if other sites are meant to embed yours.");
      if (!/nosniff/i.test(r.headers.get("x-content-type-options") ?? "")) missing("no-nosniff", "low", path, "Browsers may guess what kind of file they get", "The site sends no X-Content-Type-Options, so an uploaded file can be run as a script.", "Add the header X-Content-Type-Options: nosniff.");
      for (const a of [{ path, r }, ...(login ? [login] : [])])
        for (const c of sessionCookies(a.r)) {
          // Supabase's own library reads its cookie in the browser.
          if (!c.httpOnly && !/^sb-/.test(c.name)) add("cookie-httponly", "medium", c.name, a.path, `Scripts can read the cookie ${c.name}`, "It looks like the cookie that keeps someone signed in, and it has no HttpOnly. A script that gets into a page can take over the account.", "Set the cookie with httpOnly: true.");
          if (!c.secure) add("cookie-secure", "medium", c.name, a.path, `The cookie ${c.name} can travel without encryption`, "It looks like the cookie that keeps someone signed in, and it has no Secure.", "Set the cookie with secure: true.");
        }
    });

    await part("Trying the API routes without signing in", async () => {
      const routes = few(targets.routes.filter((r) => plain(r.path)), MAX.routes, "API routes", targets.routes.length + (targets.left?.routes ?? 0));
      const ACCESS = ["api-secrets", "api-admin", "api-personal"];
      await each(routes, async (route) => {
        const r = await own.get(route.path);
        const { path, file } = route;
        const name = short(path);
        if (r && r.status >= 400) {
          const sql = /SQLSTATE|syntax error at or near|relation \\?"[^"]+" does not exist|PrismaClient\w*Error|Invalid `?prisma\.|\bER_[A-Z_]{4,}|SQLITE_ERROR|MongoServerError/.test(r.body);
          if (sql || /(?:\n|\\n)\s+at .{1,300}?:\d+:\d+/.test(r.body)) add("api-error", sql ? "medium" : "low", path, path, `An error in ${name} shows how the ${sql ? "database" : "server"} works`, sql ? "The answer holds the database's own error." : "The answer holds the place in the code where it went wrong.", "Catch the error, write it to the server's log and answer with a short general message.", file);
        }
        if (!real(r)) return;
        judge(path, "api-error");
        // A refusal, a sign-in page elsewhere, or no such address. A 400 only says that something was missing from the question.
        if ((r.status >= 300 && r.status < 400) || [401, 403, 404, 405, 410].includes(r.status)) return judge(path, ...ACCESS);
        if (!okay(r)) return;
        const data = isHtml(r) ? undefined : json(r.body);
        if (data === undefined) {
          if (r.cut) notes.add(LARGE);
          return;
        }
        const f = privateFields(data);
        const secret = [...f.password, ...f.token];
        const people = [...f.personal];
        if (f.cut) notes.add(LARGE);
        const sure = !f.cut && !f.unsure;
        if (!secret.length && !people.length && refuses(data)) return judge(path, ...ACCESS);
        if (!secret.length && sure) judge(path, "api-secrets");
        if (!people.length && sure) judge(path, "api-personal");
        if (!answers(data)) judge(path, "api-admin");
        const names = cap([...secret, ...people]);
        const checked = route.checked ? " The code has a sign-in check, but on the live site it does not stop anyone." : "";
        const fix = "Check who is asking at the start of the route, before any data is read, and answer 401 to anyone who is not signed in. Send only the fields the page needs.";
        if (secret.length) add("api-secrets", f.password.size || route.admin ? "critical" : "high", path, path, `${name} gives ${f.password.size ? "passwords" : "keys"} to anyone`, `The answer has the fields ${names}. No sign-in was needed.${checked}`, `${fix} A password or key never belongs in an answer. Replace what was readable.`, file);
        else if (route.admin && answers(data)) add("api-admin", "high", path, path, `${name} answers without signing in`, `This is an admin route, and it sent data to a stranger${people.length ? `, with the fields ${names}` : ""}.${checked}`, fix, file);
        else if (people.length) add("api-personal", route.checked ? "high" : "medium", path, path, `${name} gives personal data to anyone`, `The answer has the fields ${names}. No sign-in was needed.${checked}`, `${fix} If these details are meant to be public, ignore this.`, file);
      });
      // Asked apart: a route that refuses other sites would otherwise look closed above.
      const open: typeof routes = [];
      await each(routes.slice(0, MAX.cors), async (route) => {
        const r = await own.get(route.path, { max: 1000, origin: ORIGIN });
        if (!real(r)) return;
        if (r.headers.get("access-control-allow-origin") === ORIGIN && r.headers.get("access-control-allow-credentials") === "true") open.push(route);
        else judge(route.path, "cors");
      });
      // One rule for the whole API most of the time, so one finding, at the first route.
      const hit = routes.filter((r) => open.includes(r));
      if (hit.length) add("cors", "high", hit[0].path, hit[0].path, "Any website can use the API as your signed-in visitors", `${cap(hit.map((h) => h.path), 5)} let every other site in, with the visitor's cookies. A page someone else made can then read and do what your visitor can.`, "Allow only your own addresses in Access-Control-Allow-Origin, from a fixed list; never send back the address that asks.", hit[0].file);
    });

    await part("Trying Payload without signing in", async () => {
      if (api === undefined) return;
      await each(few(collections, MAX.collections, "collections", targets.collections.length + (targets.left?.collections ?? 0)), async ({ slug, file, auth }) => {
        if (auth) {
          const init = await own.get(`${api}/${slug}/init`);
          const v = real(init) && okay(init) ? json(init.body) : undefined;
          if (isRecord(v) && v.initialized === true) judge(slug, "payload-first-user");
          // The first account of the collection the admin panel uses owns the site; another collection gets an ordinary one.
          const admins = /user|admin/i.test(slug) || collections.filter((c) => c.auth).length === 1;
          if (isRecord(v) && v.initialized === false) add("payload-first-user", admins ? "critical" : "medium", slug, `${api}/${slug}/init`, admins ? "Anyone can make the first admin account" : `Anyone can make the first account in ${slug}`, `There is no account in ${slug} yet, and Payload lets the first visitor make one.`, "Open the admin panel on the live site now and make the first account yourself.", file);
        }
        const path = `${api}/${slug}`;
        const r = await own.get(`${path}?limit=1&depth=0`);
        if (!real(r)) return;
        if ([401, 403, 404].includes(r.status)) return judge(slug, "payload-secrets", "payload-personal");
        const v = okay(r) && !isHtml(r) ? json(r.body) : undefined;
        if (r.cut && v === undefined) notes.add(LARGE);
        if (!isRecord(v) || !Array.isArray(v.docs)) return;
        const f = privateFields(v.docs);
        const secret = [...f.password, ...f.token];
        if (f.cut) notes.add(LARGE);
        else if (!f.unsure) {
          if (!secret.length) judge(slug, "payload-secrets");
          if (!f.personal.size) judge(slug, "payload-personal");
        }
        if (!v.docs.length) return;
        const names = cap([...secret, ...f.personal]);
        const fix = `Set access.read of ${slug} so that only signed-in people with the right role can read it, or give the private fields their own access.read.`;
        if (secret.length) add("payload-secrets", "high", slug, path, `Anyone can read keys or passwords in ${slug}`, `The answer has the fields ${names}. No sign-in was needed.`, `${fix} Replace what was readable.`, file);
        else if (f.personal.size) add("payload-personal", auth ? "high" : "medium", slug, path, `Anyone can read personal data in ${slug}`, `The answer has the fields ${names}. No sign-in was needed.`, `${fix} If these details are meant to be public, ignore this.`, file);
      });
      const play = `${api}/graphql-playground`;
      const r = await own.get(play);
      if (real(r)) judge("site", "payload-playground");
      if (okay(r) && isHtml(r) && /graphql.?playground/i.test(r.body)) add("payload-playground", "low", "site", play, "The GraphQL playground is open to everyone", "It shows every collection and field, which makes looking for an open one easy.", "Leave graphQL.disablePlaygroundInProduction on in payload.config, or set graphQL.disable when the site does not use GraphQL.");
    });

    await part("Trying the Supabase tables without signing in", async () => {
      const tables = targets.tables.filter((t) => t.source === "supabase" && /^[^\s./\\?#%\p{C}]{1,63}$/u.test(t.name));
      if (!tables.length) {
        if (/https:\/\/[a-z0-9]{20}\.supabase\.co\b/.test(sentCode)) notes.add("The site uses Supabase, but the project has no migrations, so its tables are not known and were not tried.");
        return;
      }
      if (!codeRead) throw new Skip("The Supabase tables were not tried, because the scripts of the site could not be read.");
      const refs = [...new Set([...sentCode.matchAll(/https:\/\/([a-z0-9]{20})\.supabase\.co\b/g)].map((m) => m[1]))];
      if (refs.length !== 1) throw new Skip(refs.length ? "The site names more than one Supabase project, so the tables were not tried." : "The Supabase tables were not tried: the site does not show visitors which Supabase project it uses.");
      const [ref] = refs;
      const key = [/\bsb_publishable_[\w-]{20,}/.exec(sentCode)?.[0], ...(sentCode.match(JWT) ?? [])].find((k) => k && publicKeyOf(ref, k));
      if (!key) throw new Skip("The Supabase tables were not tried: the site does not show visitors a public key.");
      // Anyone can put the address and public key of someone else's project on their own site, so the project proves itself.
      const db: Locked = await own.supabase(ref, key).catch((e) => {
        if (e instanceof Stopped || o.signal?.aborted) throw e;
        if (e instanceof NoProof) throw new Skip("Supabase was not checked. To check it too, make a public bucket named nightdog in Supabase Storage and upload the proof file nightdog.txt to it.");
        throw new Skip("The Supabase project could not be reached, so its tables were not tried.");
      });
      const base = `https://${ref}.supabase.co`;

      const s = await db.get("/auth/v1/settings", { max: 32_000 });
      if (s?.status === 401 || s?.status === 403) throw new Skip("Supabase does not accept the public key on the site, so the tables were not tried.");
      const set = real(s) && okay(s) ? json(s.body) : undefined;
      if (isRecord(set) && (set.disable_signup === true || set.mailer_autoconfirm === false || (isRecord(set.external) && set.external.email === false))) judge("auth", "supabase-signup");
      if (isRecord(set) && set.disable_signup === false && set.mailer_autoconfirm === true && (!isRecord(set.external) || set.external.email !== false)) {
        const broad = tables.filter(wide).map((t) => t.name);
        add("supabase-signup", broad.length ? "medium" : "low", "auth", "/auth/v1/settings", "Anyone can make an account without confirming the address", `Sign-up is open and Supabase does not send a confirmation, so an account with a made-up address works at once.${broad.length ? ` Every account can use ${cap(broad)}.` : ""}`, "In Supabase, turn on Confirm email under Authentication, or turn sign-up off when only people you invite may get an account.", undefined, base);
      }

      await each(few(tables, MAX.tables, "tables"), async (t) => {
        const path = `/rest/v1/${encodeURIComponent(t.name)}`;
        // HEAD: Supabase counts, but sends no row. "0-0/*" is one row that can be read, "*/*" is none.
        const r = await db.head(`${path}?select=*&limit=1`);
        if (!real(r)) return;
        const range = r.headers.get("content-range") ?? "";
        // No rows: the rules hide them, or the table is empty just now. Only with row level security in the migrations is it the first.
        if ([401, 403, 404].includes(r.status) || (okay(r) && range.startsWith("*/") && (closed(t) || t.rls))) return judge(t.name, "supabase-open", "supabase-personal");
        if (!okay(r) || !/^\d+-\d+\//.test(range)) return;
        if (t.rls !== undefined && !closed(t)) judge(t.name, "supabase-open");
        const names = t.fields.filter(privateColumn).map((f) => f.name);
        if (!names.length) judge(t.name, "supabase-personal");
        const has = names.length ? ` It has the columns ${cap(names)}.` : "";
        const fix = `Turn row level security on for ${t.name} and add a select policy that says whose row it is, for example using ((select auth.uid()) = user_id). Write it as a new migration.`;
        if (closed(t)) add("supabase-open", "high", t.name, path, `${short(t.name)} is open on the live site, but closed in your migrations`, `A stranger can read rows with the public key.${has} Someone changed the live database by hand, or a migration was not run.`, `Compare the policies in Supabase with the migrations and run what is missing. ${fix}`, t.file, base);
        else if (names.length) add("supabase-personal", "high", t.name, path, `Anyone can read ${short(t.name)}, which has private columns`, `A stranger can read rows with the public key.${has}`, `${fix} If a part of it must be public, make a view with only those columns.`, t.file, base);
      });
    });

    await part("Looking at sign-in and admin pages", async () => {
      // A site that shows a page for any address says nothing with "it exists".
      const nowhere = await own.get(`/nightdog-${randomBytes(6).toString("hex")}`);
      await each(!real(nowhere) || isPage(nowhere) ? [] : pages.filter((p) => ADMIN.test(p) && !LOGIN.test(p)), async (path) => {
        const r = await page(path);
        if (!real(r)) return;
        judge(path, "admin-page");
        if (!isPage(r) || hasPassword(r.body) || /sign[ -]?in|log[ -]?in|inlog|aanmeld|NEXT_REDIRECT|http-equiv\s*=\s*["']?refresh|unauthori[sz]ed|forbidden|clerk|next-auth|geen toegang/i.test(r.body)) return;
        add("admin-page", "low", path, path, `${short(path)} opens without signing in`, "The page shows to a stranger. That is fine when it only shows an empty frame; check that it shows no data.", "Check who is asking on the server, in the page or its layout, and send anyone who is not signed in to the sign-in page.");
      });
      await each(TOOLS, async ([path, name, holds]) => {
        const r = await own.get(path, { max: 100_000 });
        if (real(r)) judge(path, "database-tool");
        if (isPage(r) && holds.test(r.body)) add("database-tool", "high", path, path, `${name} is open to everyone`, "With this tool someone can get to the whole database, or keep guessing its password.", "Take it off the public site, or let only your own network reach it.");
      });
    });

    if (o.login === true) {
      free(last);
      await part("Trying to sign in with a made-up account", async () => {
        if (!doors.length) throw new Skip("The sign-in limit was not tried: no sign-in address was found in the code.");
        const unclear: string[] = [];
        // Cookies that every visitor gets are no sign of a sign-in.
        const usual = new Set((await Promise.all([...memo.values()].map((r) => r.catch(() => undefined)))).flatMap((r) => (r ? sessionCookies(r).map((c) => c.name) : [])));
        for (const door of doors) {
          const { end, refused } = await tries(own, door, usual);
          const name = short(door.path);
          if (refused && end !== "accepted") judge(door.path, "login-accepts");
          if (end === "limited") judge(door.path, "login-limit");
          if (end === "unclear") unclear.push(door.path);
          if (end === "accepted") add("login-accepts", "critical", door.path, door.path, `${name} accepts a made-up account`, "A sign-in with a random address and password was answered with a session.", "Compare the password with the stored hash and answer 401 when the account does not exist or the password is wrong.", door.file);
          if (end === "open")
            add(
              "login-limit",
              door.payload ? "low" : "medium",
              door.path,
              door.path,
              `${name} does not limit sign-in tries`,
              door.payload ? "Ten wrong tries in a row were all answered. Payload locks an account that exists after a few wrong passwords, but does not stop one visitor who tries many accounts." : "Ten wrong tries in a row were all answered, so a program can keep guessing passwords.",
              "Limit the tries per address and per account, for example five a minute, and answer 429 after that. Your host's firewall can do this too.",
              door.file,
            );
        }
        if (unclear.length) throw new Skip(`It is not clear whether ${cap(unclear)} ${unclear.length > 1 ? "limit" : "limits"} sign-in tries: the made-up sign-in was not refused as a wrong password.`);
      });
    }

    // Last: asking for these is what makes a firewall block a visitor.
    free(0);
    await part("Looking for files that should not be online", () =>
      each(FILES, async ([rule, paths, holds]) => {
        const git = rule === "open-git"; // two files, one problem
        const clean: string[] = [];
        await each(paths, async (path) => {
          const r = await own.get(path, { max: 4000 });
          if (!real(r)) return;
          if (!okay(r) || isHtml(r) || !holds(r.body)) return void clean.push(path);
          const [title, detail, fix] = FILE_TEXT[rule];
          add(rule, "critical", git ? "/.git" : path, path, title, detail, fix);
        });
        if (!git) clean.forEach((path) => judge(path, rule));
        else if (clean.length === paths.length) judge("/.git", rule);
      }),
    );

    const rank: Severity[] = ["critical", "high", "medium", "low"];
    const sorted = [...findings.values()].sort((a, b) => rank.indexOf(a.severity) - rank.indexOf(b.severity) || (a.key < b.key ? -1 : 1));
    return {
      site: own.origin,
      findings: sorted,
      ...(notes.size ? { partial: [...notes].join(" ") } : {}),
      looked: ({ key, url }) => {
        if (findings.has(key)) return false;
        // A cookie is judged by the page that set it: gone from there is gone.
        const cookie = key.startsWith(keyOf("cookie-httponly", "")) || key.startsWith(keyOf("cookie-secure", ""));
        return done.has(cookie && url && URL.canParse(url) ? keyOf(COOKIES, new URL(url).pathname) : key);
      },
    };
  }

  // Ten tries with an account that cannot exist (.invalid), one after another. Stops at the first sign of a limit.
  // refused: at least one try was clearly turned down for its password.
  async function tries(own: ProvenSite, door: { path: string; user: string; password: string }, usual: Set<string>): Promise<{ end: "open" | "limited" | "accepted" | "unclear"; refused: boolean }> {
    const user = `nightdog-${randomBytes(6).toString("hex")}@example.invalid`;
    const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let i = 0; i < MAX.tries; i++) {
      const refused = i > 0;
      if (i) await wait(300);
      const r = await own.signIn(door.path, { [door.user]: user, [door.password]: randomBytes(12).toString("base64url") });
      if (!r) return { end: "unclear", refused };
      if (r.status === 429 || r.headers.has("retry-after") || (LIMITED.test(r.body) && !blocked(r))) return { end: "limited", refused };
      if (r.status === 403 || blocked(r)) return { end: refused ? "limited" : "unclear", refused };
      if (!isHtml(r) && (r.status < 300 || r.status >= 400) && r.status < 500 && saysWrong(r.body)) continue;
      return { end: okay(r) && !isHtml(r) && signedIn(r, usual) ? "accepted" : "unclear", refused };
    }
    return { end: "open", refused: true };
  }
}

// Clearly a session for an account. Anything that may be a step in between, or a cookie for every visitor, is not.
function signedIn(r: Answer, usual: Set<string>): boolean {
  const v = json(r.body);
  if (refuses(v) || /verif|confirm|sent|code|magic|check your|2fa|otp|anonym|guest/i.test(isRecord(v) ? [...Object.keys(v).filter((k) => k !== "code"), v.message, v.status, v.next].join(" ") : r.body)) return false;
  const inside = isRecord(v) ? [v, v.data, v.session].filter(isRecord) : [];
  const token = inside.some((x) => Object.entries(x).some(([k, y]) => /^(?:access|session|auth|id)?(?:token|jwt)$/.test(word(k)) && typeof y === "string" && y.length > 10));
  const account = inside.some((x) => isRecord(x.user) && !!(x.user.id ?? x.user._id));
  return token || account || sessionCookies(r).some((c) => /auth|token|jwt/i.test(c.name) && !/callback|redirect/i.test(c.name) && !usual.has(c.name));
}
