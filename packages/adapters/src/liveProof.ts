import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { Agent, request } from "node:https";
import { BlockList, isIP, isIPv6 } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { readCapped, type Lookup } from "./crawl.ts";

// The gate of the live check (plan 0090, decision 0135). `proveSite` is the only way to a client that can ask a site
// anything, and it hands one out only after the site served this computer's proof line. Keep `locked` unexported.

export const PROOF_PATH = "/.well-known/nightdog.txt";
export const SUPABASE_PROOF = "/storage/v1/object/public/nightdog/nightdog.txt"; // a public bucket "nightdog": only the owner of a project can make one
export const newProofCode = () => randomBytes(32).toString("hex");
const sha256 = (text: string) => createHash("sha256").update(text).digest();
// The site is in the hash: the file is in Git, so a fork that someone else puts online shows it too, and must prove nothing.
export const proofLine = (code: string, site: string) => `nightdog-site-proof=${sha256(`${code}:${new URL(site).host}`).toString("hex")}`;

export const UA = "Mozilla/5.0 (compatible; Nightdog)";
const GOOGLE = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const TIMEOUT = 10_000;
const DEADLINE = 3 * 60_000;
export const MAX_REQUESTS = 200;
const AT_ONCE = 4;

export interface Answer {
  status: number;
  headers: Headers;
  body: string;
  cut: boolean; // longer than what was read
}
type Init = { method: "GET" | "HEAD" | "POST"; headers: Record<string, string>; body?: string; redirect: "manual"; signal: AbortSignal };
export type LiveFetch = (url: string, init: Init) => Promise<Response>;
export type Send = { ask: (url: string, init: Init, max: number) => Promise<Answer>; close: () => void };

export interface LiveNet {
  fetch?: LiveFetch;
  resolve?: Lookup;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

// Stricter than isPrivate in crawl.ts: everything that is not an ordinary public address.
const V4 = ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"];
const blocked4 = new BlockList();
for (const [net, bits] of V4.map((n) => n.split("/"))) blocked4.addSubnet(net, Number(bits), "ipv4");
const [public6, blocked6, mapped] = [new BlockList(), new BlockList(), new BlockList()];
public6.addSubnet("2000::", 3, "ipv6");
mapped.addSubnet("::ffff:0:0", 96, "ipv6");
// Teredo, benchmarks, documentation and 6to4: the last can hide an internal IPv4 address.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) blocked6.addSubnet(net, bits, "ipv6");
export function isInternal(ip: string): boolean {
  if (!isIPv6(ip)) return isIP(ip) === 0 || blocked4.check(ip, "ipv4");
  const plain = ip.split("%")[0];
  // An IPv4 address written as IPv6, in dots or in hex: BlockList looks through it.
  if (mapped.check(plain, "ipv6")) return blocked4.check(plain, "ipv6");
  return !public6.check(plain, "ipv6") || blocked6.check(plain, "ipv6");
}

// "https://voorbeeld.nl", or an error that says what is wrong with it.
export function siteOrigin(site: string): string {
  if (!URL.canParse(site)) throw new Error(`${site} is not a web address`);
  const u = new URL(site);
  if (u.protocol !== "https:") throw new Error(`${u.hostname || site} can only be checked over https`);
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) throw new Error("Give only the address of the site, such as https://example.com");
  if (u.port) throw new Error("Only a site on the ordinary https port can be checked");
  // No IP address, localhost, or name that exists only in a local network.
  if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])$/.test(u.hostname) || /\.(?:local|localhost|internal|intranet|lan|home|corp|arpa)$/.test(u.hostname)) throw new Error(`${u.hostname} is not a public domain`);
  return u.origin;
}

// Paths come from the project's code and from the site itself, so neither may lead anywhere else.
export function safePath(path: unknown): path is string {
  if (typeof path !== "string" || path.length > 2000 || !/^\/(?!\/)/.test(path)) return false;
  let plain: string;
  try {
    plain = decodeURIComponent(path.split("?")[0]);
  } catch {
    return false;
  }
  return ![path, plain].some((p) => /[\p{Cc}\p{Cf}\\\s]/u.test(p) || p.split("?")[0].split("/").some((s) => s === ".." || s === ".")) && !plain.startsWith("//");
}

// node:https with the addresses that were looked up and approved: a name that points elsewhere a second later changes nothing.
export function pinnedSend(ips: string[], extra: { port?: number; ca?: string } = {}): Send {
  const list = ips.map((address) => ({ address, family: isIP(address) }));
  const agent = new Agent({
    keepAlive: true,
    maxSockets: AT_ONCE,
    ...extra,
    lookup: (_host, options, done) => (options.all ? done(null, list) : done(null, list[0].address, list[0].family)),
  });
  const ask = (url: string, init: Init, max: number) =>
    new Promise<Answer>((resolve, reject) => {
      const req = request(url, { method: init.method, headers: { ...init.headers, "accept-encoding": "identity", ...(init.body ? { "content-length": Buffer.byteLength(init.body) } : {}) }, agent, signal: init.signal, ...extra }, (res) => {
        const headers = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          try {
            headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
          } catch {} // a header that is not valid says nothing
        }
        // Some servers pack the answer although they were asked not to.
        const unpack = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[headers.get("content-encoding")?.toLowerCase() ?? ""];
        const body: Readable = unpack && init.method !== "HEAD" ? res.pipe(unpack()) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        const done = (cut: boolean) => resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8").slice(0, max), cut });
        res.on("error", reject);
        body.on("error", reject);
        body.on("end", () => done(false));
        body.on("data", (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          if (size < max) return;
          done(true);
          res.destroy(); // the rest is never read
        });
      });
      req.on("error", reject);
      req.end(init.body);
    });
  return { ask, close: () => agent.destroy() };
}

const fetchSend = (fetch: LiveFetch): Send => ({
  async ask(url, init, max) {
    const r = await fetch(url, init);
    const body = await readCapped(r, max);
    return { status: r.status, headers: r.headers, body, cut: body.length >= max };
  },
  close() {},
});

const dnsLookup: Lookup = (host) => lookup(host, { all: true }).then((l) => l.map((a) => a.address));
// For wordpress.ts too: it only ever asks one fixed address, with the key of that site.
export async function connect(origin: string, net: LiveNet): Promise<Send> {
  const host = new URL(origin).hostname;
  const ips = await (net.resolve ?? dnsLookup)(host).catch(() => [] as string[]);
  if (!ips.length) throw new Error(`${host} cannot be found`);
  if (ips.some(isInternal)) throw new Error(`${host} points to an internal address, so it is not checked`);
  return net.fetch ? fetchSend(net.fetch) : pinnedSend(ips);
}

// The whole check stops: no requests or time left, or the site asks for rest.
export class Stopped extends Error {
  full: boolean; // the requests are used up
  constructor(message: string, full = false) {
    super(message);
    this.full = full;
  }
}

export class NoProof extends Error {}

export interface Locked {
  // undefined: no usable answer (no connection, too slow, or the site asked to slow down)
  // asGoogle: with the name of Google's crawler, to see whether the site shows it something else.
  get(path: string, o?: { max?: number; origin?: string; asGoogle?: boolean }): Promise<Answer | undefined>;
  head(path: string): Promise<Answer | undefined>;
}
export interface ProvenSite extends Locked {
  origin: string;
  signIn(path: string, body: Record<string, string>): Promise<Answer | undefined>;
  still(): Promise<boolean>; // the site shows the proof to this computer as before, so it does not block it
  supabase(ref: string, key: string): Promise<Locked>; // throws NoProof: a project needs its own proof, since a public key can be copied from any site
  reserve(n: number): void; // keep n requests back; 0 frees them
  close(): void;
}

// Shared by every client of one check, so the limits hold for all of them together. For outside.ts too.
export function pace(net: LiveNet) {
  const now = net.now ?? Date.now;
  const wait = net.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const end = now() + DEADLINE;
  const queue: (() => void)[] = [];
  let [sent, kept, active, size, refused, bad] = [0, 0, 0, AT_ONCE, 0, 0];
  let hold: Promise<void> | undefined;
  let stopped: Stopped | undefined;
  const rest = (ms: number) => {
    size = 1;
    hold = wait(ms);
  };
  // spare: may use the requests that are kept back.
  // quiet: sign-in tries; a refusal there is the answer looked for, not a reason to stop.
  async function run(ask: Send["ask"], url: string, init: Omit<Init, "signal" | "redirect">, max: number, quiet = false, spare = false): Promise<Answer | undefined> {
    while (active >= size) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      await hold;
      net.signal?.throwIfAborted();
      if (stopped) throw stopped;
      const left = end - now();
      if (left <= 0) throw (stopped = new Stopped("The check stopped after three minutes."));
      if (sent >= MAX_REQUESTS - (spare ? 0 : kept)) throw new Stopped(`The check stopped after ${MAX_REQUESTS} requests.`, true);
      sent++;
      const signal = AbortSignal.any([AbortSignal.timeout(Math.min(TIMEOUT, left)), ...(net.signal ? [net.signal] : [])]);
      const r = await ask(url, { ...init, headers: { "user-agent": UA, ...init.headers }, redirect: "manual", signal }, max).catch(() => undefined);
      net.signal?.throwIfAborted();
      if (quiet) return r;
      if (r?.status === 429) {
        if (++refused >= 3) throw (stopped = new Stopped("The site asked to slow down, so the check stopped early."));
        const after = Number(r.headers.get("retry-after"));
        rest(after > 0 ? Math.min(after, 15) * 1000 : 3000);
        return undefined;
      }
      if (r && r.status < 500) return (bad = 0), r;
      if (++bad >= 8) throw (stopped = new Stopped("The site kept giving errors, so the check stopped early."));
      if (bad >= 3) rest(1000);
      return r;
    } finally {
      active--;
      queue.shift()?.();
    }
  }
  return { run, reserve: (n: number) => void (kept = n) };
}
type Pace = ReturnType<typeof pace>;

// The one judgement on a proof, for the site and for its Supabase project.
function shows(r: Answer | undefined, code: string, site: string): boolean {
  if (r?.status !== 200 || /^\s*</.test(r.body)) return false;
  const type = r.headers.get("content-type") ?? "";
  if (type && !/^text\/(?!html)/i.test(type)) return false;
  const wanted = sha256(proofLine(code, site));
  // Hashed first, so that both sides are equally long and the comparison takes as long for any line.
  return r.body.split(/\r?\n/).map((l) => timingSafeEqual(sha256(l.trim()), wanted)).includes(true);
}
const PLAIN = { method: "GET" as const, headers: { accept: "text/plain" } };

// The public key of this project: one of the new kind, or an old one that names the project itself.
export function publicKeyOf(ref: string, key: string): boolean {
  if (/^sb_publishable_[\w-]{20,}$/.test(key)) return true;
  if (!/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const c = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    return c?.role === "anon" && c.ref === ref;
  } catch {
    return false;
  }
}

function locked(origin: string, send: Send, { run }: Pace, extra: Record<string, string> = {}): Locked {
  const at = (path: string) => {
    if (!safePath(path)) throw new Error("This path is not on the site");
    const u = new URL(path, origin);
    if (u.origin !== origin) throw new Error("This path is not on the site");
    return u.href;
  };
  return {
    get: async (path, o = {}) => run(send.ask, at(path), { method: "GET", headers: { accept: "*/*", ...(o.origin ? { origin: o.origin } : {}), ...(o.asGoogle ? { "user-agent": GOOGLE } : {}), ...extra } }, o.max ?? 2_000_000),
    head: async (path) => run(send.ask, at(path), { method: "HEAD", headers: { accept: "*/*", ...extra } }, 1),
  };
}

// logins: the only paths that may ever get a POST; empty unless the user asked for the sign-in tries.
export async function proveSite(site: string, code: string, net: LiveNet = {}, logins: string[] = []): Promise<ProvenSite> {
  const origin = siteOrigin(site);
  const { hostname } = new URL(origin);
  if (!/^[0-9a-f]{64}$/.test(code)) throw new Error("This computer has no proof code for the site yet");
  net.signal?.throwIfAborted();
  const send = await connect(origin, net);
  const opened = [send];
  const close = () => opened.forEach((s) => s.close());
  try {
    const p = pace(net);
    const r = await p.run(send.ask, origin + PROOF_PATH, PLAIN, 64_000, true);
    if (!r) throw new Error(`${hostname} is not reachable`);
    if (r.status >= 300 && r.status < 400) {
      const to = r.headers.get("location") ?? "";
      const next = URL.canParse(to, origin) ? new URL(to, origin) : undefined;
      if (next && next.origin !== origin && /^https?:$/.test(next.protocol)) throw new Error(`${hostname} sends visitors on to ${next.hostname}. Add ${next.hostname} to Domains and check that address`);
      throw new Error(`${hostname} sends ${PROOF_PATH} on to another page, so it cannot be read. Nothing else was tried`);
    }
    if (!shows(r, code, origin)) throw new Error(`${hostname} does not show this computer's proof for this address yet. Put the proof file online with a deploy, and check again. Nothing else was tried`);

    const client = locked(origin, send, p);
    const allowed = new Set(logins.filter((l) => safePath(l) && !/[?#]/.test(l)));
    return {
      ...client,
      origin,
      async signIn(path, body) {
        if (!allowed.has(path) || new URL(path, origin).origin !== origin) throw new Error("This path is not a sign-in address of the project");
        return p.run(send.ask, new URL(path, origin).href, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(body) }, 32_000, true);
      },
      async still() {
        const once = async () => shows(await p.run(send.ask, origin + PROOF_PATH, PLAIN, 64_000, true, true), code, origin);
        return (await once()) || (await once()); // one lost answer is no block
      },
      async supabase(ref, key) {
        if (!/^[a-z0-9]{20}$/.test(ref) || !publicKeyOf(ref, key)) throw new Error("This is not a Supabase project with its public key");
        const base = `https://${ref}.supabase.co`;
        const other = await connect(base, net);
        opened.push(other);
        const r = await p.run(other.ask, base + SUPABASE_PROOF, PLAIN, 64_000, true);
        if (!shows(r, code, origin)) throw new NoProof("This Supabase project does not show the proof");
        // The new keys are no JWT and go in `apikey` alone; the old anon key goes in both.
        return locked(base, other, p, { apikey: key, ...(key.startsWith("eyJ") ? { authorization: `Bearer ${key}` } : {}) });
      },
      reserve: p.reserve,
      close,
    };
  } catch (e) {
    close();
    throw e;
  }
}
