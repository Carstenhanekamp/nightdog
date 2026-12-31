import { defaultProjectsDir, domainOf, readOutside, readWordPress, SiteSilent, toolsDir, type OutsideLook, type WordPressAccess } from "@nightdog/adapters";
import { accept, combine, compare, levelOf, newKeys, writeText } from "@nightdog/core";
import type { Finding, WatchChange, WatchFact, WatchItem, WatchLevel, WatchSnapshot, WatchState } from "@nightdog/protocol";
import { pluginVersion, pluginZip } from "@nightdog/wordpress";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setDomain } from "./domains.ts";
import { liveSites } from "./liveCheck.ts";
import { readSecurity, saveRun } from "./security.ts";

// What changed on a live site since the user confirmed it (plan 0096, decisions 0142 and 0143), from two sources that each keep their own
// list: who has access, from the plugin (watch), and what everyone can see (outside). Only the app starts, confirms or stops this, on a click: the key of
// the site is in the keychain, which the MCP server never asks for. The server only sees the findings, like those of a scan.

const YEAR = 365 * 86_400_000;

type Source = "watch" | "outside";

interface Kept {
  site: string;
  source: Source;
  notes?: string[];
  partly?: boolean;
  version?: string;
  approved: WatchFact[];
  last?: WatchSnapshot;
  first: WatchFact[]; // what the first look found and nobody confirmed yet. Compared like the rest, so a change to it shows
  seen: string[]; // changes that are in the history already
  problem?: WatchState["problem"];
  history: WatchState["history"];
}

const isKey = (key: unknown): key is string => typeof key === "string" && /^[0-9a-f]{64}$/.test(key);
const mac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
// What the site gets to see. Not the key itself: with that, someone on the site could also sign what was confirmed here.
const tokenOf = (key: string, host: string) => mac(key, `access:${host}`);
const hostOf = (site: string) => new URL(site).host;
// App data, not the cache, so the OS does not clear it, and not the repo.
const fileOf = (site: string, source: Source) => join(toolsDir(), "..", source, `${createHash("sha256").update(hostOf(site)).digest("hex").slice(0, 16)}.json`);

const fresh = (site: string, source: Source): Kept => ({ site, source, approved: [], first: [], seen: [], history: [] });
async function load(site: string, source: Source, key: string): Promise<{ kept: Kept; untrusted: boolean }> {
  const text = await readFile(fileOf(site, source), "utf8").catch((e) => (e.code === "ENOENT" ? "" : Promise.reject(e)));
  // No file is not a first time: it is made together with the key.
  try {
    const { state, sign } = JSON.parse(text) as { state: string; sign: string };
    const good = Buffer.from(mac(key, `state:${state}`));
    if (Buffer.byteLength(sign) === good.length && timingSafeEqual(Buffer.from(sign), good)) return { kept: JSON.parse(state), untrusted: false };
  } catch {}
  return { kept: fresh(site, source), untrusted: true };
}
const save = (kept: Kept, key: string) => {
  const state = JSON.stringify(kept);
  return writeText(fileOf(kept.site, kept.source), JSON.stringify({ state, sign: mac(key, `state:${state}`) }));
};

// One change at a time for each site: a check that ends while the user confirms something must not undo that.
const queue = new Map<string, Promise<unknown>>();
function alone<T>(site: string, work: () => Promise<T>): Promise<T> {
  const next = (queue.get(site) ?? Promise.resolve()).then(work, work);
  queue.set(site, next.catch(() => {}));
  return next;
}

// The sites that are watched for this project. Kept here, since the list of the project is in Git: who can push could take a site off it.
const listOf = (root: string, source: Source) => join(toolsDir(), "..", source, `sites-${createHash("sha256").update(root).digest("hex").slice(0, 16)}.json`);
const watchedSites = (root: string, source: Source): Promise<string[]> =>
  readFile(listOf(root, source), "utf8").then((t) => (JSON.parse(t) as unknown[]).filter((s): s is string => typeof s === "string" && URL.canParse(s) && new URL(s).origin === s)).catch(() => []);
const allSites = async (root: string, source: Source) => [...new Set([...(await watchedSites(root, source)), ...(await liveSites(root))])];
async function remember(root: string, source: Source, site: string, on: boolean): Promise<void> {
  const list = await watchedSites(root, source);
  if (list.includes(site) !== on) await writeText(listOf(root, source), JSON.stringify(on ? [...list, site] : list.filter((s) => s !== site)));
}

async function own(root: string, source: Source, site: unknown, key: unknown): Promise<{ site: string; key: string }> {
  const found = (await allSites(root, source)).find((s) => s === site);
  if (!found) throw new Error("This address is not one of the project's own sites. Add it under Domains first.");
  if (!isKey(key)) throw new Error(source === "watch" ? "Make the plugin for this site first" : "Check this site first");
  return { site: found, key };
}

const keyOf = (f: WatchFact) => `${f.kind} ${f.id}`;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
// What is only shown is left out: the same person at the same place an hour later is no other change, nor is a page that was read again.
const idOf = ({ what, fact }: WatchChange) => hash([what, fact.kind === "account" || fact.kind === "plugin" ? fact : fact.kind === "page" ? { ...fact, title: undefined, read: undefined } : keyOf(fact)]);
const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const slug = (file: string) => file.replace(/[^\w./-]/g, "?").slice(0, 80);

const languageName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};
const roles = (names: string[]) => (names.length ? `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}` : "no role");

// Titles hold no text that the site chose, but for a file name without spaces: they are read by AI tools too.
function describe(c: WatchChange, first: boolean, approved: WatchFact[]): Pick<WatchItem, "title" | "detail" | "todo" | "url"> {
  const { fact, before, what } = c;
  const lines: (string | false | undefined)[] = [];
  if (fact.kind === "account") {
    const old = before?.kind === "account" ? before : undefined;
    const others = approved.filter((a) => a.kind === "account" && a.id !== fact.id);
    const title =
      what === "gone" ? (fact.admin ? "An administrator is gone" : "An account with extra rights is gone")
      : fact.hidden && !old?.hidden ? "An account is hidden from the list in WordPress"
      : !old ? (first ? (fact.admin ? "Administrator to confirm" : "Account with extra rights to confirm") : fact.admin ? "New administrator" : "New account with extra rights")
      : fact.admin && !old.admin ? "An account became administrator"
      : fact.address !== old.address ? "The mail address of an account changed"
      : newKeys(old.keys, fact.keys) > 0 ? "An account has a new way in for programs"
      : "The rights of an account changed";
    // Everything that changed, since one click confirms all of it.
    const changed = what === "changed" && old && [
      fact.admin !== old.admin && (fact.admin ? "now administrator" : "no longer administrator"),
      `${old.roles}` !== `${fact.roles}` && `role was ${roles(old.roles)}`,
      old.rights && fact.rights && old.rights !== fact.rights && "what it can do",
      old.address !== fact.address && `mail address${old.domain !== fact.domain ? `, was at ${old.domain || "no domain"}` : ""}`,
      newKeys(old.keys, fact.keys) > 0 && "a new application password",
      !!old.hidden !== !!fact.hidden && (fact.hidden ? "now hidden" : "no longer hidden"),
    ].filter(Boolean);
    lines.push(
      changed && changed.length > 0 && `Changed: ${changed.join("; ")}.`,
      `Account ${fact.id}: ${roles(fact.roles)}${fact.domain ? `, address at ${fact.domain}` : ""}${fact.createdAt ? `, made on ${day(fact.createdAt)}` : ""}.`,
      fact.keys.length > 0 && `${fact.keys.length} application ${fact.keys.length === 1 ? "password" : "passwords"}.`,
      what !== "gone" && fact.domain && others.length > 0 && !others.some((o) => o.kind === "account" && o.domain === fact.domain) && "Nobody else you confirmed has an address there.",
    );
    const todo = what === "gone" ? ["Ask who removed it.", "Look whether other accounts were added at the same time."] : ["Open the account in WordPress and see whose it is.", "Take away its rights, and change the passwords of all administrators.", "Then look at the other sites in the same hosting account."];
    return { title, detail: lines.filter(Boolean).join(" "), todo, ...(what === "gone" ? {} : { url: `${c.site}/wp-admin/user-edit.php?user_id=${encodeURIComponent(fact.id)}` }) };
  }
  if (fact.kind === "plugin") {
    const old = before?.kind === "plugin" ? before : undefined;
    const title = what === "gone" ? "A security plugin is gone" : what === "new" ? (first ? "Plugin to confirm" : "New plugin") : fact.active && !old?.active ? "A plugin was switched on" : !fact.active && old?.active ? "A security plugin was switched off" : "A plugin has another name";
    return { title: `${title}: ${slug(fact.id)}`, detail: `${fact.name}${fact.version ? ` ${fact.version}` : ""}, ${fact.active ? "on" : "off"}.${what === "changed" && old ? ` Was: ${old.name}${old.version ? ` ${old.version}` : ""}, ${old.active ? "on" : "off"}.` : ""}`, todo: ["Ask the other administrators first.", "Nobody did this: switch the plugin off and look for new accounts.", "Change the passwords of all administrators."], url: `${c.site}/wp-admin/plugins.php` };
  }
  if (fact.kind === "sign-in")
    return { title: first ? "Sign-in to confirm" : "An administrator signed in from a new network", detail: `Account ${fact.account}, network ${fact.network}${fact.at ? `, ${new Date(fact.at).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}.`, todo: ["Ask the owner of the account whether they were at another place.", "If not, end all sessions of that account in WordPress and change its password.", "Look for new accounts and plugins."], url: `${c.site}/wp-admin/user-edit.php?user_id=${encodeURIComponent(fact.account)}` };
  const doubt = ["Ask the others who work on the site first.", "Nobody did this: look for accounts and plugins you do not know, and change the passwords of all administrators."];
  if (fact.kind === "page") {
    const title =
      fact.id === "/" && fact.away ? "The home page sends visitors to another site"
      : fact.words.length ? `Gambling or pharmacy words on a page: ${slug(fact.id)}`
      : fact.cloaked ? `A page shows search engines something else: ${slug(fact.id)}`
      : `A page sends visitors to another site: ${slug(fact.id)}`;
    const said = [fact.words.length && `Found: ${fact.words.slice(0, 5).join(", ")}.`, fact.away && `Goes to ${fact.away}.`, fact.cloaked && "Only search engines get this.", !fact.read && "Only the address was seen, the page is not read yet.", fact.title && `Title: ${fact.title}`];
    return { title, detail: said.filter(Boolean).join(" "), todo: [...doubt, "Remove it, and look in Google Search Console for other pages like it."], url: c.site + fact.id };
  }
  const on = "page" in fact && fact.page !== "/" ? slug(fact.page) : "the home page";
  const where = "page" in fact && fact.page !== "DNS" ? { url: c.site + fact.page } : {};
  if (fact.kind === "script") return { title: `${first ? "Code from another address to confirm" : "Code from a new address"}: ${slug(fact.id)}`, detail: `On ${on}.`, todo: [...doubt, "Find where it is loaded, and remove it."], ...where };
  if (fact.kind === "language") return { title: `${first ? "Language to confirm" : "Pages in a new language"}: ${languageName(fact.id)}`, detail: `On ${on}.`, todo: [...doubt, "Look in Google Search Console which pages of your site it knows."], ...where };
  if (fact.kind === "verification") {
    const [at, code] = [fact.id.slice(0, fact.id.indexOf(":")), fact.id.slice(fact.id.indexOf(":") + 1)];
    return { title: first ? "Owner in Google Search Console to confirm" : "Someone new can prove to Google that the site is theirs", detail: `${at === "dns" ? "TXT record in DNS" : "Tag on the home page"}, code ${code.slice(0, 12)}…`, todo: ["Look in Google Search Console, under Settings, Users and permissions, who the owners are.", `Not yours? Remove the ${at === "dns" ? "TXT record" : "tag"}, and then that owner.`, "Change the passwords of all administrators."], ...where };
  }
  return { title: "Something on the site changed", detail: slug(fact.id), todo: [] };
}

function itemsOf(kept: Kept): WatchItem[] {
  if (!kept.last) return [];
  const changes = compare([...kept.approved, ...kept.first], kept.last);
  // From the first look and still the same: to confirm once.
  const [waiting, other] = [new Set(kept.first.map(keyOf)), new Set(changes.map((c) => keyOf(c.fact)))];
  const { site, source, at } = kept.last;
  const first = kept.last.facts.filter((f) => waiting.has(keyOf(f)) && !other.has(keyOf(f))).map((fact): WatchChange => ({ site, source, at, what: "new", fact }));
  // What was there at the first look is one list to go through, not an alarm by its number.
  const together = new Map<WatchChange, WatchLevel>(combine(changes).flatMap((a) => a.changes.map((c) => [c, a.level] as const)));
  const rank = { critical: 0, warning: 1, quiet: 2 };
  const kinds = ["account", "sign-in", "plugin", "page", "verification", "script", "language"]; // who before what
  const row = (c: WatchChange, isFirst: boolean): WatchItem => ({ ...c, id: idOf(c), level: together.get(c) ?? levelOf(c), first: isFirst, ...describe(c, isFirst, kept.approved) });
  return [...changes.map((c) => row(c, false)), ...first.map((c) => row(c, true))]
    .filter((i) => i.level !== "quiet")
    .sort((a, b) => Number(a.first) - Number(b.first) || rank[a.level] - rank[b.level] || kinds.indexOf(a.fact.kind) - kinds.indexOf(b.fact.kind));
}

const stateOf = async (root: string, kept: Kept, untrusted: boolean): Promise<WatchState> => ({
  sites: await allSites(root, kept.source),
  ...((await liveSites(root)).includes(kept.site) ? {} : { dropped: true }),
  site: kept.site,
  ...(kept.last ? { checkedAt: kept.last.at } : {}),
  ...(kept.problem ? { problem: kept.problem } : {}),
  ...(kept.source === "watch" && kept.version && kept.version !== pluginVersion() ? { outdated: true } : {}),
  ...(untrusted ? { untrusted } : {}),
  ...(kept.notes?.length ? { notes: kept.notes } : {}),
  ...(kept.partly ? { partly: true } : {}),
  items: itemsOf(kept),
  confirmed: kept.approved.length,
  history: [...kept.history].reverse(),
});

const MOST = 10; // findings of one kind of trouble; a hacked site can have thousands of pages
// For Issues and the AI tools: the same list as findings.
async function report(root: string, kept: Kept): Promise<void> {
  const { source } = kept;
  const host = hostOf(kept.site);
  const items = itemsOf(kept);
  const loud = items.filter((i) => !i.first || i.fact.kind === "account" || i.fact.kind === "page");
  const shown = loud.filter((i, n) => i.fact.kind !== "page" || loud.slice(0, n).filter((x) => x.fact.kind === "page").length < MOST);
  const mine: Finding[] = shown
    .map((i) => ({ key: `${source}:${host}:${i.id}`, source, rule: i.fact.kind, title: i.title, severity: i.first ? (i.level === "critical" ? "high" : "medium") : i.level === "critical" ? "critical" : "medium", url: i.url ?? kept.site, detail: i.detail, fix: i.todo.join(" ") }));
  if (loud.length > shown.length) mine.push({ key: `${source}:${host}:more`, source, rule: "page", title: `${loud.length - shown.length} more pages with the same kind of trouble`, severity: "critical", url: kept.site });
  const rest = items.length - loud.length; // the other things of the first look: one line, not one for each
  const what = source === "watch" ? ["plugin or sign-in", "plugins and sign-ins"] : ["thing seen from outside", "things seen from outside"];
  if (rest) mine.push({ key: `${source}:${host}:first`, source, rule: "first-look", title: `${rest} ${what[rest === 1 ? 0 : 1]} to confirm once`, severity: "medium", url: kept.site });
  if (kept.problem?.silent) mine.unshift({ key: `watch:${host}:silent`, source: "watch", rule: "silent", title: "The site no longer tells Nightdog who has access", severity: "critical", url: kept.site, detail: kept.problem.text, fix: "Check once more. Still no answer: look in WordPress whether the Nightdog plugin is on and whether there are new accounts or plugins." });
  const sites = new Set((await allSites(root, source)).map(hostOf));
  const others = ((await readSecurity(root)).runs.find((r) => r.source === source)?.findings ?? []).filter((f) => {
    const at = f.key.slice(source.length + 1, f.key.lastIndexOf(":"));
    return at !== host && sites.has(at);
  });
  const partial = kept.problem?.text ?? kept.notes?.join(" ");
  await saveRun(root, source, { site: kept.site, findings: [...others, ...mine], ...(partial ? { partial } : {}) });
}

// A live site without its code: a folder with only its address. Gives the folder, to open like any project.
export async function addSite(address: string, parent: string): Promise<string> {
  const host = domainOf(address);
  if (!host) throw new Error("This is not the address of a website");
  const folder = join(parent, host);
  if (parent === defaultProjectsDir()) await mkdir(parent, { recursive: true }); // a folder the user chose is never made up
  await mkdir(folder).catch((e) => (e.code === "EEXIST" ? undefined : Promise.reject(e)));
  const inside = await readdir(folder);
  if (inside.some((n) => n !== ".DS_Store") && !inside.includes(".nightdog")) throw new Error(`${folder} already has other files in it. Open that folder instead`);
  await setDomain(folder, host, true);
  return folder;
}

export async function readWatch(root: string, site?: unknown, key?: unknown, source: Source = "watch"): Promise<WatchState> {
  const sites = await allSites(root, source);
  const found = sites.find((s) => s === site);
  if (!found || !isKey(key)) return { sites, items: [], confirmed: 0, history: [] };
  const { kept, untrusted } = await load(found, source, key);
  return stateOf(root, kept, untrusted);
}

// Writes the plugin for this site to the place the user chose. isNew: the app just made the key.
export async function writePlugin(root: string, o: { site: unknown; key: unknown; path: unknown; isNew?: unknown }): Promise<void> {
  const { site, key } = await own(root, "watch", o.site, o.key);
  if (typeof o.path !== "string" || !/\.zip$/i.test(o.path)) throw new Error("Save the plugin as a .zip file");
  if (o.isNew === true) await alone(site, () => save(fresh(site, "watch"), key));
  await remember(root, "watch", site, true);
  await writeFile(o.path, pluginZip(hostOf(site), tokenOf(key, hostOf(site))));
}

export async function checkWatch(root: string, o: { site: unknown; key: unknown }, read: (site: string, token: string) => Promise<WordPressAccess> = readWordPress, now = Date.now()): Promise<WatchState> {
  const { site, key } = await own(root, "watch", o.site, o.key);
  return take(root, "watch", site, key, await read(site, tokenOf(key, hostOf(site))).catch((e: Error) => e), now);
}

// isNew: the app just made the key. code: the proof code of the live check, for the look as a search engine.
export async function checkOutside(root: string, o: { site: unknown; key: unknown; isNew?: unknown; code?: unknown }, read: typeof readOutside = readOutside, now = Date.now()): Promise<WatchState> {
  const { site, key } = await own(root, "outside", o.site, o.key);
  if (o.isNew === true) await alone(site, () => save(fresh(site, "outside"), key));
  const { kept } = await load(site, "outside", key);
  const open = itemsOf(kept).flatMap((i) => (i.fact.kind === "page" ? [i.fact.id] : "page" in i.fact ? [i.fact.page] : []));
  return take(root, "outside", site, key, await read(site, { before: kept.last?.facts, open: [...new Set(open)], code: isKey(o.code) ? o.code : undefined }).catch((e: Error) => e), now);
}

// One look: compares it with what was confirmed, and keeps both.
async function take(root: string, source: Source, site: string, key: string, seen: WordPressAccess | OutsideLook | Error, now: number): Promise<WatchState> {
  return alone(site, async () => {
    const { kept, untrusted } = await load(site, source, key);
    const note = (text: string) => kept.history.push({ at: now, text });
    if (untrusted) note("The file with what you confirmed was changed or removed by something else. Confirm everything again");
    if (seen instanceof Error) {
      // Before the first good answer the plugin is only not there yet. A site that cannot be reached says nothing either way.
      const silent = !!kept.last && seen instanceof SiteSilent;
      if (silent && !kept.problem?.silent) note(`The site stopped telling who has access. ${seen.message}`);
      kept.problem = { at: now, text: seen.message, silent };
    } else {
      if (kept.problem?.silent) note("The site tells who has access again");
      delete kept.problem;
      if ("version" in seen) kept.version = seen.version;
      else [kept.notes, kept.partly] = [seen.notes, seen.partly];
      const last = { site, source, at: now, facts: seen.facts };
      const home = seen.facts.find((f) => f.kind === "language" && f.page === "/");
      if (!kept.last) {
        // The language of the home page is the one the site has. Nothing else is confirmed by the first look.
        kept.first = seen.facts.filter((f) => f !== home);
        if (home) kept.approved.push(home);
        note("First look");
      }
      const here = new Set(last.facts.map(keyOf));
      const lists = { first: new Map(kept.first.filter((f) => f.kind !== "sign-in" || here.has(keyOf(f))).map((f) => [keyOf(f), f])), approved: new Map(kept.approved.map((f) => [keyOf(f), f])) }; // a session that ended and comes back is new
      // A page of the first look that is read only now: what is on it belongs to that first look.
      const late = new Set([...lists.first.values()].flatMap((f) => (f.kind === "page" && !f.read ? [f.id] : [])));
      for (const f of last.facts) {
        const [k, on] = [keyOf(f), f.kind === "page" ? f.id : "page" in f ? f.page : undefined];
        if (on !== undefined && late.has(on) && (f.kind === "page" || !(lists.first.has(k) || lists.approved.has(k)))) lists.first.set(k, f);
      }
      // Quiet changes, such as a new version of a plugin, are taken over. Not at the first look: that one confirms nothing.
      for (const c of compare([...lists.approved.values(), ...lists.first.values()], last)) {
        if (levelOf(c) !== "quiet") continue;
        const k = keyOf(c.fact);
        const list = lists.first.has(k) ? lists.first : lists.approved; // a new version does not confirm the plugin
        if (c.what === "gone") list.delete(k);
        else list.set(k, c.fact);
      }
      kept.first = [...lists.first.values()];
      kept.approved = [...lists.approved.values()];
      kept.last = last;
      const items = itemsOf(kept);
      const seenBefore = new Set(kept.seen);
      const news = items.filter((i) => !i.first && !seenBefore.has(i.id));
      for (const i of news.slice(0, MOST)) note(`${i.title}. ${i.detail}`);
      if (news.length > MOST) note(`${news.length - MOST} more changes in the same check`);
      kept.seen = items.map((i) => i.id);
    }
    kept.history = kept.history.filter((h) => now - h.at < YEAR);
    await save(kept, key); // also after a file that was tampered with: from here on it is the user's own again, with nothing confirmed
    await remember(root, source, site, true);
    await report(root, kept);
    return stateOf(root, kept, untrusted);
  });
}

// *This was me*: one change, exactly as the user saw it.
export async function confirmWatch(root: string, o: { site: unknown; key: unknown; id: unknown }, now = Date.now(), source: Source = "watch"): Promise<WatchState> {
  const { site, key } = await own(root, source, o.site, o.key);
  return alone(site, async () => {
    const { kept, untrusted } = await load(site, source, key);
    const item = itemsOf(kept).find((i) => i.id === o.id);
    if (!item) throw new Error("This changed since you saw it. Look at the list again.");
    kept.approved = accept(kept.approved, item);
    kept.first = kept.first.filter((f) => keyOf(f) !== keyOf(item.fact));
    kept.history.push({ at: now, text: `You confirmed: ${item.title}. ${item.detail}` });
    await save(kept, key);
    await report(root, kept);
    return stateOf(root, kept, untrusted);
  });
}

// Forgets everything about this site. The app removes the key from the keychain, so the plugin answers nobody any more.
export async function stopWatch(root: string, o: { site: unknown }, source: Source = "watch"): Promise<WatchState> {
  const site = (await allSites(root, source)).find((s) => s === o.site);
  if (!site) throw new Error("This address is not one of the project's own sites");
  return alone(site, async () => {
    await rm(fileOf(site, source), { force: true });
    await remember(root, source, site, false);
    const rest = ((await readSecurity(root)).runs.find((r) => r.source === source)?.findings ?? []).filter((f) => !f.key.startsWith(`${source}:${hostOf(site)}:`));
    await saveRun(root, source, { findings: rest }, { seen: () => "dropped" });
    return { sites: await allSites(root, source), items: [], confirmed: 0, history: [] };
  });
}
