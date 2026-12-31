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

// The key of a site: in the keychain of this computer (decision 0142).
const nameOf = (site: string) => `watch:${new URL(site).host}`;
const newKey = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const readKey = (site: string) => invoke<string | null>("secret_get", { name: nameOf(site) }).then((k) => k ?? undefined);

type Load = { state: "loading" } | { state: "ready"; data: WatchState; site?: string; key?: string } | { state: "error"; message: string };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const small = "text-(length:--text-sm) text-fg-2";
const link = "shrink-0 cursor-pointer rounded-(--radius-sm) border-0 bg-transparent p-0 text-inherit outline-none hover:text-fg hover:underline focus-visible:ring-2 focus-visible:ring-accent-4";

// Who and what has access to the live site (plan 0096), compared with what the user confirmed.
export function WhoHasAccessCard({ project, onChange, onDomains }: { project: Project; onChange: () => void; onDomains: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [open, setOpen] = useState<"connect" | "history" | "stop">();
  const [saved, setSaved] = useState(false);
  const running = useRunning().some((a) => a.id === "watch.check") || busy;
  const latest = useRef(0); // an answer about another site that comes late is dropped

  const read = useCallback(
    async (wanted?: string) => {
      const mine = ++latest.current;
      try {
        const { sites } = await call<WatchState>("watch.get", { path: project.path });
        const site = sites.find((s) => s === wanted) ?? sites[0];
        const key = site && (await readKey(site));
        const data = await call<WatchState>("watch.get", { path: project.path, site, key });
        if (mine === latest.current) setLoad({ state: "ready", data, site, key });
      } catch (e) {
        if (mine === latest.current) setLoad({ state: "error", message: messageOf(e) });
      }
    },
    [project.path],
  );
  useEffect(() => void read(), [read]);

  const { data: d, site, key } = load.state === "ready" ? load : { data: undefined, site: undefined, key: undefined };
  const work = async (method: string, params: object = {}) => {
    setBusy(true);
    setFailed(undefined);
    try {
      const data = await call<WatchState>(method, { path: project.path, site, key, ...params });
      setLoad((l) => (l.state === "ready" && l.site === site ? { ...l, data } : l));
      onChange();
      return data;
    } catch (e) {
      setFailed(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const savePlugin = async () => {
    if (!site) return;
    setFailed(undefined);
    try {
      const file = await save({ title: "Save the plugin", defaultPath: `nightdog-${new URL(site).host}.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] });
      if (!file) return;
      const mine = key ?? newKey();
      if (!key) await invoke("secret_set", { name: nameOf(site), value: mine });
      setLoad((l) => (l.state === "ready" && l.site === site ? { ...l, key: mine } : l));
      await call("watch.plugin", { path: project.path, site, key: mine, file, isNew: !key });
      setSaved(true);
    } catch (e) {
      setFailed(messageOf(e));
    }
  };
  const stop = async () => {
    setOpen(undefined);
    if (!(await work("watch.stop"))) return;
    await invoke("secret_delete", { name: nameOf(site!) }).catch((e) => setFailed(messageOf(e)));
    setSaved(false);
    void read(site);
  };
  const visit = (url: string) => void openUrl(url).catch((e) => setFailed(messageOf(e)));

  const fresh = d?.items.filter((i) => !i.first) ?? [];
  const first = d?.items.filter((i) => i.first) ?? [];
  const bad = fresh.some((i) => i.level === "critical");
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
    <section aria-label="Who has access" className={`${card} flex shrink-0 flex-col gap-2 p-4`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="m-0 text-(length:--text-ui) font-semibold">Who has access</h2>
        {running ? (
          <Badge>Running</Badge>
        ) : !d ? null : d.problem ? (
          <Badge tone={d.problem.silent ? "error" : "warning"}>{d.problem.silent ? "No sign of life" : "Not checked"}</Badge>
        ) : !d.checkedAt ? (
          <Badge>{key ? "Not checked" : "Not set up"}</Badge>
        ) : fresh.length ? (
          <Badge tone={bad ? "error" : "warning"}>{fresh.length} changed</Badge>
        ) : first.length ? (
          <Badge tone="warning">{first.length} to confirm</Badge>
        ) : (
          <Badge tone="live">Nothing changed</Badge>
        )}
      </div>
      <div className={`flex items-center justify-between gap-2 ${small}`}>
        {d && site && d.sites.length > 1 ? <Segmented label="Site" value={site} onChange={(s) => (setFailed(undefined), setSaved(false), void read(s))} options={d.sites.map((s) => ({ id: s, label: new URL(s).host }))} /> : <span>{site ? new URL(site).host : "Accounts, plugins, sign-ins"}</span>}
        <button type="button" onClick={() => visit(`${REPO}/blob/main/docs/screens/security.md#who-has-access`)} className={link}>
          How it works
        </button>
      </div>
      {failed && !open && <ErrorLine>{failed}</ErrorLine>}
      {d?.untrusted && <ErrorLine>The file with what you confirmed was changed or removed by something else. Nothing counts as confirmed.</ErrorLine>}
      {d?.problem?.silent && <ErrorLine>{`${d.problem.text}.`}</ErrorLine>}
      {d?.dropped && <ErrorLine>This site is no longer in the project. Disconnect it if that was you.</ErrorLine>}
      {fresh.length > 0 && <Items items={fresh} busy={running} onConfirm={(id) => void work("watch.confirm", { id })} onVisit={visit} />}
      {first.length > 0 && (
        <>
          <h3 className="mt-2 mb-0 text-(length:--text-sm) font-medium text-fg-2">There at the first look</h3>
          <Items items={first} busy={running} onConfirm={(id) => void work("watch.confirm", { id })} onVisit={visit} />
        </>
      )}
      <div className="mt-auto flex min-h-7 flex-wrap items-center justify-between gap-2">
        <span className={`min-w-0 break-words ${small}`}>{text}</span>
        {load.state === "error" ? (
          <Button onPress={() => void read()}>Try again</Button>
        ) : !d ? null : !site ? (
          <Button onPress={onDomains}>Add domain</Button>
        ) : !key ? (
          <Button onPress={() => setOpen("connect")}>Connect</Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" isDisabled={running} onPress={() => setOpen("stop")}>
              Disconnect
            </Button>
            {d.history.length > 0 && (
              <Button variant="ghost" onPress={() => setOpen("history")}>
                History
              </Button>
            )}
            {(d.outdated || d.problem || !d.checkedAt) && (
              <Button variant={d.outdated ? "secondary" : "ghost"} onPress={() => setOpen("connect")}>
                {d.outdated ? "Update plugin" : "Plugin"}
              </Button>
            )}
            <Button isDisabled={running} onPress={() => void work("watch.check")}>
              {running ? "Checking…" : d.checkedAt ? "Check again" : "Check"}
            </Button>
          </div>
        )}
      </div>
      {site && (
        <Dialog title={`Connect ${new URL(site).host}`} isOpen={open === "connect"} onClose={() => (setOpen(undefined), setFailed(undefined))}>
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
              <Button isDisabled={running || !key} onPress={() => void work("watch.check").then((data) => data && (data.problem ? setFailed(`${data.problem.text}.`) : setOpen(undefined)))}>
                {running ? "Checking…" : "Check"}
              </Button>
            </Step>
          </ol>
          {failed && <ErrorLine>{failed}</ErrorLine>}
        </Dialog>
      )}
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
      <Dialog title="Disconnect this site?" isOpen={open === "stop"} onClose={() => setOpen(undefined)}>
        <p className="mt-3 mb-0 text-fg-2">Nightdog forgets the key, what you confirmed and the history. Then remove the plugin Nightdog in WordPress.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onPress={() => setOpen(undefined)}>
            Cancel
          </Button>
          <Button variant="primary" onPress={() => void stop()}>
            Disconnect
          </Button>
        </div>
      </Dialog>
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

// Text in a row comes from the site: shown as text, never as anything else.
function Items({ items, busy, onConfirm, onVisit }: { items: WatchItem[]; busy: boolean; onConfirm: (id: string) => void; onVisit: (url: string) => void }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {items.map((i) => (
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
            {i.url && (
              <Button variant="ghost" aria-label={`Open in WordPress: ${i.title}`} onPress={() => onVisit(i.url!)}>
                Open in WordPress
              </Button>
            )}
            <Button isDisabled={busy} aria-label={`${i.first ? "Confirm" : "This was me"}: ${i.title}`} onPress={() => onConfirm(i.id)}>
              {i.first ? "Confirm" : "This was me"}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
