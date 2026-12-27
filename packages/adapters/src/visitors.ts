import type { AnalyticsScript, VisitorCount, VisitorDetails, VisitorsConfig, VisitorStats } from "@nightdog/protocol";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

// Visitors (plans 0021 and 0081): numbers from the user's own GoatCounter or Rybbit, read with their own API key.

export const VISITOR_PERIODS = [7, 30, 90];
export const keyName = (c: VisitorsConfig) => `${c.provider ?? "rybbit"}:${c.url}`; // the keychain account; the app uses the same name

// GET with the key; answers the parsed JSON or throws a message for the screen.
export type StatsGet = (url: string, key: string) => Promise<unknown>;
const liveGet = (service: string, turn?: () => Promise<unknown>): StatsGet => async (url, key) => {
  // No redirects: the key must only go to the address the user typed.
  const ask = async () => {
    await turn?.();
    return fetch(url, { headers: { authorization: `Bearer ${key}` }, redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch((e: Error) => {
      throw new Error(e.name === "TimeoutError" || e.name === "AbortError" ? `${service} did not answer in time` : `${service} could not be reached`);
    });
  };
  let res = await ask();
  if (res.status === 429) {
    // GoatCounter allows 4 requests per second and says after how many seconds to come back: once, and not for long.
    const wait = Number(res.headers.get("x-rate-limit-reset")) || 1;
    if (wait <= 5) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      res = await ask();
    }
  }
  if (res.status >= 300 && res.status < 400) throw new Error(`${service} redirected; the key only goes to the configured address`);
  if (res.status === 401) throw new Error(`${service} refused the API key`);
  if (res.status === 403) throw new Error(`${service} refused the API key: it may not read these statistics`);
  if (res.status === 404) throw new Error(`Site not found in ${service}`);
  if (res.status === 429) throw new Error(`${service} got too many requests; try again later`);
  if (!res.ok) throw new Error(`${service} answered with HTTP ${res.status}`);
  return res.json();
};
export const liveRybbit = liveGet("Rybbit");
// GoatCounter allows 4 requests per second: the fifth waits until a second after the first.
const starts: number[] = [];
export const liveGoatCounter = liveGet("GoatCounter", () => {
  const at = Math.max(Date.now(), starts.length < 4 ? 0 : starts.shift()! + 1050);
  starts.push(at);
  return new Promise((r) => setTimeout(r, at - Date.now()));
});

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
// Paths and referrers come from anyone who visits the site (referrer spam): no control or bidi characters, at most 80.
export const cleanValue = (v: unknown) => String(v ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, 80);
const counts = (body: unknown): VisitorCount[] =>
  ((body as { data?: { data?: { value?: unknown; count?: unknown }[] } })?.data?.data ?? []).map((r) => ({ value: cleanValue(r.value), count: num(r.count) }));

const lastDays = (days: number, today: Date) => Array.from({ length: days }, (_, i) => ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i))));

async function readRybbit(config: VisitorsConfig, key: string, days: number, get: StatsGet = liveRybbit, today = new Date()): Promise<VisitorStats> {
  const dayList = lastDays(days, today);
  const range = new URLSearchParams({ start_date: dayList[0], end_date: dayList[days - 1], time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const api = (path: string, extra: Record<string, string> = {}) => get(`${config.url}/api/sites/${encodeURIComponent(config.site ?? "")}/${path}?${new URLSearchParams({ ...Object.fromEntries(range), ...extra })}`, key);
  const [overview, series, pages, sources] = await Promise.all([
    api("overview"),
    api("overview/time-series", { bucket: "day" }),
    api("metric", { parameter: "pathname", limit: "10" }),
    api("metric", { parameter: "referrer", limit: "10" }),
  ]);
  const o = ((overview as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, unknown>;
  const byDay = new Map(((series as { data?: Record<string, unknown>[] })?.data ?? []).map((r) => [String(r.time ?? "").slice(0, 10), r]));
  return {
    days,
    visitors: num(o.users),
    pageviews: num(o.pageviews),
    sessions: num(o.sessions),
    bounceRate: num(o.bounce_rate),
    duration: num(o.session_duration),
    perDay: dayList.map((day) => ({ day, visitors: num(byDay.get(day)?.users), pageviews: num(byDay.get(day)?.pageviews) })), // days without data are 0
    pages: counts(pages),
    sources: counts(sources),
  };
}

const goatApi = (config: VisitorsConfig, key: string, days: number, get: StatsGet, today: Date) => {
  const [y, m, d] = [today.getFullYear(), today.getMonth(), today.getDate()];
  const range = { start: new Date(y, m, d - (days - 1)).toISOString(), end: new Date(y, m, d, 23, 59, 59).toISOString() };
  return (path: string, extra: Record<string, string> = {}) => get(`${config.url}/api/v0/stats/${path}?${new URLSearchParams({ ...range, ...extra })}`, key);
};

// GoatCounter's API (https://www.goatcounter.com/help/api). It counts visits: a person counts once on each page they open.
async function readGoatCounter(config: VisitorsConfig, key: string, days: number, get: StatsGet = liveGoatCounter, today = new Date()): Promise<VisitorStats> {
  const [y, m, d] = [today.getFullYear(), today.getMonth(), today.getDate()];
  const api = goatApi(config, key, days, get, today);
  // The same days before, up to this hour: today is not over either.
  const before = { start: new Date(y, m, d - (2 * days - 1)).toISOString(), end: new Date(y, m, d - days, today.getHours()).toISOString() };
  type Total = { total?: unknown; total_events?: unknown; stats?: { day?: unknown; daily?: unknown }[] } | null;
  const [total, hits, refs, old] = (await Promise.all([api("total"), api("hits", { limit: "20" }), api("toprefs", { limit: "10" }), api("total", before)])) as [
    Total,
    { hits?: { path?: unknown; count?: unknown; event?: unknown; title?: unknown }[] } | null,
    { stats?: { name?: unknown; count?: unknown }[] } | null,
    Total,
  ];
  const visits = (t: Total) => num(t?.total) - num(t?.total_events);
  const byDay = new Map((total?.stats ?? []).map((r) => [String(r.day), num(r.daily)]));
  return {
    days,
    visitors: visits(total),
    ...(visits(old) > 0 && { change: Math.round((visits(total) / visits(old) - 1) * 100) }),
    // shortcut: a day includes clicks on tracked links, the API has no count without them per day.
    perDay: lastDays(days, today).map((day) => ({ day, visitors: byDay.get(day) ?? 0 })),
    pages: (hits?.hits ?? []).filter((h) => !h.event).slice(0, 10).map((h) => ({ value: cleanValue(h.path), count: num(h.count), ...(h.title ? { title: cleanValue(h.title) } : {}) })),
    sources: (refs?.stats ?? []).map((r) => ({ value: cleanValue(r.name), count: num(r.count) })),
  };
}

// Five more requests, so the screen asks for them after the key figures. Names it does not know are "".
const DEVICES: Record<string, string> = { phone: "Phones", tablet: "Tablets", desktop: "Computers", desktophd: "Computers" };
export async function readDetails(config: VisitorsConfig, key: string, days: number, get: StatsGet = liveGoatCounter, today = new Date()): Promise<VisitorDetails> {
  const api = goatApi(config, key, days, get, today);
  const list = async (page: string, nameOf: (r: { id?: unknown; name?: unknown }) => unknown = (r) => r.name): Promise<VisitorCount[]> => {
    const sums = new Map<string, number>();
    for (const r of ((await api(page, { limit: "100" })) as { stats?: { id?: unknown; name?: unknown; count?: unknown }[] } | null)?.stats ?? []) {
      const value = cleanValue(nameOf(r));
      if (num(r.count) > 0) sums.set(value, (sums.get(value) ?? 0) + num(r.count));
    }
    const rows = [...sums].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
    return rows.some((r) => r.value) ? rows : []; // only unknown: GoatCounter does not collect this
  };
  const [countries, devices, browsers, systems, languages] = await Promise.all([list("locations"), list("sizes", (r) => DEVICES[String(r.id)] ?? ""), list("browsers"), list("systems"), list("languages")]);
  return { countries, devices, browsers, systems, languages };
}

export const readStats = (config: VisitorsConfig, key: string, days: number, get?: StatsGet, today?: Date): Promise<VisitorStats> =>
  (config.provider === "goatcounter" ? readGoatCounter : readRybbit)(config, key, days, get, today);

// Analytics scripts in the code. GoatCounter's snippet is
// <script data-goatcounter="https://…/count" src="//gc.zgo.at/count.js">, Rybbit's is <script src="https://…/api/script.js" data-site-id="…">.
const PROVIDERS: [AnalyticsScript["provider"], RegExp][] = [
  ["goatcounter", /goatcounter|gc\.zgo\.at/i],
  ["rybbit", /rybbit|\/api\/script\.js[^>]*data-site-id|data-site-id[^>]*\/api\/script\.js/i],
  ["plausible", /plausible/i],
  ["umami", /umami|data-website-id/i],
  ["google", /googletagmanager\.com|gtag\(|@next\/third-parties\/google|GoogleAnalytics/],
  ["vercel", /@vercel\/analytics/],
  ["posthog", /posthog/i],
  ["fathom", /usefathom|fathom-client/i],
  ["matomo", /matomo/i],
];
const ENTRY_FILES = ["pages/_app", "pages/_document", "src/pages/_app", "src/pages/_document"].flatMap((f) => [".tsx", ".jsx", ".ts", ".js"].map((x) => f + x));

// files: candidates from the index (layouts); package.json and the pages router's _app and _document are always read.
export async function findScripts(root: string, files: readonly string[]): Promise<AnalyticsScript[]> {
  const found: AnalyticsScript[] = [];
  for (const file of ["package.json", ...new Set([...files, ...ENTRY_FILES])]) {
    let text = await readFile(join(root, ...file.split("/")), "utf8").catch(() => "");
    if (file === "package.json" && text) {
      let pkg: { dependencies?: object; devDependencies?: object } = {};
      try {
        pkg = JSON.parse(text);
      } catch {}
      text = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).join("\n"); // names only, not scripts or the description
    }
    for (const [provider, re] of PROVIDERS) {
      if (!re.test(text) || found.some((f) => f.provider === provider)) continue;
      const address = provider === "rybbit" ? /["'](https:\/\/[^"'\s]+?)\/api\/script\.js["']/ : provider === "goatcounter" ? /data-goatcounter=\{?["'](https:\/\/[^"'\s]+?)\/count["']/ : undefined;
      const src = address?.exec(text)?.[1];
      const site = provider === "rybbit" ? /data-site-id=\{?["']([^"']+)["']/.exec(text)?.[1] : undefined;
      found.push({ provider, file, ...(src ? { url: src } : {}), ...(site ? { site } : {}) });
    }
  }
  return found;
}

// For `nightdog mcp`, which runs without the app: the OS's own tool reads the entry the app wrote (decision 0022).
export type Exec = (file: string, args: string[]) => Promise<string>;
const liveExec: Exec = (file, args) => promisify(execFile)(file, args, { timeout: 30_000 }).then((r) => r.stdout);
export async function readKeychain(name: string, exec: Exec = liveExec, platform = process.platform): Promise<string | undefined> {
  const read = async (account: string) => {
    const cmd: [string, string[]] | undefined =
      platform === "darwin" ? ["security", ["find-generic-password", "-s", "nightdog", "-a", account, "-w"]] : platform === "linux" ? ["secret-tool", ["lookup", "service", "nightdog", "username", account]] : undefined;
    return cmd && ((await exec(...cmd).catch(() => "")).trim() || undefined);
  };
  // shortcut: Windows has no built-in reader for Credential Manager; the MCP tool answers without numbers there.
  if (platform !== "darwin") return read(name);
  // On macOS the app keeps all secrets in one "vault" item (apps/desktop/src-tauri/src/secret.rs); older ones stand alone.
  const vault = (await read("vault")) ?? "{}";
  let inVault: unknown;
  // `security -w` prints hex when the value holds non-ASCII; JSON itself never looks like hex.
  try { inVault = JSON.parse(/^[0-9a-f]+$/i.test(vault) ? Buffer.from(vault, "hex").toString() : vault)[name]; } catch { /* unreadable vault: try the old item */ }
  return typeof inVault === "string" ? inVault : read(name);
}
