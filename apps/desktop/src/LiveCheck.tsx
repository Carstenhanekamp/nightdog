import type { LiveCheckState, Project, SecurityOverview, SourceRun } from "@nightdog/protocol";
import { invoke } from "@tauri-apps/api/core";
import { Badge, Button, Dialog, ErrorLine, Switch } from "@nightdog/ui";
import { useCallback, useEffect, useState } from "react";
import { ago } from "./Git.tsx";
import { card } from "./parts.tsx";
import { useRunning } from "./running.ts";
import { call } from "./sidecar.ts";

// The code that proves the live site is this project's: per project, in the keychain of this computer (decision 0133).
const nameOf = (project: Project) => `live:${project.path}`;
const newCode = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Load = { state: "loading" } | { state: "ready"; data: LiveCheckState; code?: string } | { state: "error"; message: string };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const small = "text-(length:--text-sm) text-fg-2";

// The live check (plan 0088), next to the scans on Security: first the proof that the site is the user's own, then the check itself.
export function LiveCheckCard({ project, run, open, onDone, onDomains }: { project: Project; run?: SourceRun; open: number; onDone: (data?: SecurityOverview) => void; onDomains: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [asking, setAsking] = useState(false);
  const [site, setSite] = useState<string>();
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const running = useRunning().some((a) => a.id === "live.check") || busy;

  const read = useCallback(async () => {
    try {
      const code = (await invoke<string | null>("secret_get", { name: nameOf(project) })) ?? undefined;
      setLoad({ state: "ready", data: await call<LiveCheckState>("live.get", { code }), code });
    } catch (e) {
      setLoad({ state: "error", message: messageOf(e) });
    }
  }, [project.path]);
  useEffect(() => void read(), [read]);

  const prove = async () => {
    if (load.state !== "ready") return;
    setBusy(true);
    setFailed(undefined);
    try {
      const code = load.code ?? newCode();
      if (!load.code) await invoke("secret_set", { name: nameOf(project), value: code });
      setLoad({ state: "ready", data: await call<LiveCheckState>("live.prove", { code, path: project.path }), code });
    } catch (e) {
      setFailed(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const check = async (target: string, code: string) => {
    setAsking(false);
    setBusy(true);
    setFailed(undefined);
    try {
      onDone(await call<SecurityOverview>("live.check", { site: target, code, login, path: project.path }));
    } catch (e) {
      setFailed(messageOf(e));
      onDone();
    } finally {
      setBusy(false);
      setLogin(false); // asked every time
    }
  };

  const d = load.state === "ready" ? load.data : undefined;
  const target = d?.sites.find((s) => s === site) ?? d?.sites[0];
  const text =
    load.state === "loading"
      ? "Reading…"
      : !d
        ? load.state === "error" && load.message
        : !target
          ? "Needs the address of your site"
          : !d.proven
            ? "Needs proof that the site is yours"
            : run?.error
              ? run.error
              : run?.ranAt
                ? [ago(run.ranAt), run.partial].filter(Boolean).join(" · ")
                : `Deploy ${d.proofFile}, then check`;
  return (
    <section aria-label="Your live site" className={`${card} col-span-full flex flex-col gap-2 p-4`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="m-0 text-(length:--text-ui) font-semibold">Your live site</h2>
        {running ? (
          <Badge>Running</Badge>
        ) : run?.error ? (
          <Badge tone="error">Check failed</Badge>
        ) : !run ? (
          <Badge>Not checked</Badge>
        ) : open ? (
          <Badge tone={run.findings.some((f) => f.severity === "critical" || f.severity === "high") ? "error" : "warning"}>{open} found</Badge>
        ) : run.partial ? (
          <Badge tone="warning">Partly checked</Badge>
        ) : (
          <Badge tone="live">Nothing found</Badge>
        )}
      </div>
      <span className={small}>{run?.site ? new URL(run.site).host : target ? new URL(target).host : "Open files, API routes, database, sign-in"}</span>
      {failed && failed !== run?.error && <ErrorLine>{failed}</ErrorLine>}
      <div className="mt-auto flex min-h-7 flex-wrap items-center justify-between gap-2">
        <span className={`min-w-0 break-words ${small}`}>{text}</span>
        {load.state === "error" ? (
          <Button onPress={() => void read()}>Try again</Button>
        ) : !d ? null : !target ? (
          <Button onPress={onDomains}>Add domain</Button>
        ) : !d.proven ? (
          <Button isDisabled={running} onPress={() => void prove()}>
            Add proof file
          </Button>
        ) : (
          <Button isDisabled={running} onPress={() => setAsking(true)}>
            {running ? "Checking…" : run ? "Check again" : "Check"}
          </Button>
        )}
      </div>
      {d && target && load.state === "ready" && load.code && (
        <Dialog title="Check your live site" isOpen={asking} onClose={() => setAsking(false)}>
          {d.sites.length > 1 ? (
            <div role="radiogroup" aria-label="Site" className="mt-3 flex flex-col gap-1.5">
              {d.sites.map((s) => (
                <label key={s} className="flex items-center gap-2">
                  <input type="radio" name="live-site" checked={s === target} onChange={() => setSite(s)} />
                  {new URL(s).host}
                </label>
              ))}
            </div>
          ) : (
            <p className="mt-3 mb-0 font-medium">{new URL(target).host}</p>
          )}
          <p className="mt-3 mb-0 text-fg-2">Nightdog asks your site, and your Supabase project if it has the proof file too, what any visitor can ask: at most 200 times. It skips routes that seem to change something, going by the code in this folder, so deploy that first. Answers are not kept.</p>
          <div className="mt-3 flex items-start justify-between gap-4 border-t border-line pt-3">
            <div>
              <div className="font-medium">Also try the sign-in limit</div>
              <div className={small}>Ten tries per sign-in address, five addresses at most, with an account that does not exist. Your site may refuse this computer for a while.</div>
            </div>
            <Switch label="Also try the sign-in limit" isSelected={login} onChange={setLogin} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onPress={() => setAsking(false)}>
              Cancel
            </Button>
            <Button variant="primary" onPress={() => void check(target, load.code!)}>
              Check
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
