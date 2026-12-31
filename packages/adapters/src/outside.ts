import { attrs, decode, sameHost } from "@nightdog/checks";
import type { WatchFact } from "@nightdog/protocol";
import { resolveTxt } from "node:dns/promises";
import { locs } from "./crawl.ts";
import { blocked, isHtml, short } from "./liveCheck.ts";
import { connect, pace, proveSite, safePath, siteOrigin, Stopped, type Answer, type LiveNet } from "./liveProof.ts";

// What a live site shows to everyone (plan 0096, step 4). Reads what a crawler reads and needs no proof, like Findability (decision
// 0143): the sitemap, and pages that are in it or linked from the home page. Only the second look, as a search engine, needs the proof.

const MAX_ADDRESSES = 10_000;
const MAX_SITEMAPS = 40;
const MAX_READ = 120;
const MAX_OPEN = 20; // pages with something open are read first, but leave room for new ones
const MAX_AS_GOOGLE = 15;
const MAX_XML = 10_000_000;

type Page = Extract<WatchFact, { kind: "page" }>;
type Seen = Extract<WatchFact, { page: string }>;

export interface OutsideNet extends LiveNet {
  txt?: (host: string) => Promise<string[][]>;
}
export interface OutsideLook {
  facts: WatchFact[];
  notes: string[]; // what was not seen
  partly: boolean; // pages or sitemaps are missing from it
}

// Words that a spammer needs and an ordinary site hardly has. No single words that mean something else, such as the Dutch "slot".
// shortcut: a fixed list, so a site about gambling or medicines has to confirm its own pages. Add the site's own words when one asks.
const SPAM = [
  "slot gacor", "situs slot", "agen slot", "rtp slot", "slot88", "slot777", "gacor", "maxwin", "judi online", "judi bola", "togel", "toto macau", "bandar judi", "sbobet", "joker123", "pragmatic play", "bandarqq",
  "online casino", "casino online", "casino bonus", "online gokken", "sportsbook", "free spins", "gratis spins", "sports betting", "kumarhane", "casino siteleri", "bahis siteleri", "deneme bonusu", "казино", "ставки на спорт", "オンラインカジノ", "カジノ", "바카라", "카지노", "토토사이트", "คาสิโน", "สล็อต", "บาคาร่า", "在线赌场", "nhà cái", "cá cược",
  "viagra", "cialis", "levitra", "kamagra", "sildenafil", "tadalafil", "tramadol", "xanax", "バイアグラ", "виагра",
];
// Latin words only as whole words; the other scripts have no spaces to go by.
const FINDERS = SPAM.map((w) => [w, new RegExp(/^[\x00-\u024f\u1e00-\u1eff ]+$/.test(w) ? `(?<![\\p{L}\\p{N}])${w.replace(/ /g, "[\\s_-]{0,3}")}(?![\\p{L}\\p{N}])` : w, "iu")] as const);
export const spamIn = (s: string) => FINDERS.filter(([, re]) => re.test(s)).map(([w]) => w);

// A script that hardly mixes with others says more than what the page calls itself. The first language is the guess, the others are believed.
const SCRIPTS: [RegExp, string[]][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, ["ja"]],
  [/\p{Script=Hangul}/gu, ["ko"]],
  [/\p{Script=Han}/gu, ["zh", "ja"]],
  [/\p{Script=Cyrillic}/gu, ["ru", "uk", "bg", "sr", "mk", "be", "kk", "ky", "mn", "tg"]],
  [/\p{Script=Arabic}/gu, ["ar", "fa", "ur", "ps", "ku", "ug"]],
  [/\p{Script=Thai}/gu, ["th"]],
  [/\p{Script=Hebrew}/gu, ["he", "yi"]],
  [/\p{Script=Greek}/gu, ["el"]],
  [/\p{Script=Devanagari}/gu, ["hi", "mr", "ne", "sa"]],
];
function languageOf(said: string, words: string): string | undefined {
  const letters = words.match(/\p{L}/gu)?.length ?? 0;
  const own = /^[a-z]{2,3}(?![a-z])/i.exec(said.trim())?.[0].toLowerCase();
  for (const [re, langs] of SCRIPTS) if (letters >= 20 && (words.match(re)?.length ?? 0) > letters * (langs[0] === "ja" ? 0.1 : 0.3)) return own && langs.includes(own) ? own : langs[0];
  return own;
}

// One pass from start to end. The site may be hacked, so its HTML may be made to hang a pattern that starts again at every tag.
function readHtml(html: string): { tags: { name: string; at: Record<string, string> }[]; title: string; body: string } {
  const out = { tags: [] as { name: string; at: Record<string, string> }[], title: "", body: [] as string[] };
  let pos = 0;
  while (pos < html.length) {
    const start = html.indexOf("<", pos);
    out.body.push(html.slice(pos, start < 0 ? undefined : start));
    if (start < 0) break;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end < 0) break; // a browser takes the rest as a comment too
      pos = end + 3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[start + 1] ?? "")) {
      pos = start + 1; // a loose "<"
      continue;
    }
    let end = start + 1;
    for (let quote = ""; end < html.length; end++) {
      const c = html[end];
      if (quote ? c === quote : c === ">") {
        if (!quote) break;
        quote = "";
      } else if (!quote && (c === '"' || c === "'")) quote = c;
    }
    if (end >= html.length) break;
    pos = end + 1;
    const name = /^[a-z][a-z0-9-]{0,20}/i.exec(html.slice(start + 1, start + 25))?.[0].toLowerCase();
    if (!name) continue;
    if (end - start < 20_000) out.tags.push({ name, at: attrs(html.slice(start, end + 1)) });
    if (!["script", "style", "template", "title"].includes(name)) continue;
    const close = new RegExp(`</${name}`, "gi");
    close.lastIndex = pos;
    const stop = close.exec(html)?.index;
    if (stop === undefined) break;
    if (name === "title") out.title ||= html.slice(pos, stop);
    pos = stop;
  }
  const flat = (s: string) => decode(s).replace(/\s+/g, " ").trim();
  return { tags: out.tags, title: flat(out.title), body: flat(out.body.join(" ")) };
}

// Everything one answer says, for the page itself and for the whole site.
export function lookAt(r: Answer, url: string, now: number): { page: Page; hosts: string[]; language?: string; google: string[]; links: string[] } {
  const at = new URL(url);
  const id = at.pathname + at.search;
  const there = (href: string | null | undefined) => (href && URL.canParse(href.trim(), url) && /^https?:$/.test(new URL(href.trim(), url).protocol) ? new URL(href.trim(), url) : undefined);
  const other = (u: URL | undefined) => (u && !sameHost(u.hostname, at.hostname) ? u.hostname : undefined);
  // What is hidden with CSS counts: that is how spam links are added to a page.
  const { tags, title, body } = readHtml(r.status < 300 && isHtml(r) ? r.body : "");
  const all = (...names: string[]) => tags.filter((t) => names.includes(t.name)).map((t) => t.at);
  const metas = all("meta");
  const refresh = metas.find((m) => m["http-equiv"]?.toLowerCase() === "refresh")?.content;
  const away = other(there(r.status >= 300 && r.status < 400 ? r.headers.get("location") : /url\s*=\s*["']?([^"']+)/i.exec(refresh ?? "")?.[1]));
  const anchors = all("a").map((a) => a.href);
  const about = metas.filter((m) => /^(og:)?(title|description)$|^keywords$/i.test(m.name ?? m.property ?? "")).map((m) => m.content ?? "");
  // A page that is gone has nothing on it, whatever its address says.
  const words = r.status === 404 || r.status === 410 ? [] : spamIn([plain(id), title, ...about, body, ...anchors.map((a) => plain(a ?? "")), away ?? ""].join("\n"));
  return {
    page: { kind: "page", id, title: short(title, 120), words, ...(away ? { away } : {}), read: now },
    hosts: [...new Set(all("script", "iframe").map((t) => other(there(t.src))).filter((h) => h !== undefined))],
    language: tags.length ? languageOf(all("html")[0]?.lang ?? "", `${title} ${body}`) : undefined,
    google: metas.filter((m) => m.name?.toLowerCase() === "google-site-verification").map((m) => m.content?.trim() ?? ""),
    links: anchors.map((a) => there(a)).filter((u) => u?.hostname === at.hostname).map((u) => u!.pathname + u!.search),
  };
}
const plain = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};
const isToken = (t: string) => /^[\w-]{10,100}$/.test(t);

// before: the facts of the last look. open: the paths of pages that still need the user. code: the proof code of the live check, if there is one.
export async function readOutside(site: string, o: { before?: WatchFact[]; open?: string[]; code?: string } = {}, net: OutsideNet = {}): Promise<OutsideLook> {
  const origin = siteOrigin(site);
  const { hostname } = new URL(origin);
  const now = (net.now ?? Date.now)();
  const before = o.before ?? [];
  const old = new Map(before.filter((f): f is Page => f.kind === "page").map((f) => [f.id, f]));
  const notes: string[] = [];
  const send = await connect(origin, net);
  try {
    const { run } = pace(net);
    const halt: { by?: Stopped } = {};
    const get = async (path: string, max = 2_000_000) => {
      if (halt.by) return undefined;
      return run(send.ask, origin + path, { method: "GET", headers: { accept: "*/*" } }, max).catch((e) => {
        if (!(e instanceof Stopped)) throw e;
        halt.by = e;
        return undefined;
      });
    };
    // An answer of the site itself. A redirect within the site is followed once, for the address that was asked.
    const page = async (path: string, ask: (path: string) => Promise<Answer | undefined> = get) => {
      const r = await ask(path);
      const to = r && r.status >= 300 && r.status < 400 ? r.headers.get("location") : undefined;
      const next = to && URL.canParse(to, origin + path) ? new URL(to, origin + path) : undefined;
      if (next?.origin === origin && next.pathname + next.search !== path && safePath(next.pathname + next.search)) return ask(next.pathname + next.search);
      return r;
    };

    const home = await page("/");
    if (!home) throw new Error(halt.by?.message ?? `${hostname} is not reachable`);
    if (blocked(home) || home.status === 429) throw new Error(`A firewall of ${hostname} stopped the question`);
    if (home.status >= 400) throw new Error(`The home page of ${hostname} gave an error (${home.status})`);
    const first = lookAt(home, `${origin}/`, now);
    const to = home.status >= 300 ? home.headers.get("location") : undefined;
    const next = to && URL.canParse(to, origin) ? new URL(to, origin) : undefined;
    if (home.status >= 300 && !first.page.away) throw new Error(next && next.origin !== origin ? `${hostname} sends visitors on to ${next.hostname}. Add ${next.hostname} to Domains and check that address` : `The home page of ${hostname} keeps sending visitors on`);

    // Every address of the sitemap, also the ones there is no room to read.
    const paths = new Set<string>(["/"]);
    let left = 0;
    const add = (path: string) => (!safePath(path) || path.length > 500 ? left++ : paths.has(path) ? 0 : paths.size < MAX_ADDRESSES ? paths.add(path) : left++);
    const own = (u: string) => {
      const x = URL.canParse(u) ? new URL(u) : undefined;
      return x && /^https?:$/.test(x.protocol) && sameHost(x.hostname, hostname) ? x.pathname + x.search : undefined;
    };
    const robots = await get("/robots.txt", 500_000);
    const named = robots?.status === 200 && !isHtml(robots) ? [...robots.body.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => own(m[1])).filter((p) => p !== undefined) : [];
    const queue = new Set(named.length ? named : ["/sitemap.xml"]);
    let [failed, read] = [0, 0];
    for (const path of queue) {
      if (read + failed >= MAX_SITEMAPS) break;
      const r = safePath(path) ? await page(path, (p) => get(p, MAX_XML)) : undefined;
      if (r?.status === 404 && !named.length && !read) break; // a site without a sitemap
      if (r?.status !== 200 || !/<(?:\w+:)?(urlset|sitemapindex)\b/i.test(r.body)) {
        failed++;
        continue;
      }
      read++;
      const list = locs(r.body).map(own).filter((p) => p !== undefined);
      if (/<(?:\w+:)?sitemapindex\b/i.test(r.body)) list.forEach((p) => queue.add(p));
      else list.forEach(add);
      if (r.cut) failed++;
    }
    const whole = !failed && queue.size <= MAX_SITEMAPS && !halt.by;
    if (!whole) notes.push("Not every sitemap could be read.");
    else if (!read) notes.push("There is no sitemap, so only pages that the home page links to are read.");
    first.links.slice(0, 500).forEach(add);
    if (left) notes.push(`${left} ${left === 1 ? "address was" : "addresses were"} left out.`);
    // A page with something on it is read again, also when it left the sitemap. The others stay only when the list is not whole.
    for (const p of old.values()) if (!whole || p.words.length || p.away || p.cloaked) add(p.id);

    // Read first: what is open, then what is new, then what was never read, then what was read longest ago.
    const open = new Set((o.open ?? []).slice(0, MAX_OPEN));
    const turn = (p: string) => (open.has(p) ? -3 : !old.has(p) ? -2 : (old.get(p)!.read ?? -1));
    const order = [...paths].filter((p) => p !== "/").sort((a, b) => turn(a) - turn(b));
    const looks = new Map([["/", first]]);
    let refused = 0;
    let at = 0;
    const batch = order.slice(0, MAX_READ);
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (at < batch.length && !halt.by) {
          const path = batch[at++];
          const r = await page(path);
          if (!r || r.status >= 500 || r.status === 429 || blocked(r)) refused++;
          else looks.set(path, lookAt(r, origin + path, now));
        }
      }),
    );
    if (halt.by) notes.push(halt.by.message);
    else if (refused) notes.push(`${refused} ${refused === 1 ? "page" : "pages"} gave no usable answer.`);

    // As a search engine: the home page and what was read first. Only through the client that needs the proof.
    const judged = new Set<string>();
    if (o.code) {
      try {
        const proven = await proveSite(origin, o.code, net);
        try {
          let unseen = 0;
          for (const path of ["/", ...batch].filter((p) => looks.has(p)).slice(0, MAX_AS_GOOGLE)) {
            const mine = looks.get(path)!;
            const r = await page(path, (p) => proven.get(p, { asGoogle: true }));
            if (!r || r.status >= 400 || blocked(r)) {
              unseen++; // a firewall may well refuse someone who only says to be Google
              continue;
            }
            judged.add(path);
            const theirs = lookAt(r, origin + path, now);
            const more = theirs.page.words.filter((w) => !mine.page.words.includes(w));
            const away = theirs.page.away !== mine.page.away ? theirs.page.away : undefined;
            if (more.length || away) mine.page = { ...mine.page, title: theirs.page.title || mine.page.title, words: [...mine.page.words, ...more], ...(away ? { away } : {}), cloaked: true };
            mine.hosts = [...new Set([...mine.hosts, ...theirs.hosts])];
          }
          if (unseen) notes.push(`${unseen} ${unseen === 1 ? "page was" : "pages were"} not shown to a search engine.`);
        } finally {
          proven.close();
        }
      } catch (e) {
        notes.push(`Not looked at as a search engine. ${(e as Error).message}.`);
      }
    } else notes.push("Not looked at as a search engine: that needs the proof file of Your live site.");

    // Found as a search engine before, and not looked at that way now: a visitor who sees nothing changes nothing about that.
    for (const [path, l] of looks) {
      const was = old.get(path);
      if (was?.cloaked && !judged.has(path)) l.page = { ...l.page, words: [...new Set([...l.page.words, ...was.words])], ...(was.away ? { away: was.away } : {}), cloaked: true };
    }
    const facts: WatchFact[] = [...paths].map((path) => looks.get(path)?.page ?? old.get(path) ?? { kind: "page", id: path, title: "", words: spamIn(plain(path)) });
    const unread = facts.filter((f) => f.kind === "page" && !f.read).length;
    if (unread) notes.unshift(`${unread} of ${facts.length} addresses ${unread === 1 ? "is" : "are"} not read yet. Check again to read more.`);
    const uses = new Map<string, Seen>();
    const use = (kind: Seen["kind"], id: string, page: string) => uses.has(`${kind} ${id}`) || uses.set(`${kind} ${id}`, { kind, id, page });
    for (const [path, l] of looks) {
      l.hosts.forEach((h) => use("script", h, path));
      if (l.language) use("language", l.language, path);
    }
    first.google.filter(isToken).forEach((t) => use("verification", `tag:${t}`, "/"));
    const bare = hostname.replace(/^www\./, "");
    const records = await Promise.all([...new Set([hostname, bare])].map((h) => (net.txt ?? resolveTxt)(h).catch((e: NodeJS.ErrnoException) => (e.code === "ENODATA" || e.code === "ENOTFOUND" ? [] : undefined))));
    if (records.includes(undefined)) notes.push("The TXT records could not be read.");
    for (const t of records.flatMap((r) => r ?? [])) {
      const token = /^google-site-verification=(.+)$/.exec(t.join("").trim())?.[1];
      if (token && isToken(token)) use("verification", `dns:${token}`, "DNS");
    }
    // Seen before on a page that was not read now: still there, as far as anyone knows.
    for (const f of before) if ("page" in f && (f.page === "DNS" ? records.includes(undefined) : paths.has(f.page) && !looks.has(f.page))) use(f.kind, f.id, f.page);
    return { facts: [...facts, ...uses.values()], notes, partly: !whole || !!halt.by || refused > 0 || unread > 0 };
  } finally {
    send.close();
  }
}
