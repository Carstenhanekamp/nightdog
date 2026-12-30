import type { McpClient, McpClientId, McpOverview, McpProfile, McpSetup, Project } from "@nightdog/protocol";
import { Badge, Button, Dialog, Panel, PanelSkeleton, PanelState, Segmented, Switch, TopBar } from "@nightdog/ui";
import { useEffect, useState, type ReactNode } from "react";
import { loadSettings } from "./appSettings.ts";
import { ago } from "./Git.tsx";
import { call } from "./sidecar.ts";

type Load = { state: "loading" } | { state: "ready"; mcp: McpOverview } | { state: "error"; message: string };

const card = "rounded-(--radius-md) border border-line bg-bg";
const mono = "font-(family-name:--font-mono)";
export const profileLabel: Record<McpProfile, string> = { design: "Design", build: "Build", ship: "Ship" };
const clientLine = (c: McpClient) =>
  c.state === "missing" ? "Not found" : c.state === "off" ? "Not connected" : c.lastCall ? `Last call ${ago(c.lastCall)}` : "No calls yet";

// The MCP overview of the open project and the actions on it; shared by this page and the onboarding (plan 0039).
export function useMcp() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();

  const fetch = () => call<McpOverview | null>("mcp.get").then((mcp) => mcp && setLoad({ state: "ready", mcp }), (e) => setLoad({ state: "error", message: (e as Error).message }));
  useEffect(() => void fetch(), []);

  // Every change answers with the new overview; a failure shows under the top bar's buttons.
  // mcp.set answers with the profile and tools only; the rest of the overview stays.
  const act = async (key: string, method: string, params: object) => {
    setBusy(key);
    setFailed(undefined);
    await call<Partial<McpOverview>>(method, params)
      .then((part) => setLoad((l) => (l.state === "ready" ? { state: "ready", mcp: { ...l.mcp, ...part } } : l)), (e) => setFailed((e as Error).message))
      .finally(() => setBusy(undefined));
  };
  return { load, setLoad, fetch, busy, failed, act };
}

// MCP board (Koppelingen): which tools an AI tool gets in this project, and which AI tools are connected.
export function McpPage({ project, onNavigate }: { project: Project; onNavigate: (page: string) => void }) {
  const { load, setLoad, fetch, busy, failed, act } = useMcp();

  const mcp = load.state === "ready" ? load.mcp : undefined;
  const active = mcp?.tools.filter((t) => t.active).length ?? 0;

  return (
    <>
      <TopBar crumbs={[project.name, "MCP and AI tools"]} detail={mcp && `local MCP server · stdio · profile ${profileLabel[mcp.profile]} · ${active} tools active, max ${mcp.advisedMax}`} />
      {load.state === "loading" ? (
        <Panel title="MCP and AI tools">
          <PanelSkeleton />
        </Panel>
      ) : load.state === "error" || !mcp ? (
        <Panel title="MCP and AI tools">
          <PanelState error title="Could not read the MCP settings" text={load.state === "error" ? load.message : ""}>
            <Button onPress={() => (setLoad({ state: "loading" }), fetch())}>Try again</Button>
          </PanelState>
        </Panel>
      ) : (
        <div className="flex min-h-0 flex-1 flex-wrap content-start items-start gap-3 overflow-y-auto">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3">
            {failed && (
              <div role="alert" className="text-(length:--text-sm) text-error-fg">
                {failed}
              </div>
            )}
            <section className={`${card} px-4 pt-3 pb-1.5`}>
              <h2 className="m-0 mb-1 text-(length:--text-ui) font-semibold">AI tools</h2>
              <AiTools mcp={mcp} busy={busy} onConnect={(client) => act(client, "mcp.connect", { client, profile: loadSettings().profile })} onSignIn={() => act("login", "mcp.login", {})} />
            </section>

            <section className={`${card} overflow-x-auto`}>
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 pt-3 pb-1.5">
                <h2 className="m-0 text-(length:--text-ui) font-semibold">Tools</h2>
                <Segmented
                  label="Profile"
                  value={mcp.profile}
                  onChange={(profile) => act("profile", "mcp.set", { profile })}
                  options={(["design", "build", "ship"] as const).map((id) => ({ id, label: profileLabel[id] }))}
                />
              </div>
              <table className="w-full min-w-[620px] border-collapse text-left">
                <thead>
                  <tr className="text-(length:--text-sm) text-fg-2">
                    <th scope="col" className="w-[38%] px-4 py-2 font-medium">Tool</th>
                    <th scope="col" className="w-[22%] px-4 py-2 font-medium">Module</th>
                    <th scope="col" className="w-[26%] px-4 py-2 font-medium">Answer</th>
                    <th scope="col" className="w-[14%] px-4 py-2 font-medium">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {mcp.tools.map((t) => (
                    <tr key={t.name} className="border-t border-line">
                      <th scope="row" className={`px-4 py-2 font-medium ${mono} ${t.active ? "" : "text-fg-2"}`}>
                        {t.name}
                      </th>
                      <td className={`px-4 py-2 ${t.active ? "" : "text-fg-2"}`}>{t.module}</td>
                      <td className="px-4 py-2 text-fg-2">{t.answer}</td>
                      <td className="px-4 py-2">
                        <Switch label={`${t.name} active`} isSelected={t.active} isDisabled={busy !== undefined} onChange={(on) => act(t.name, "mcp.set", { tool: t.name, on })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <aside className="flex max-w-[340px] min-w-0 flex-[1_1_280px] flex-col gap-3">
            <section className={`${card} p-4`}>
              <h2 className="m-0 text-(length:--text-ui) font-semibold">Context budget</h2>
              <div className="mt-3 flex justify-between">
                <span>Active tools</span>
                <span className="font-semibold tabular-nums">
                  {active} / {mcp.advisedMax}
                </span>
              </div>
              <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-surface-hover">
                <div className="h-1.5 rounded-full bg-accent-6" style={{ width: `${Math.min(100, (active / mcp.advisedMax) * 100)}%` }} />
              </div>
            </section>
            <section className={`${card} p-4`}>
              <h2 className="m-0 mb-2 text-(length:--text-ui) font-semibold">Services</h2>
              {mcp.services.map((s) => (
                <div key={s.id} className="flex min-h-(--size-button) items-center justify-between gap-2 py-1">
                  <span>{s.name}</span>
                  {s.state === "ok" ? (
                    <span className="text-live-fg">{s.id === "github" ? "Connected" : "In use"}</span>
                  ) : (
                    <span className="flex items-center gap-2">
                      {s.state === "error" && <span className="text-error-fg">Error · {s.reason}</span>}
                      {/* Hosts are connected and fixed on Hosting (Nieuw doel, Wijzigen); no second form here. */}
                      {s.id !== "github" && (
                        <Button aria-label={s.id === "none" && s.state === "off" ? "Connect host" : `${s.state === "error" ? "Fix" : "Connect"} ${s.name}`} onPress={() => onNavigate("hosting")}>
                          {s.state === "error" ? "Fix" : "Connect"}
                        </Button>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </section>
          </aside>
        </div>
      )}
    </>
  );
}

const initials: Record<McpClientId, string> = { claude: "CC", codex: "CX", cursor: "CU", opencode: "OC", freebuff: "FB" };

function ToolRow({ sign, name, dim, line, children }: { sign: string; name: string; dim?: boolean; line: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex min-h-12 items-center gap-3 border-t border-line py-1.5 first:border-t-0">
      <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-hover text-(length:--text-sm) font-semibold text-fg-2 ${dim ? "opacity-50" : ""}`}>
        {sign}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`truncate font-semibold ${dim ? "text-fg-2" : ""}`}>{name}</div>
        <div className="text-(length:--text-sm) text-fg-2">{line}</div>
      </div>
      {children}
    </li>
  );
}

// Every AI tool in one list, with the way in for any other tool as its last row (plan 0088); this page and the onboarding.
export function AiTools({ mcp, busy, primary, onConnect, onSignIn }: { mcp: McpOverview; busy?: string; primary?: boolean; onConnect: (client: McpClientId) => void; onSignIn?: () => void }) {
  const [other, setOther] = useState(false);
  return (
    <>
      <ul className="m-0 list-none p-0">
        {mcp.clients.map((c) => (
          <ToolRow
            key={c.id}
            sign={initials[c.id]}
            name={c.name}
            dim={c.state === "missing"}
            line={
              // Connected alone does not say how to call it (plan 0071).
              c.id === "claude" && c.state === "connected" ? (
                <>
                  {clientLine(c)} · type <code className={`${mono} text-fg select-text`}>/nightdog</code> for all commands
                </>
              ) : c.id === "freebuff" && c.state === "connected" && !c.lastCall ? (
                "No calls yet · in its desktop app, switch Nightdog on under Integrations"
              ) : (
                clientLine(c)
              )
            }
          >
            {/* Claude Code's own login (plan 0033); separate from the MCP connection. */}
            {onSignIn && c.signedIn === false && (
              <>
                <span className="text-error-fg">Not signed in</span>
                <Button isDisabled={busy === "login"} onPress={onSignIn}>
                  {busy === "login" ? "Waiting for browser…" : "Sign in"}
                </Button>
              </>
            )}
            {c.state === "connected" ? (
              <Badge tone="live">Connected</Badge>
            ) : c.state === "off" ? (
              <Button aria-label={`Connect ${c.name}`} variant={primary ? "primary" : undefined} isDisabled={busy === c.id} onPress={() => onConnect(c.id)}>
                {busy === c.id ? "Connecting…" : "Connect"}
              </Button>
            ) : null}
          </ToolRow>
        ))}
        {mcp.others.map((o) => (
          <ToolRow key={o.name} sign={o.name.slice(0, 2).toUpperCase()} name={o.name} line={`Last call ${ago(o.lastCall)}`} />
        ))}
        <ToolRow sign="+" name="Another AI tool" line="Zed, VS Code, Claude Desktop and others">
          <Button aria-label="Set up another AI tool" onPress={() => setOther(true)}>
            Set up
          </Button>
        </ToolRow>
      </ul>
      {other && <OtherTool setups={mcp.setups} onClose={() => setOther(false)} />}
    </>
  );
}

// For an AI tool without a Connect button: where its MCP settings are, and the server in its own shape.
function OtherTool({ setups, onClose }: { setups: McpSetup[]; onClose: () => void }) {
  const [id, setId] = useState(setups[0].id);
  const [copied, setCopied] = useState(false);
  const setup = setups.find((s) => s.id === id)!;
  return (
    <Dialog title="Connect another AI tool" isOpen onClose={onClose}>
      <div className="mt-3">
        <Segmented label="AI tool" value={id} onChange={(next) => (setId(next), setCopied(false))} options={setups.map((s) => ({ id: s.id, label: s.name }))} />
      </div>
      <p className="mt-3 mb-0 text-fg-2">
        Put this in: <span className="text-fg">{setup.where}</span>.
      </p>
      <p className="mt-1 mb-0 text-fg-2">
        Is <span className={mono}>{setup.key}</span> already there? Then add only the <span className={mono}>nightdog</span> part to it.
      </p>
      {setup.pinned && <p className="mt-1 mb-0 text-fg-2">This is for the project that is open now. For another project, change the folder at the end.</p>}
      <pre className={`${mono} mt-3 max-h-64 overflow-auto rounded-(--radius-sm) border border-line bg-surface p-3 text-(length:--text-sm) select-all`}>{setup.text}</pre>
      <div className="mt-5 flex justify-end gap-2">
        <Button onPress={onClose}>Close</Button>
        <Button variant="primary" onPress={() => navigator.clipboard.writeText(setup.text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </Dialog>
  );
}
