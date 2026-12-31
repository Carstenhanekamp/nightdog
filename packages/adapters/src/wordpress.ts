import type { WatchFact } from "@nightdog/protocol";
import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { blocked, short } from "./liveCheck.ts";
import { connect, siteOrigin, UA, type LiveNet } from "./liveProof.ts";

// Reads who has access to a WordPress site through Nightdog's own plugin (plan 0096). One fixed address, one GET, no redirects:
// the key goes to that site and nowhere else. The answer comes from a site that may be broken into, so nothing in it is trusted.

const TIMEOUT = 20_000;
const MAX = 5_000_000;
const FRESH = 15 * 60_000; // the clock of a site can be off a little
// Who has one of these can take the whole site.
const ADMIN = ["manage_options", "install_plugins", "activate_plugins", "edit_plugins", "upload_plugins", "install_themes", "edit_themes", "edit_files", "update_core", "create_users", "promote_users", "unfiltered_upload"];
// Plugins that guard a site, by their folder. Someone who breaks in switches these off first.
const GUARDS = new Set(["wordfence", "sucuri-scanner", "better-wp-security", "all-in-one-wp-security-and-firewall", "wp-cerber", "ninjafirewall", "wp-simple-firewall", "defender-security", "patchstack", "malcare-security", "secupress", "jetpack-protect", "limit-login-attempts-reloaded", "two-factor", "wp-2fa"]);

// The site answers, but not with the list: the plugin is off, removed or changed, or something stands in its way. After an earlier
// good answer that is an alert, whatever the reason: an administrator can cause each of them.
export class SiteSilent extends Error {}

export interface WordPressAccess {
  version: string;
  facts: WatchFact[];
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
// A name from the site that can be shown and compared. What is left out or cut off to show it still counts: with an invisible
// character more it is another name.
const named = (text: string, max = 80) => (short(text, max) === text ? text : `${short(text, max)} #${createHash("sha256").update(text).digest("hex").slice(0, 8)}`);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const records = (v: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(v) || !v.every(isRecord)) throw new Error("unreadable");
  return v;
};

export function factsOf(data: Record<string, unknown>): WatchFact[] {
  if (!isRecord(data.rights)) throw new Error("unreadable");
  const sets = new Map(Object.entries(data.rights).map(([id, rights]) => [id, texts(rights)]));
  const facts: WatchFact[] = [];
  for (const a of records(data.accounts)) {
    if (!Number.isSafeInteger(a.id) || typeof a.address !== "string" || !/^[0-9a-f]{64}$/.test(a.address) || !Array.isArray(a.can)) throw new Error("unreadable");
    const [id, can, own] = [String(a.id), texts(a.can), texts(a.sets)];
    if (!own.length || !own.every((s) => sets.has(s))) throw new Error("unreadable");
    const rights = new Set(own.flatMap((s) => sets.get(s)!));
    // Who can edit accounts can give an administrator another password. WooCommerce holds its own shop manager back from that.
    const admin = can.includes("administrator") || ADMIN.some((r) => rights.has(r)) || (rights.has("edit_users") && can.join() !== "shop_manager");
    const createdAt = Date.parse(`${String(a.registered).replace(" ", "T")}Z`);
    const domain = String(a.domain);
    facts.push({ kind: "account", id, admin, roles: can.map((c) => named(c)), domain: /^[a-z0-9.-]{1,253}$/.test(domain) ? domain : "", address: a.address, keys: texts(a.keys).map((k) => named(k)), ...(admin ? {} : { rights: createHash("sha256").update(own.sort().join()).digest("hex") }), ...(a.hidden === true ? { hidden: true } : {}), ...(createdAt > 0 ? { createdAt } : {}) });
    if (!admin) continue;
    // Several sessions from one network are one fact, with the latest time.
    const latest = new Map<string, number>();
    for (const s of records(a.signIns)) {
      const network = typeof s.network === "string" && isIP(s.network) ? s.network : "unknown";
      latest.set(network, Math.max(latest.get(network) ?? 0, Number(s.at) * 1000 || 0));
    }
    for (const [network, at] of latest) facts.push({ kind: "sign-in", id: `${id}@${network}`, account: id, network, at });
  }
  if (!facts.length) throw new Error("no accounts");
  for (const p of records(data.plugins)) {
    if (typeof p.file !== "string" || !p.file) throw new Error("unreadable");
    if (p.file === "nightdog/nightdog.php") continue; // this one the user just installed for Nightdog
    const file = named(p.file, 120);
    facts.push({ kind: "plugin", id: file, name: named(String(p.name ?? "").trim()) || file, version: short(String(p.version ?? ""), 30), active: p.active === true, ...(GUARDS.has(p.file.split("/")[0]!) ? { security: true } : {}) });
  }
  return facts;
}

const PROBLEM: Record<string, string> = {
  multisite: "is a network of sites, which Nightdog cannot read yet",
  "no-accounts": "gave no accounts at all, so this says nothing",
  "too-many": "has more than 1000 accounts with extra rights. Look at the roles in WordPress",
};

export async function readWordPress(site: string, key: string, net: LiveNet = {}): Promise<WordPressAccess> {
  const origin = siteOrigin(site);
  const { hostname } = new URL(origin);
  const send = await connect(origin, net);
  try {
    // The last part differs every time: a cache on the way cannot give an old answer, or this answer to someone else.
    const url = `${origin}/?rest_route=/nightdog/v1/access&_=${randomBytes(16).toString("hex")}`;
    const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(net.signal ? [net.signal] : [])]);
    const r = await send.ask(url, { method: "GET", headers: { "user-agent": UA, accept: "application/json", "x-nightdog-key": key }, redirect: "manual", signal }, MAX).catch(() => undefined);
    net.signal?.throwIfAborted();
    if (!r) throw new Error(`${hostname} is not reachable`);
    if (r.status >= 300 && r.status < 400) {
      const to = r.headers.get("location") ?? "";
      const next = URL.canParse(to, origin) ? new URL(to, origin).hostname : hostname;
      throw new SiteSilent(next === hostname ? `${hostname} sends Nightdog on to another page` : `${hostname} sends visitors on to ${short(next, 80)}. Use that address`);
    }
    let data: unknown;
    try {
      data = JSON.parse(r.body.replace(/^\uFEFF/, ""));
    } catch {}
    const code = isRecord(data) ? data.code : undefined;
    if (code === "rest_no_route") throw new SiteSilent(`The Nightdog plugin is not on ${hostname}, or it is switched off`);
    if (code === "rest_forbidden") throw new SiteSilent(`The Nightdog plugin on ${hostname} does not accept this computer's key. It was made for another computer or address, or it was changed`);
    if (blocked(r)) throw new SiteSilent(`A firewall in front of ${hostname} stopped Nightdog`);
    if (code !== undefined || r.status === 401 || r.status === 403) throw new SiteSilent(`Another plugin or a setting on ${hostname} blocks the REST API of WordPress`);
    if (r.status !== 200) throw new SiteSilent(`${hostname} answered with an error (${r.status})`);
    if (!isRecord(data) || typeof data.version !== "string" || r.cut) throw new SiteSilent(`${hostname} gave an answer that Nightdog cannot read`);
    // No time on an answer with a problem is fine: that one never reads as good.
    if (data.problem === undefined && !(Math.abs(Number(data.time) * 1000 - (net.now ?? Date.now)()) < FRESH)) throw new SiteSilent(`${hostname} gave an old answer, or its clock is wrong`);
    if (data.problem !== undefined) throw new SiteSilent(`${hostname} ${PROBLEM[String(data.problem)] ?? "could not be read"}`);
    try {
      return { version: short(data.version, 20), facts: factsOf(data) };
    } catch {
      throw new SiteSilent(`${hostname} gave an answer that Nightdog cannot read`);
    }
  } finally {
    send.close();
  }
}
