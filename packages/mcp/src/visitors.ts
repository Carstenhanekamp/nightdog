import { findScripts, keyName, liveWeb, readDetails, readStats, VISITOR_PERIODS, type StatsGet, type Web } from "@nightdog/adapters";
import { readConfig, updateConfig } from "@nightdog/core";
import type { AnalyticsScript, VisitorDetails, VisitorsConfig, VisitorsOverview, VisitorsSite } from "@nightdog/protocol";
import { sitesOf } from "./findability.ts";

// Visitors (plans 0021 and 0081): the user's own GoatCounter or Rybbit. Address and site ID in .nightdog/config.json, the key never here.

export const providerLabel: Record<AnalyticsScript["provider"], string> = {
  goatcounter: "GoatCounter",
  rybbit: "Rybbit",
  plausible: "Plausible",
  umami: "Umami",
  google: "Google Analytics",
  vercel: "Vercel Analytics",
  posthog: "PostHog",
  fathom: "Fathom",
  matomo: "Matomo",
};

const isConfig = (c: unknown): c is VisitorsConfig => {
  const v = c as VisitorsConfig | undefined;
  return typeof v?.url === "string" && keyName(v).length <= 200 && (v.provider === "goatcounter" || ((v.provider ?? "rybbit") === "rybbit" && typeof v.site === "string"));
};
export const readVisitorsConfig = async (root: string): Promise<VisitorsConfig | undefined> => {
  const c = (await readConfig(root)).visitors;
  return isConfig(c) ? c : undefined;
};
const period = (days: unknown) => (VISITOR_PERIODS.includes(Number(days)) ? Number(days) : 7);

// files: layout files from the index. Without a key: the config and the scripts only.
export async function readVisitors(root: string, files: readonly string[], key?: string, days?: unknown, get?: StatsGet): Promise<VisitorsOverview> {
  const [config, scripts] = await Promise.all([readVisitorsConfig(root), findScripts(root, files)]);
  if (!config || !key) return { ...(config ? { config } : {}), scripts };
  try {
    return { config, scripts, stats: await readStats(config, key, period(days), get) };
  } catch (e) {
    return { config, scripts, error: (e as Error).message };
  }
}

// Countries, devices, browsers, systems and languages; only GoatCounter has them here.
export async function readVisitorDetails(root: string, key: string, days?: unknown, get?: StatsGet): Promise<VisitorDetails | null> {
  const config = await readVisitorsConfig(root);
  return config?.provider === "goatcounter" && key ? readDetails(config, key, period(days), get) : null;
}

// Is the script on the production site? The component of the recipe names its address in the page.
export async function readVisitorsSite(root: string, web: Pick<Web, "get"> = liveWeb()): Promise<VisitorsSite> {
  const [config, { production, domains }] = await Promise.all([readVisitorsConfig(root), sitesOf(root)]);
  const site = production ?? domains[0];
  if (!site || !config) return { script: false };
  try {
    const page = await web.get(site);
    if (page.status >= 400) return { site, script: false, error: `HTTP ${page.status}` };
    return { site, script: page.body.includes(new URL(config.url).host) };
  } catch (e) {
    return { site, script: false, error: (e as Error).message };
  }
}

// The key leaves the computer only for the address the user typed, over https. Saved only when the service accepts it.
export async function connectVisitors(root: string, files: readonly string[], input: { provider?: unknown; url?: unknown; site?: unknown; key?: unknown }, days?: unknown, get?: StatsGet): Promise<VisitorsOverview> {
  const url = String(input.url ?? "").trim().replace(/\/+$/, "");
  const site = String(input.site ?? "").trim();
  const key = String(input.key ?? "").trim();
  const goat = input.provider === "goatcounter";
  if (!URL.canParse(url) || new URL(url).protocol !== "https:" || new URL(url).search || new URL(url).hash) throw new Error("The address must start with https://");
  if (!goat && !/^[\w-]{1,64}$/.test(site)) throw new Error("Invalid site ID");
  if (!key) throw new Error("No API key");
  const config: VisitorsConfig = goat ? { provider: "goatcounter", url } : { url, site };
  if (keyName(config).length > 200) throw new Error("The address is too long"); // the keychain's limit
  const stats = await readStats(config, key, period(days), get); // throws when the service refuses
  await updateConfig(root, "visitors", () => config);
  return { config, scripts: await findScripts(root, files), stats };
}

export const disconnectVisitors = (root: string) => updateConfig(root, "visitors", () => undefined);

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const top = (list: { value: string; count: number }[], none = "direct") => list.slice(0, 5).map((r) => `${r.value || `(${none})`} ${n(r.count)}`).join(" · ") || "none";
const scriptLine = (scripts: AnalyticsScript[]) => (scripts.length ? `Tracking script in code: ${scripts.map((s) => `${providerLabel[s.provider]} (${s.file})`).join(", ")}.` : "No analytics script found in the code.");

// keyMissing: connected, but the key could not be read here.
export function formatVisitors(o: VisitorsOverview, keyMissing = false, details?: VisitorDetails | null): string {
  if (!o.config) return `Visitor stats not connected. ${scriptLine(o.scripts)} Connect GoatCounter or Rybbit on Nightdog's Visitors screen.`;
  const goat = o.config.provider === "goatcounter";
  const head = `${goat ? "GoatCounter" : "Rybbit"} ${new URL(o.config.url).host}${goat ? "" : `, site ${o.config.site}`}`;
  if (o.error) return `${head}: ${o.error}.`;
  if (!o.stats) return `${head}. ${keyMissing ? "The API key is not readable here (it stays in the OS keychain); open Visitors in Nightdog." : "No numbers."} ${scriptLine(o.scripts)}`;
  const s = o.stats;
  const duration = s.duration ?? 0;
  return [
    `${head}, last ${s.days} days`,
    goat
      ? `${n(s.visitors)} visits (a person counts once per page)${s.change === undefined ? "" : `, ${s.change > 0 ? "+" : ""}${s.change}% against the ${s.days} days before`}`
      : `${n(s.visitors)} visitors · ${n(s.pageviews ?? 0)} pageviews · ${n(s.sessions ?? 0)} sessions · bounce ${Math.round(s.bounceRate ?? 0)}% · avg visit ${Math.floor(duration / 60)}m ${Math.round(duration % 60)}s`,
    `Top pages: ${top(s.pages)}`,
    `Top sources: ${top(s.sources)}`,
    ...Object.entries(details ?? {}).flatMap(([name, list]) => (list.length ? [`${name[0].toUpperCase()}${name.slice(1)}: ${top(list, "unknown")}`] : [])),
  ].join("\n");
}
