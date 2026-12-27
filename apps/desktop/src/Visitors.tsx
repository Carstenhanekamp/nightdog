import type { AnalyticsScript, Project, VisitorCount, VisitorsConfig, VisitorsOverview, VisitorStats } from "@rigora/protocol";
import { Badge, Button, ErrorLine, Panel, PanelSkeleton, PanelState, Segmented, TopBar } from "@rigora/ui";
import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { openUrl } from "./editor.ts";
import { InstallDialog } from "./Recipes.tsx";
import { call } from "./sidecar.ts";
import { isOffline, staleText } from "./states.ts";

type Load = { state: "loading" } | { state: "ready"; data: VisitorsOverview; keyMissing: boolean } | { state: "error"; message: string };
type Service = "goatcounter" | "rybbit";
type Period = "7" | "30" | "90";

const card = "rounded-(--radius-md) border border-line bg-bg";
const mono = "font-(family-name:--font-mono)";
const field = `h-(--size-button) min-w-0 flex-1 rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4`;
const PERIODS: { id: Period; label: string }[] = [
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
];
const providerLabel: Record<AnalyticsScript["provider"], string> = { goatcounter: "GoatCounter", rybbit: "Rybbit", plausible: "Plausible", umami: "Umami", google: "Google Analytics", vercel: "Vercel Analytics", posthog: "PostHog", fathom: "Fathom", matomo: "Matomo" };
const serviceOf = (c?: VisitorsConfig): Service => c?.provider ?? "rybbit"; // no provider: from before GoatCounter
const keyName = (c: VisitorsConfig) => `${serviceOf(c)}:${c.url}`; // the same name as keyName in @rigora/adapters
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)); // invoke rejects with a string
const n = (v: number) => Math.round(v).toLocaleString("en-GB");
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

// Verouderd: the last numbers per site and period in this session, shown with their time when the service fails.
const lastStats = new Map<string, { stats: VisitorStats; at: number }>();
const statsKey = (c: NonNullable<VisitorsOverview["config"]>, days: number) => `${keyName(c)}|${c.site}|${days}`;
const remember = (o: VisitorsOverview) => (o.stats && o.config && lastStats.set(statsKey(o.config, o.stats.days), { stats: o.stats, at: Date.now() }), o);

const readable = (s: AnalyticsScript): s is AnalyticsScript & { provider: Service } => s.provider === "goatcounter" || s.provider === "rybbit";

function emptyText(scripts: AnalyticsScript[]): string {
  const known = scripts.find(readable);
  if (known) return `${providerLabel[known.provider]} is in ${known.file}. Connect it with an API key to see the numbers here.`;
  const free = "GoatCounter is free for personal sites and small businesses, and needs no server.";
  if (scripts[0]) return `Your project uses ${providerLabel[scripts[0].provider]} (${scripts[0].file}). Rigora reads GoatCounter and Rybbit. ${free}`;
  return `No analytics script found in the code. ${free}`;
}

// Visitors (GoatCounter: visits) per day as bars; the numbers are in a hidden table for screen readers.
function DayChart({ stats, visits }: { stats: VisitorStats; visits: boolean }) {
  const W = 640;
  const H = 150;
  const max = Math.max(4, ...stats.perDay.map((d) => d.visitors));
  const step = W / stats.perDay.length;
  const fmt = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const mid = stats.perDay[Math.floor(stats.perDay.length / 2)];
  return (
    <div className="mt-3">
      <svg aria-hidden="true" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-36 w-full">
        {stats.perDay.map((d, i) => (
          <rect key={d.day} x={i * step + step * 0.15} width={step * 0.7} y={H - (d.visitors / max) * H} height={(d.visitors / max) * H} rx={2} fill="var(--color-fg)">
            <title>{`${fmt(d.day)}: ${n(d.visitors)} ${visits ? "visit" : "visitor"}${d.visitors === 1 ? "" : "s"}${d.pageviews === undefined ? "" : `, ${n(d.pageviews)} ${d.pageviews === 1 ? "pageview" : "pageviews"}`}`}</title>
          </rect>
        ))}
      </svg>
      <table className="sr-only">
        <caption>{visits ? "Visits" : "Visitors"} per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">{visits ? "Visits" : "Visitors"}</th>
            {!visits && <th scope="col">Pageviews</th>}
          </tr>
        </thead>
        <tbody>
          {stats.perDay.map((d) => (
            <tr key={d.day}>
              <th scope="row">{fmt(d.day)}</th>
              <td>{d.visitors}</td>
              {!visits && <td>{d.pageviews}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex justify-between pt-1.5 text-(length:--text-xs) text-fg-3">
        <span>{fmt(stats.perDay[0].day)}</span>
        <span>{fmt(mid.day)}</span>
        <span>{fmt(stats.perDay[stats.perDay.length - 1].day)}</span>
      </div>
    </div>
  );
}

function CountTable({ title, head, rows, isPath, days }: { title: string; head: string; rows: VisitorCount[]; isPath?: boolean; days: number }) {
  return (
    <section className={`${card} overflow-hidden`}>
      <h2 className="m-0 px-3.5 pt-3.5 pb-1 text-(length:--text-ui) font-semibold">{title}</h2>
      {rows.length ? (
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-(length:--text-sm) text-fg-2">
              <th scope="col" className="px-3.5 py-2 text-left font-medium">
                {head}
              </th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">
                {days} days
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.value} className="border-t border-line">
                <th scope="row" className={`max-w-0 truncate px-3.5 py-2 text-left font-medium ${r.value ? `${mono} text-(length:--text-sm)` : ""}`} title={r.value}>
                  {r.value || (isPath ? "/" : "Direct")}
                </th>
                <td className="px-3.5 py-2 text-right tabular-nums">{n(r.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="m-0 px-3.5 pb-3.5 text-(length:--text-sm) text-fg-2">No visits in this period yet.</p>
      )}
    </section>
  );
}

// Board Bezoekers (5.3), view Kerncijfers: numbers from the user's own GoatCounter or Rybbit, the key from the OS keychain.
export function VisitorsPage({ project }: { project: Project }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [period, setPeriod] = useState<Period>("7");
  const [form, setForm] = useState({ url: "", site: "", key: "" });
  const [chosen, setService] = useState<Service>(); // the service in the form, once picked
  const [installing, setInstalling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [retrying, setRetrying] = useState(false);

  const request = useRef(0); // a period switch while a slower answer is on its way: only the newest counts
  const refresh = async (days = period) => {
    const mine = ++request.current;
    const show = (next: Load) => mine === request.current && setLoad(next);
    try {
      const base = await call<VisitorsOverview | null>("visitors.get");
      if (!base) return show({ state: "error", message: "No project open." });
      const known = base.config ?? base.scripts.find(readable);
      setForm((f) => ({ url: f.url || known?.url || "", site: f.site || known?.site || "", key: "" }));
      // A keychain that cannot be read counts as a missing key: the form and Ontkoppelen stay reachable.
      const key = base.config ? await invoke<string | null>("secret_get", { name: keyName(base.config) }).catch((e) => (mine === request.current && setProblem(message(e)), null)) : null;
      show({ state: "ready", data: key ? remember(await call<VisitorsOverview>("visitors.get", { key, days: Number(days) })) : base, keyMissing: !!base.config && !key });
    } catch (e) {
      show({ state: "error", message: message(e) });
    }
  };
  useEffect(() => void refresh(), []);

  const connect = async (ev: FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      // The sidecar checks the key with the service first; only an accepted key goes in the keychain.
      const data = await call<VisitorsOverview>("visitors.connect", { provider: service, url: form.url, site: form.site, key: form.key, days: Number(period) });
      await invoke("secret_set", { name: keyName(data.config!), value: form.key.trim() });
      const old = load.state === "ready" ? load.data.config : undefined;
      if (old && keyName(old) !== keyName(data.config!)) await invoke("secret_delete", { name: keyName(old) }).catch(() => {}); // the new key is saved; a leftover is harmless
      setForm((f) => ({ ...f, key: "" }));
      setEditing(false);
      setLoad({ state: "ready", data: remember(data), keyMissing: false });
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async (config: VisitorsConfig) => {
    setBusy(true);
    setProblem(undefined);
    try {
      setLoad({ state: "ready", data: await call<VisitorsOverview>("visitors.disconnect"), keyMissing: false });
      await invoke("secret_delete", { name: keyName(config) }).catch((e) => setProblem(`Disconnected, but the key could not be removed from the keychain: ${message(e)}`));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };

  const d = load.state === "ready" ? load.data : undefined;
  const connected = d?.config && serviceOf(d.config);
  const service = chosen ?? connected ?? d?.scripts.find(readable)?.provider ?? "goatcounter";
  const visits = connected === "goatcounter";
  const placed = d?.scripts.some((s) => s.provider === connected);
  // The service failed: the last numbers of this period stay, with their time in the top bar (Verouderd).
  const kept = d?.error && d.config && !d.stats ? lastStats.get(statsKey(d.config, Number(period))) : undefined;
  const s = d?.stats ?? kept?.stats;
  const retry = () => (setRetrying(true), void refresh().finally(() => setRetrying(false)));
  const formShown = !d?.config || (load.state === "ready" && load.keyMissing) || editing;

  const connectForm = (
    <form onSubmit={connect} className={`${card} flex flex-col gap-2.5 px-4 py-3.5`}>
      <h2 className="m-0 text-(length:--text-ui) font-semibold">Connect {providerLabel[service]}</h2>
      {(
        [
          ["url", "Address", service === "rybbit" ? "https://app.rybbit.io" : "https://mycode.goatcounter.com", "url"],
          ...(service === "rybbit" ? ([["site", "Site ID", "1", "text"]] as const) : []),
          ["key", "API key", "", "password"],
        ] as const
      ).map(([id, label, placeholder, type]) => (
        <div key={id} className="flex flex-wrap items-center gap-2">
          <label htmlFor={`visitors-${id}`} className="w-24 font-medium">
            {label}
          </label>
          <input
            id={`visitors-${id}`}
            type={type}
            required
            value={form[id]}
            onChange={(e) => setForm({ ...form, [id]: e.target.value })}
            placeholder={placeholder}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className={`${field} ${id === "url" ? mono : ""}`}
          />
        </div>
      ))}
      {problem && <ErrorLine>{problem}</ErrorLine>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" isDisabled={busy}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
        {editing ? (
          <Button onPress={() => (setEditing(false), setProblem(undefined))}>Cancel</Button>
        ) : (
          <>
            {service === "goatcounter" && <Button onPress={() => void openUrl("https://www.goatcounter.com/signup").catch((e) => setProblem(message(e)))}>Create an account</Button>}
            <Button onPress={() => (setService(service === "rybbit" ? "goatcounter" : "rybbit"), setForm({ url: "", site: "", key: "" }), setProblem(undefined))}>{service === "rybbit" ? "Use GoatCounter" : "I already use Rybbit"}</Button>
          </>
        )}
      </div>
    </form>
  );

  const connection = d?.config && (
    <section className={`${card} px-4 py-3.5`}>
      <h2 className="m-0 text-(length:--text-ui) font-semibold">Connection</h2>
      <div className="flex items-center justify-between gap-2 border-b border-line py-2">
        <span>Tracking script</span>
        {placed ? (
          <Badge tone="live">Placed</Badge>
        ) : (
          <span className="flex items-center gap-2">
            <Badge tone="warning">Not found</Badge>
            <Button onPress={() => setInstalling(true)}>Install</Button>
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 py-2">
        <span>{providerLabel[connected!]}</span>
        <span className={`truncate text-(length:--text-sm) text-fg-2 ${mono}`} title={d.config.url}>
          {hostOf(d.config.url)}
          {d.config.site && ` · ${d.config.site}`}
        </span>
      </div>
      {problem && !formShown && <ErrorLine className="pb-2">{problem}</ErrorLine>}
      <div className="mt-1 flex flex-wrap gap-2">
        <Button onPress={() => void openUrl(d.config!.site ? `${d.config!.url}/${encodeURIComponent(d.config!.site)}` : d.config!.url).catch((e) => setProblem(message(e)))}>Open in {providerLabel[connected!]}</Button>
        {!formShown && <Button onPress={() => (setEditing(true), setProblem(undefined))}>Change key</Button>}
        <Button isDisabled={busy} onPress={() => void disconnect(d.config!)}>
          Disconnect
        </Button>
      </div>
    </section>
  );

  return (
    <>
      <TopBar crumbs={[project.name, "Visitors"]} detail={s && connected && `${providerLabel[connected]} · ${kept ? staleText(d?.error, kept.at) : `last ${s.days} days`}`}>
        {(s || (load.state === "loading" && request.current > 1)) && <Segmented label="Period" options={PERIODS} value={period} onChange={(p) => (setPeriod(p), setLoad({ state: "loading" }), void refresh(p))} />}
        {kept && (
          <Button isDisabled={retrying} onPress={retry}>
            {retrying ? "Loading…" : "Try again"}
          </Button>
        )}
      </TopBar>
      {load.state === "loading" ? (
        <Panel title="Visitors">
          <PanelSkeleton slow="Waiting for the numbers…" />
        </Panel>
      ) : load.state === "error" || !d ? (
        <Panel title="Visitors">
          <PanelState error title="Visitors could not be read" text={load.state === "error" ? load.message : ""}>
            <Button onPress={() => (setLoad({ state: "loading" }), void refresh())}>Try again</Button>
          </PanelState>
        </Panel>
      ) : (
        <div className="flex min-h-0 flex-1 flex-wrap content-start items-start gap-3 overflow-y-auto">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3">
            {!d.config || load.keyMissing ? (
              <>
                <Panel title="Visitors">
                  <PanelState title={d.config ? "API key missing" : "Not connected yet"} text={d.config ? "The key is not in the keychain of this computer. Enter it again." : emptyText(d.scripts)} />
                </Panel>
                {connectForm}
              </>
            ) : editing ? (
              connectForm
            ) : !s ? (
              <Panel title="Visitors">
                <PanelState error title={`${providerLabel[service]} could not be read`} text={d.error}>
                  <Button onPress={() => (setLoad({ state: "loading" }), void refresh())}>Try again</Button>
                </PanelState>
              </Panel>
            ) : (
              <>
                {kept && !isOffline(d.error) && <ErrorLine>{d.error}</ErrorLine>}
                <section className={`${card} px-4 py-3.5`}>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-3">
                    {(
                      [
                        [visits ? "Visits" : "Visitors", n(s.visitors)],
                        ["Pageviews", s.pageviews !== undefined && n(s.pageviews)],
                        ["Sessions", s.sessions !== undefined && n(s.sessions)],
                        ["Bounce rate", s.bounceRate !== undefined && `${Math.round(s.bounceRate)}%`],
                        ["Visit duration", s.duration !== undefined && `${Math.floor(s.duration / 60)}m ${Math.round(s.duration % 60)}s`],
                      ] as const
                    ).filter(([, value]) => value !== false).map(([label, value]) => (
                      <div key={label}>
                        <div className="text-(length:--text-sm) text-fg-2">{label}</div>
                        <div className="text-2xl font-semibold tabular-nums">{value}</div>
                      </div>
                    ))}
                  </div>
                  <DayChart stats={s} visits={visits} />
                </section>
                <CountTable title="Sources" head="Source" rows={s.sources} days={s.days} />
              </>
            )}
          </div>
          <aside className="flex max-w-[320px] min-w-0 flex-[1_1_280px] flex-col gap-3">
            {s && !editing && !load.keyMissing && <CountTable title="Pages" head="Page" rows={s.pages} isPath days={s.days} />}
            {connection}
          </aside>
        </div>
      )}
      {installing && connected && <InstallDialog id={connected} onClose={(changed) => (setInstalling(false), changed && void refresh())} />}
    </>
  );
}
