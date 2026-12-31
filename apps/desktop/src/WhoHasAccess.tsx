import type { Project, WatchItem, WatchState } from "@nightdog/protocol";
import { Badge, Button, Dialog, ErrorLine, Segmented } from "@nightdog/ui";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "./editor.ts";
import { ago } from "./Git.tsx";
import { card } from "./parts.tsx";
import { useRunning } from "./running.ts";
import { REPO } from "./Settings.tsx";
import { call } from "./sidecar.ts";

// Two cards keep a list per site that the user confirms: who has access (watch), and what everyone can see (outside).
type Area = "watch" | "outside";
// The key of a site: in the keychain of this computer (decision 0142).
export const keyName = (area: Area, site: string) => `${area}:${new URL(site).host}`;
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const readKey = (area: Area, site: string) => invoke<string | null>("secret_get", { name: keyName(area, site) }).then((k) => k ?? undefined);

type Load = { state: "loading" } | { state: "ready"; data: WatchState; site?: string; key?: string } | { state: "error"; message: string };
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const small = "text-(length:--text-sm) text-fg-2";
const link = "shrink-0 cursor-pointer rounded-(--radius-sm) border-0 bg-transparent p-0 text-inherit outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-accent-4";

export function useWatch(area: Area, project: Project, onChange: () => void) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const running = useRunning().some((a) => a.id === `${area}.check`) || busy;
  const latest = useRef(0); // an answer about another site that comes late is dropped

  const read = useCallback(
    async (wanted?: string) => {
      const mine = ++latest.current;
      try {
        const { sites } = await call<WatchState>(`${area}.get`, { path: project.path });
        const site = sites.find((s) => s === wanted) ?? sites[0];
        const key = site && (await readKey(area, site));
        const data = await call<WatchState>(`${area}.get`, { path: project.path, site, key });
        if (mine === latest.current) setLoad({ state: "ready", data, site, key });
      } catch (e) {
        if (mine === latest.current) setLoad({ state: "error", message: messageOf(e) });
      }
    },
    [area, project.path],
  );
  useEffect(() => void read(), [read]);

  const { data: d, site, key } = load.state === "ready" ? load : { data: undefined, site: undefined, key: undefined };
  const work = async (method: "check" | "confirm" | "stop", params: object = {}) => {
    setBusy(true);
    setFailed(undefined);
    try {
      const data = await call<WatchState>(`${area}.${method}`, { path: project.path, site, key, ...params });
      setLoad((l) => (l.state === "ready" && l.site === site ? { ...l, data } : l));
      onChange();
      return data;
    } catch (e) {
      setFailed(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const keep = (mine: string) => setLoad((l) => (l.state === "ready" && l.site === site ? { ...l, key: mine } : l));
  const stop = async () => {
    if (!(await work("stop"))) return;
    await invoke("secret_delete", { name: keyName(area, site!) }).catch((e) => setFailed(messageOf(e)));
    void read(site);
  };
  return { load, d, site, key, running, failed, setFailed, read, work, keep, stop };
}

// Who and what has access to the live site (plan 0096), compared with what the user confirmed.
export function WhoHasAccessCard({ project, onChange, onDomains }: { project: Project; onChange: () => void; onDomains: () => void }) {
  const w = useWatch("watch", project, onChange);
  const { load, d, site, key, running, failed, setFailed, work } = w;
  const [connect, setConnect] = useState(false);
  const [saved, setSaved] = useState(false);
  const savePlugin = async () => {
    if (!site) return;
    setFailed(undefined);
    try {
      const file = await save({ title: "Save the plugin", defaultPath: `nightdog-${new URL(site).host}.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] });
      if (!file) return;
      const mine = key ?? newKey();
      if (!key) await invoke("secret_set", { name: keyName("watch", site), value: mine });
      w.keep(mine);
      await call("watch.plugin", { path: project.path, site, key: mine, file, isNew: !key });
      setSaved(true);
    } catch (e) {
      setFailed(messageOf(e));
    }
  };
  const visit = (url: string) => void openUrl(url).catch((e) => setFailed(messageOf(e)));

  const text =
    load.state === "loading"
      ? "Reading…"
      : load.state === "error"
        ? load.message
        : !site
          ? "Needs the address of your site"
          : d!.problem
            ? [d!.problem.silent ? "" : `${d!.problem.text}.`, d!.checkedAt ? `Last seen ${ago(d!.checkedAt)}` : ""].filter(Boolean).join(" ")
            : d!.checkedAt
              ? [ago(d!.checkedAt), `${d!.confirmed} confirmed`].join(" · ")
              : key
                ? "Put the plugin on your site, then check"
                : "For WordPress: accounts, plugins and sign-ins";
  return (
    <WatchCard
      w={w}
      title="Who has access"
      idle={key ? "Not checked" : "Not set up"}
      reads="Accounts, plugins, sign-ins"
      docs="who-has-access"
      text={text}
      openIn="Open in WordPress"
      quiet={connect}
      onVisit={visit}
      onSite={() => setSaved(false)}
      onDomains={onDomains}
      stop={{ label: "Disconnect", title: "Disconnect this site?", text: "Nightdog forgets the key, what you confirmed and the history. Then remove the plugin Nightdog in WordPress." }}
      actions={
        !key ? (
          <Button onPress={() => setConnect(true)}>Connect</Button>
        ) : (
          <>
            {(d?.outdated || d?.problem || !d?.checkedAt) && (
              <Button variant={d?.outdated ? "secondary" : "ghost"} onPress={() => setConnect(true)}>
                {d?.outdated ? "Update plugin" : "Plugin"}
              </Button>
            )}
            <Button isDisabled={running} onPress={() => void work("check")}>
              {running ? "Checking…" : d?.checkedAt ? "Check again" : "Check"}
            </Button>
          </>
        )
      }
    >
      {site && (
        <Dialog title={`Connect ${new URL(site).host}`} isOpen={connect} onClose={() => (setConnect(false), setFailed(undefined))}>
          <ol className="mt-3 mb-0 flex list-none flex-col p-0">
            <Step n={1} title="Save the plugin" text="Made for this site and this computer. It only reads, and gives nothing without your key.">
              <Button variant={saved ? "secondary" : "primary"} onPress={() => void savePlugin()}>
                {saved ? "Save again" : "Save…"}
              </Button>
            </Step>
            <Step n={2} title="Upload it in WordPress" text="Choose the file, then Install Now and Activate.">
              <Button variant={saved ? "primary" : "secondary"} onPress={() => visit(`${site}/wp-admin/plugin-install.php?tab=upload`)}>
                Open WordPress
              </Button>
            </Step>
            <Step n={3} title="Check" text="Nightdog lists who has access. You confirm each one once.">
              <Button isDisabled={running || !key} onPress={() => void work("check").then((data) => data && (data.problem ? setFailed(`${data.problem.text}.`) : setConnect(false)))}>
                {running ? "Checking…" : "Check"}
              </Button>
            </Step>
          </ol>
          {failed && <ErrorLine>{failed}</ErrorLine>}
        </Dialog>
      )}
    </WatchCard>
  );
}

// What both cards share: the badge, what changed, the history, and how to stop.
export function WatchCard({ w, title, idle, reads, docs, text, openIn, quiet, onVisit, onSite, onDomains, stop, actions, children }: { w: ReturnType<typeof useWatch>; title: string; idle: string; reads: string; docs: string; text: string; openIn?: string; quiet?: boolean; onVisit: (url: string) => void; onSite?: () => void; onDomains: () => void; stop: { label: string; title: string; text: string }; actions: React.ReactNode; children?: React.ReactNode }) {
  const { load, d, site, key, running, failed, setFailed, read, work } = w;
  const [open, setOpen] = useState<"history" | "stop">();
  const fresh = d?.items.filter((i) => !i.first) ?? [];
  const first = d?.items.filter((i) => i.first) ?? [];
  const bad = fresh.some((i) => i.level === "critical");
  const list = (items: WatchItem[]) => <Items items={items} busy={running} openIn={openIn} onConfirm={(id) => void work("confirm", { id })} onVisit={onVisit} />;
  return (
    <section aria-label={title} className={`${card} flex shrink-0 flex-col gap-2 p-4`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="m-0 text-(length:--text-ui) font-semibold">{title}</h2>
        {running ? (
          <Badge>Running</Badge>
        ) : !d ? null : d.problem ? (
          <Badge tone={d.problem.silent ? "error" : "warning"}>{d.problem.silent ? "No sign of life" : "Not checked"}</Badge>
        ) : !d.checkedAt ? (
          <Badge>{idle}</Badge>
        ) : fresh.length ? (
          <Badge tone={bad ? "error" : "warning"}>{fresh.length} changed</Badge>
        ) : first.length ? (
          <Badge tone="warning">{first.length} to confirm</Badge>
        ) : d.partly ? (
          <Badge tone="warning">Partly checked</Badge>
        ) : (
          <Badge tone="live">Nothing changed</Badge>
        )}
      </div>
      <div className={`flex items-center justify-between gap-2 ${small}`}>
        {d && site && d.sites.length > 1 ? <Segmented label="Site" value={site} onChange={(s) => (setFailed(undefined), onSite?.(), void read(s))} options={d.sites.map((s) => ({ id: s, label: new URL(s).host }))} /> : <span>{site ? new URL(site).host : reads}</span>}
        <button type="button" onClick={() => onVisit(`${REPO}/blob/main/docs/screens/security.md#${docs}`)} className={link}>
          How it works
        </button>
      </div>
      {failed && !quiet && <ErrorLine>{failed}</ErrorLine>}
      {d?.untrusted && <ErrorLine>The file with what you confirmed was changed or removed by something else. Nothing counts as confirmed.</ErrorLine>}
      {d?.problem?.silent && <ErrorLine>{`${d.problem.text}.`}</ErrorLine>}
      {d?.dropped && <ErrorLine>This site is no longer in the project. {stop.label} it if that was you.</ErrorLine>}
      {fresh.length > 0 && list(fresh)}
      {first.length > 0 && (
        <>
          <h3 className="mt-2 mb-0 text-(length:--text-sm) font-medium text-fg-2">There at the first look</h3>
          {list(first)}
        </>
      )}
      <div className="mt-auto flex min-h-7 flex-wrap items-center justify-between gap-2">
        <span className={`min-w-0 break-words ${small}`}>{text}</span>
        {load.state === "error" ? (
          <Button onPress={() => void read()}>Try again</Button>
        ) : !d ? null : !site ? (
          <Button onPress={onDomains}>Add domain</Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            {key && (
              <Button variant="ghost" isDisabled={running} onPress={() => setOpen("stop")}>
                {stop.label}
              </Button>
            )}
            {d.history.length > 0 && (
              <Button variant="ghost" onPress={() => setOpen("history")}>
                History
              </Button>
            )}
            {actions}
          </div>
        )}
      </div>
      <Dialog title="History" isOpen={open === "history"} onClose={() => setOpen(undefined)}>
        <ul className="mt-3 mb-0 flex max-h-[50vh] list-none flex-col overflow-y-auto p-0">
          {d?.history.map((h, i) => (
            <li key={i} className="border-t border-line py-2 break-words first:border-t-0">
              <div className={small}>{new Date(h.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</div>
              {h.text}
            </li>
          ))}
        </ul>
      </Dialog>
      <Dialog title={stop.title} isOpen={open === "stop"} onClose={() => setOpen(undefined)}>
        <p className="mt-3 mb-0 text-fg-2">{stop.text}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onPress={() => setOpen(undefined)}>
            Cancel
          </Button>
          <Button variant="primary" onPress={() => (setOpen(undefined), onSite?.(), void w.stop())}>
            {stop.label}
          </Button>
        </div>
      </Dialog>
      {children}
    </section>
  );
}

function Step({ n, title, text, children }: { n: number; title: string; text: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 border-t border-line py-3 first:border-t-0">
      <span className={`w-4 shrink-0 tabular-nums ${small}`}>{n}</span>
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <div className={small}>{text}</div>
      </div>
      {children}
    </li>
  );
}

const SHOWN = 20; // a hacked site can have thousands of pages
// Text in a row comes from the site: shown as text, never as anything else.
function Items({ items, busy, openIn, onConfirm, onVisit }: { items: WatchItem[]; busy: boolean; openIn?: string; onConfirm: (id: string) => void; onVisit: (url: string) => void }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {items.slice(0, SHOWN).map((i) => (
        <li key={i.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-line py-2.5">
          <div className="min-w-0 flex-[1_1_260px]">
            <div className="flex items-center gap-2 font-medium break-words">
              {!i.first && <Badge tone={i.level === "critical" ? "error" : "warning"}>{i.level === "critical" ? "Critical" : "Warning"}</Badge>}
              {i.title}
            </div>
            <div className={`break-words ${small}`}>{i.detail}</div>
            {i.todo.length > 0 && (
              <details className={`mt-1 ${small}`} open={!i.first && i.level === "critical"}>
                <summary className="cursor-pointer">Not yours?</summary>
                <ol className="mt-1 mb-0 list-decimal pl-4">
                  {i.todo.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ol>
              </details>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {openIn && i.url && (
              <Button variant="ghost" aria-label={`${openIn}: ${i.title}`} onPress={() => onVisit(i.url!)}>
                {openIn}
              </Button>
            )}
            <Button isDisabled={busy} aria-label={`${i.first ? "Confirm" : "This was me"}: ${i.title}`} onPress={() => onConfirm(i.id)}>
              {i.first ? "Confirm" : "This was me"}
            </Button>
          </div>
        </li>
      ))}
      {items.length > SHOWN && <li className={`border-t border-line py-2.5 ${small}`}>and {items.length - SHOWN} more</li>}
    </ul>
  );
}
