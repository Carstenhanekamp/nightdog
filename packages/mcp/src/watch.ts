import { defaultProjectsDir, domainOf, SiteSilent, readWordPress, toolsDir, type WordPressAccess } from "@nightdog/adapters";
import { accept, combine, compare, levelOf, newKeys, writeText } from "@nightdog/core";
import type { Finding, WatchChange, WatchFact, WatchItem, WatchLevel, WatchSnapshot, WatchState } from "@nightdog/protocol";
import { pluginVersion, pluginZip } from "@nightdog/wordpress";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setDomain } from "./domains.ts";
import { liveSites } from "./liveCheck.ts";
import { readSecurity, saveRun } from "./security.ts";

// Who has access to a live site (plan 0096, decision 0142). Only the app starts, confirms or stops this, on a click: the key of
// the site is in the keychain, which the MCP server never asks for. The server only sees the findings, like those of a scan.

const YEAR = 365 * 86_400_000;

interface Kept {
  site: string;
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
const fileOf = (site: string) => join(toolsDir(), "..", "watch", `${createHash("sha256").update(hostOf(site)).digest("hex").slice(0, 16)}.json`);

const fresh = (site: string): Kept => ({ site, approved: [], first: [], seen: [], history: [] });
async function load(site: string, key: string): Promise<{ kept: Kept; untrusted: boolean }> {
  const text = await readFile(fileOf(site), "utf8").catch((e) => (e.code === "ENOENT" ? "" : Promise.reject(e)));
  // No file is not a first time: it is made together with the plugin.
  try {
    const { state, sign } = JSON.parse(text) as { state: string; sign: string };
    const good = Buffer.from(mac(key, `state:${state}`));
    if (Buffer.byteLength(sign) === good.length && timingSafeEqual(Buffer.from(sign), good)) return { kept: JSON.parse(state), untrusted: false };
  } catch {}
  return { kept: fresh(site), untrusted: true };
}
const save = (kept: Kept, key: string) => {
  const state = JSON.stringify(kept);
  return writeText(fileOf(kept.site), JSON.stringify({ state, sign: mac(key, `state:${state}`) }));
};

// One change at a time for each site: a check that ends while the user confirms something must not undo that.
const queue = new Map<string, Promise<unknown>>();
function alone<T>(site: string, work: () => Promise<T>): Promise<T> {
  const next = (queue.get(site) ?? Promise.resolve()).then(work, work);
  queue.set(site, next.catch(() => {}));
  return next;
}

// The sites that are watched for this project. Kept here, since the list of the project is in Git: who can push could take a site off it.
const listOf = (root: string) => join(toolsDir(), "..", "watch", `sites-${createHash("sha256").update(root).digest("hex").slice(0, 16)}.json`);
const watchedSites = (root: string): Promise<string[]> =>
  readFile(listOf(root), "utf8").then((t) => (JSON.parse(t) as unknown[]).filter((s): s is string => typeof s === "string" && URL.canParse(s) && new URL(s).origin === s)).catch(() => []);
const allSites = async (root: string) => [...new Set([...(await watchedSites(root)), ...(await liveSites(root))])];
async function remember(root: string, site: string, on: boolean): Promise<void> {
  const list = await watchedSites(root);
  if (list.includes(site) !== on) await writeText(listOf(root), JSON.stringify(on ? [...list, site] : list.filter((s) => s !== site)));
}

async function own(root: string, site: unknown, key: unknown): Promise<{ site: string; key: string }> {
  const found = (await allSites(root)).find((s) => s === site);
  if (!found) throw new Error("This address is not one of the project's own sites. Add it under Domains first.");
  if (!isKey(key)) throw new Error("Make the plugin for this site first");
  return { site: found, key };
}

const keyOf = (f: WatchFact) => `${f.kind} ${f.id}`;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
// The time of a sign-in is left out: the same person at the same place again is no other change.
const idOf = (c: WatchChange) => hash([c.what, c.fact.kind === "sign-in" ? keyOf(c.fact) : c.fact]);
const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const slug = (file: string) => file.replace(/[^\w./-]/g, "?").slice(0, 80);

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
  const kinds = ["account", "sign-in", "plugin"]; // who before what
  const row = (c: WatchChange, isFirst: boolean): WatchItem => ({ ...c, id: idOf(c), level: together.get(c) ?? levelOf(c), first: isFirst, ...describe(c, isFirst, kept.approved) });
  return [...changes.map((c) => row(c, false)), ...first.map((c) => row(c, true))]
    .filter((i) => i.level !== "quiet")
    .sort((a, b) => Number(a.first) - Number(b.first) || rank[a.level] - rank[b.level] || kinds.indexOf(a.fact.kind) - kinds.indexOf(b.fact.kind));
}

const stateOf = async (root: string, kept: Kept, untrusted: boolean): Promise<WatchState> => ({
  sites: await allSites(root),
  ...((await liveSites(root)).includes(kept.site) ? {} : { dropped: true }),
  site: kept.site,
  ...(kept.last ? { checkedAt: kept.last.at } : {}),
  ...(kept.problem ? { problem: kept.problem } : {}),
  ...(kept.version && kept.version !== pluginVersion() ? { outdated: true } : {}),
  ...(untrusted ? { untrusted } : {}),
  items: itemsOf(kept),
  confirmed: kept.approved.length,
  history: [...kept.history].reverse(),
});

// For Issues and the AI tools: the same list as findings.
async function report(root: string, kept: Kept): Promise<void> {
  const host = hostOf(kept.site);
  const items = itemsOf(kept);
  const mine: Finding[] = items
    .filter((i) => !i.first || i.fact.kind === "account")
    .map((i) => ({ key: `watch:${host}:${i.id}`, source: "watch", rule: i.fact.kind, title: i.title, severity: i.first ? (i.level === "critical" ? "high" : "medium") : i.level === "critical" ? "critical" : "medium", url: i.url ?? kept.site, detail: i.detail, fix: i.todo.join(" ") }));
  const rest = items.length - mine.length; // plugins and sign-ins of the first look: one line, not one for each
  if (rest) mine.push({ key: `watch:${host}:first`, source: "watch", rule: "first-look", title: `${rest} ${rest === 1 ? "plugin or sign-in" : "plugins and sign-ins"} to confirm once`, severity: "medium", url: kept.site });
  if (kept.problem?.silent) mine.unshift({ key: `watch:${host}:silent`, source: "watch", rule: "silent", title: "The site no longer tells Nightdog who has access", severity: "critical", url: kept.site, detail: kept.problem.text, fix: "Check once more. Still no answer: look in WordPress whether the Nightdog plugin is on and whether there are new accounts or plugins." });
  const sites = new Set((await allSites(root)).map(hostOf));
  const others = ((await readSecurity(root)).runs.find((r) => r.source === "watch")?.findings ?? []).filter((f) => {
    const at = f.key.slice("watch:".length, f.key.lastIndexOf(":"));
    return at !== host && sites.has(at);
  });
  await saveRun(root, "watch", { site: kept.site, findings: [...others, ...mine], ...(kept.problem ? { partial: kept.problem.text } : {}) });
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

export async function readWatch(root: string, site?: unknown, key?: unknown): Promise<WatchState> {
  const sites = await allSites(root);
  const found = sites.find((s) => s === site);
  if (!found || !isKey(key)) return { sites, items: [], confirmed: 0, history: [] };
  const { kept, untrusted } = await load(found, key);
  return stateOf(root, kept, untrusted);
}

// Writes the plugin for this site to the place the user chose. isNew: the app just made the key.
export async function writePlugin(root: string, o: { site: unknown; key: unknown; path: unknown; isNew?: unknown }): Promise<void> {
  const { site, key } = await own(root, o.site, o.key);
  if (typeof o.path !== "string" || !/\.zip$/i.test(o.path)) throw new Error("Save the plugin as a .zip file");
  if (o.isNew === true) await alone(site, () => save(fresh(site), key));
  await remember(root, site, true);
  await writeFile(o.path, pluginZip(hostOf(site), tokenOf(key, hostOf(site))));
}

export async function checkWatch(root: string, o: { site: unknown; key: unknown }, read: (site: string, token: string) => Promise<WordPressAccess> = readWordPress, now = Date.now()): Promise<WatchState> {
  const { site, key } = await own(root, o.site, o.key);
  const seen = await read(site, tokenOf(key, hostOf(site))).catch((e: Error) => e);
  return alone(site, async () => {
    const { kept, untrusted } = await load(site, key);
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
      kept.version = seen.version;
      const last = { site, source: "wordpress", at: now, facts: seen.facts };
      if (!kept.last) {
        kept.first = seen.facts;
        note("First look");
      }
      // Quiet changes, such as a new version of a plugin, are taken over. Not at the first look: that one confirms nothing.
      const here = new Set(last.facts.map(keyOf));
      kept.first = kept.first.filter((f) => f.kind !== "sign-in" || here.has(keyOf(f))); // a session that ended and comes back is new
      for (const c of compare([...kept.approved, ...kept.first], last)) {
        if (levelOf(c) !== "quiet") continue;
        const list = kept.first.some((f) => keyOf(f) === keyOf(c.fact)) ? "first" : "approved"; // a new version does not confirm the plugin
        kept[list] = accept(kept[list], c);
      }
      kept.last = last;
      const items = itemsOf(kept);
      for (const i of items) if (!i.first && !kept.seen.includes(i.id)) note(`${i.title}. ${i.detail}`);
      kept.seen = items.map((i) => i.id);
    }
    kept.history = kept.history.filter((h) => now - h.at < YEAR);
    await save(kept, key); // also after a file that was tampered with: from here on it is the user's own again, with nothing confirmed
    await remember(root, site, true);
    await report(root, kept);
    return stateOf(root, kept, untrusted);
  });
}

// *This was me*: one change, exactly as the user saw it.
export async function confirmWatch(root: string, o: { site: unknown; key: unknown; id: unknown }, now = Date.now()): Promise<WatchState> {
  const { site, key } = await own(root, o.site, o.key);
  return alone(site, async () => {
    const { kept, untrusted } = await load(site, key);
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
export async function stopWatch(root: string, o: { site: unknown }): Promise<WatchState> {
  const site = (await allSites(root)).find((s) => s === o.site);
  if (!site) throw new Error("This address is not one of the project's own sites");
  return alone(site, async () => {
    await rm(fileOf(site), { force: true });
    await remember(root, site, false);
    const rest = ((await readSecurity(root)).runs.find((r) => r.source === "watch")?.findings ?? []).filter((f) => !f.key.startsWith(`watch:${hostOf(site)}:`));
    await saveRun(root, "watch", { findings: rest }, { seen: () => "dropped" });
    return { sites: await allSites(root), items: [], confirmed: 0, history: [] };
  });
}
