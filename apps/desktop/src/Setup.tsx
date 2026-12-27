import type { PackagesOverview, Project, RecipeStatus, WorkflowOverview } from "@nightdog/protocol";
import { Badge, Button, Dialog, ErrorLine, PanelSkeleton, PanelState, TopBar } from "@nightdog/ui";
import { stepOfSkill } from "@nightdog/mcp/skill-text";
import { type ReactNode, useEffect, useState } from "react";
import { Card } from "./Findability.tsx";
import { AddDialog, InstallDialog, RecipeDialog } from "./Recipes.tsx";
import { call } from "./sidecar.ts";

type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "error"; message: string };

const mono = "font-(family-name:--font-mono)";
const agentsLabel = { synced: "In sync", outdated: "Outdated", missing: "Missing" } as const;
const ciLabel = { synced: "In sync", differs: "Differs", missing: "Missing", foreign: "Not from Nightdog" } as const;

function useLoad<T>(method: string) {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const fetch = () =>
    call<T | null>(method).then(
      (data) => setLoad(data ? { state: "ready", data } : { state: "error", message: "No project open." }),
      (e) => setLoad({ state: "error", message: (e as Error).message }),
    );
  useEffect(() => void fetch(), []);
  return { load, fetch, retry: () => (setLoad({ state: "loading" }), fetch()), set: (data: T) => setLoad({ state: "ready", data }) };
}

function Row({ name, detail, children }: { name: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-2 first:border-t-0">
      <div className="min-w-0 flex-[1_1_180px]">
        <div className="flex items-center gap-1.5 break-words">{name}</div>
        {detail && <div className="line-clamp-2 text-(length:--text-sm) break-words text-fg-2">{detail}</div>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </li>
  );
}
const list = "m-0 list-none p-0";

// What a project sets once (plan 0078, decision 0120): the agent's instructions, the CI file and the parts from recipes.
export function SetupPage({ project, onEdit, onChange }: { project: Project; onEdit: () => void; onChange: () => void }) {
  const steps = useLoad<WorkflowOverview>("workflow.get");
  const parts = useLoad<PackagesOverview>("packages.get");
  const [busy, setBusy] = useState<"sync" | "ci">();
  const [failed, setFailed] = useState<string>();
  const [ciOpen, setCiOpen] = useState(false);
  const [installing, setInstalling] = useState<string>();
  const [viewing, setViewing] = useState<RecipeStatus>();
  const [adding, setAdding] = useState(false);

  const act = async (kind: "sync" | "ci", method: string, params?: { yaml: string }) => {
    setBusy(kind);
    setFailed(undefined);
    try {
      steps.set(await call<WorkflowOverview>(method, params));
      setCiOpen(false);
      onChange(); // a changed file: Git reads again
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const d = steps.load.state === "ready" ? steps.load.data : undefined;
  const p = parts.load.state === "ready" ? parts.load.data : undefined;
  // Other skills, such as one about design, are no steps to follow.
  const hasSteps = !!d && (d.agents !== "missing" || d.skills.some((s) => Object.hasOwn(stepOfSkill, s.name.toLowerCase())));
  const ciTitle = d && { missing: "Create CI file", differs: "Update CI file", foreign: "CI file", synced: "CI file" }[d.ci.state];

  return (
    <>
      <TopBar crumbs={[project.name, "Setup"]} detail={p && `${p.recipes.filter((r) => r.installed).length} of ${p.recipes.length} parts present`} />
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3">
          <Card
            title="Agent instructions"
            detail={
              d && (
                <Button className="h-6 px-2.5" onPress={onEdit}>
                  {hasSteps ? "Edit steps" : "Set up steps"}
                </Button>
              )
            }
          >
            {steps.load.state === "loading" ? (
              <PanelSkeleton />
            ) : !d ? (
              <PanelState error title="Could not read the instructions" text={steps.load.state === "error" ? steps.load.message : ""}>
                <Button onPress={() => void steps.retry()}>Try again</Button>
              </PanelState>
            ) : !d.skills.length && !hasSteps ? (
              <PanelState title="No instructions yet" text="Your agent works better with fixed steps: Design, Build, Check, Test, Ship. They become skills in .claude/skills." />
            ) : (
              <ul className={list}>
                {d.skills.map((s) => (
                  <Row key={s.name} name={<span className={`break-all ${mono} ${s.off ? "text-fg-3" : ""}`}>{s.path}</span>} detail={<span title={s.description}>{s.description}</span>}>
                    {s.off && <Badge>Off</Badge>}
                  </Row>
                ))}
                {hasSteps && (
                  <Row name={<span className={mono}>AGENTS.md</span>} detail="The same steps for Codex and other agents">
                    <Badge tone={d.agents === "synced" ? "live" : "warning"}>{agentsLabel[d.agents]}</Badge>
                    {d.agents !== "synced" && d.skills.length > 0 && (
                      <Button isDisabled={!!busy} onPress={() => void act("sync", "workflow.syncAgents")}>
                        {busy === "sync" ? "Updating…" : "Update"}
                      </Button>
                    )}
                  </Row>
                )}
              </ul>
            )}
          </Card>
          {d && hasSteps && (
            <Card title="CI file">
              <ul className={list}>
                <Row name={<span className={`break-all ${mono}`}>{d.ci.path}</span>} detail={!d.ci.yaml && (d.skills.length ? "Check and Test have no script from package.json" : "Save the steps first")}>
                  <Badge tone={d.ci.state === "synced" ? "live" : d.ci.state === "foreign" ? "neutral" : "warning"}>{ciLabel[d.ci.state]}</Badge>
                  {d.ci.yaml && d.ci.state !== "synced" && (
                    <Button isDisabled={!!busy} onPress={() => (setFailed(undefined), setCiOpen(true))}>
                      {{ missing: "Create", differs: "Update", foreign: "View" }[d.ci.state]}
                    </Button>
                  )}
                </Row>
              </ul>
            </Card>
          )}
          {failed && !ciOpen && <ErrorLine>{failed}</ErrorLine>}
        </div>
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-3">
          <Card
            title="Parts"
            detail={
              p && (
                <Button className="h-6 px-2.5" onPress={() => setAdding(true)}>
                  Add custom recipe
                </Button>
              )
            }
          >
            {parts.load.state === "loading" ? (
              <PanelSkeleton slow="Reading the project…" />
            ) : !p ? (
              <PanelState error title="Could not read the parts" text={parts.load.state === "error" ? parts.load.message : ""}>
                <Button onPress={() => void parts.retry()}>Try again</Button>
              </PanelState>
            ) : (
              <ul className={list}>
                {p.recipes.map((r) => (
                  <Row
                    key={r.id}
                    name={
                      <>
                        {r.name}
                        {r.file && <Badge>Custom</Badge>}
                      </>
                    }
                    detail={r.found ? <span className={`break-all ${mono}`}>{r.found}</span> : r.category}
                  >
                    <Badge tone={r.installed ? "live" : "neutral"}>{r.installed ? "Present" : "Missing"}</Badge>
                    <Button variant="ghost" aria-label={`View recipe: ${r.name}`} onPress={() => setViewing(r)}>
                      View
                    </Button>
                    {!r.installed && (
                      <Button aria-label={`Install ${r.name}`} onPress={() => setInstalling(r.id)}>
                        Install
                      </Button>
                    )}
                  </Row>
                ))}
              </ul>
            )}
          </Card>
          {p && p.refused.length > 0 && (
            <Card title="Custom recipes not loaded">
              <ul className={list}>
                {p.refused.map((x) => (
                  <Row key={x.file} name={<span className={`break-all ${mono}`}>{x.file}</span>} detail={x.reason} />
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      {d?.ci.yaml && (
        <Dialog title={ciTitle!} isOpen={ciOpen} isBusy={busy === "ci"} onClose={() => (setFailed(undefined), setCiOpen(false))}>
          <p className={`mt-2 mb-0 text-(length:--text-sm) text-fg-2 ${mono}`}>{d.ci.path}</p>
          <pre className={`m-0 mt-2 max-h-[50vh] overflow-auto rounded-(--radius-sm) bg-surface p-2 text-(length:--text-xs) ${mono}`}>{d.ci.yaml}</pre>
          {d.ci.state === "foreign" && <p className="mt-2 mb-0 text-fg-2">Nightdog did not create this file. Nightdog does not overwrite it.</p>}
          {failed && <ErrorLine className="mt-2">{failed}</ErrorLine>}
          <div className="mt-5 flex justify-end gap-2">
            <Button isDisabled={busy === "ci"} onPress={() => (setFailed(undefined), setCiOpen(false))}>
              {d.ci.state === "foreign" ? "Close" : "Cancel"}
            </Button>
            {d.ci.state !== "foreign" && (
              <Button variant="primary" isDisabled={busy === "ci"} onPress={() => void act("ci", "workflow.saveCi", { yaml: d.ci.yaml! })}>
                {busy === "ci" ? "Saving…" : "Save"}
              </Button>
            )}
          </div>
        </Dialog>
      )}
      {installing && <InstallDialog id={installing} onClose={(changed) => (setInstalling(undefined), changed && (void parts.fetch(), onChange()))} />}
      <RecipeDialog r={viewing} project={project} onClose={() => setViewing(undefined)} />
      {adding && <AddDialog project={project} onClose={() => setAdding(false)} onAdded={() => void parts.fetch()} />}
    </>
  );
}
