import type { InstallStep, PackagesOverview, Project, RecipeChange, RecipeStatus } from "@nightdog/protocol";
import { HIDDEN } from "@nightdog/mcp/task-prompt";
import { Badge, Button, Dialog, ErrorLine, PanelSkeleton, PanelState } from "@nightdog/ui";
import { type ReactNode, useEffect, useState } from "react";
import { openFile } from "./editor.ts";
import { call } from "./sidecar.ts";

const mono = "font-(family-name:--font-mono)";
const field = "w-full rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4";
const label = "mb-1 block text-(length:--text-sm) font-medium text-fg-2";
const pre = `m-0 mt-1.5 max-h-64 overflow-auto rounded-(--radius-sm) bg-surface p-2.5 text-(length:--text-xs) leading-relaxed whitespace-pre-wrap break-all ${mono}`;
// The characters the MCP answer strips (zero-width, text direction, control) shown as a token, so a recipe cannot hide text here.
const visible = (s: string) => s.replace(HIDDEN, (c) => (c === "\n" || c === "\t" ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 font-semibold">{title}</div>
      {children}
    </div>
  );
}

function Lines({ items, numbered, code }: { items: ReactNode[]; numbered?: boolean; code?: boolean }) {
  return (
    <ol className="m-0 list-none p-0">
      {items.map((t, i) => (
        <li key={i} className={`flex gap-2.5 border-b border-line py-1.5 last:border-0 ${code ? `break-all ${mono}` : "break-words"}`}>
          {numbered && (
            <span aria-hidden="true" className="grid size-5 flex-none place-items-center rounded-full bg-surface-hover text-(length:--text-xs) font-semibold">
              {i + 1}
            </span>
          )}
          <span className="min-w-0 flex-1">{t}</span>
        </li>
      ))}
    </ol>
  );
}

// Bekijk recept: the whole recipe, for Nightdog's recipes and the project's alike.
export function RecipeDialog({ r, project, onClose }: { r?: RecipeStatus; project: Project; onClose: () => void }) {
  const [failed, setFailed] = useState<string>();
  const d = r?.detail;
  return (
    <Dialog title={r ? `Recipe ${r.name}` : ""} isOpen={!!r} onClose={() => (setFailed(undefined), onClose())}>
      {r && d && (
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex items-center gap-2 text-(length:--text-sm) text-fg-2">
            {r.category}
            {r.file && (
              <>
                <Badge>Custom</Badge>
                <span className={mono}>{r.file}</span>
              </>
            )}
          </div>
          {d.steps.length > 0 && (
            <Section title="Steps">
              <Lines numbered items={d.steps} />
            </Section>
          )}
          {d.files.map((f) => (
            <Section key={f.path} title="File">
              <div className={`mb-1 text-(length:--text-sm) text-fg-2 ${mono}`}>{f.path}</div>
              <pre className={`m-0 max-h-64 overflow-auto rounded-(--radius-sm) bg-surface p-2.5 text-(length:--text-xs) leading-relaxed ${mono}`}>{f.text}</pre>
            </Section>
          ))}
          {d.append.length > 0 && (
            <Section title="Lines">
              <Lines items={d.append.map((a) => <><span className={mono}>{a.path}</span>: <span className={mono}>{a.lines.join(" ")}</span></>)} />
            </Section>
          )}
          {d.packages.length > 0 && (
            <Section title="Packages">
              <Lines code items={d.packages} />
            </Section>
          )}
          {d.commands.length > 0 && (
            <Section title="Commands">
              <Lines code items={d.commands} />
            </Section>
          )}
          {d.manual.length > 0 && (
            <Section title="Do it yourself">
              <Lines items={d.manual} />
            </Section>
          )}
          {failed && (
            <div role="alert" className="text-(length:--text-sm) text-error-fg">
              {failed}
            </div>
          )}
          <div className="flex justify-end gap-2">
            {r.file && <Button onPress={() => openFile(project.path, r.file!).catch((e) => setFailed(String(e)))}>Open in editor</Button>}
            <Button variant="primary" onPress={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// Installs one recipe, from Setup or next to the problem it solves (plan 0078). It reads the project itself and shows
// every change first; the key pins exactly those (decision 0067).
export function InstallDialog({ id, onClose }: { id: string; onClose: (changed: boolean) => void }) {
  const [load, setLoad] = useState<{ state: "loading" } | { state: "ready"; r: RecipeStatus } | { state: "error"; message: string }>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [steps, setSteps] = useState<InstallStep[]>();
  const fetch = () =>
    call<PackagesOverview | null>("packages.get").then(
      (d) => {
        const r = d?.recipes.find((x) => x.id === id);
        setLoad(r ? { state: "ready", r } : { state: "error", message: d ? `There is no recipe ${id}.` : "No project open." });
      },
      (e) => setLoad({ state: "error", message: (e as Error).message }),
    );
  useEffect(() => void fetch(), []);
  const r = load.state === "ready" ? load.r : undefined;
  const run = async (work: () => Promise<InstallStep[]>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      setSteps(await work());
    } catch (e) {
      setProblem((e as Error).message);
      await fetch(); // a stale plan shows its new steps
    } finally {
      setBusy(false);
    }
  };
  // Runs the failed exec steps again (Playwright's browser) and puts their outcome in place of the old ones.
  const retry = () => run(async () => [...steps!.filter((s) => !s.retry), ...(await call<InstallStep[]>("packages.retry", { id }))]);
  // install commands are [pm, add|install, ...flags, ...names]; names are bare, so the package manager takes the latest version
  const packages = r?.changes.flatMap((c) => (c.kind === "install" ? c.command.slice(2).filter((a) => !a.startsWith("-")) : [])) ?? [];
  const close = () => onClose(!!steps);
  return (
    <Dialog title={r ? `Install ${visible(r.name)}` : "Install"} isOpen isBusy={busy} onClose={close}>
      <div className="mt-3 flex flex-col gap-4">
        {load.state === "loading" ? (
          <PanelSkeleton rows={3} slow="Reading the project…" />
        ) : load.state === "error" ? (
          <PanelState error title="The recipe could not be read" text={load.message}>
            <Button onPress={() => (setLoad({ state: "loading" }), void fetch())}>Try again</Button>
          </PanelState>
        ) : steps ? (
          <ul aria-label="Result" className="m-0 list-none p-0">
            {steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2.5 border-b border-line py-2 last:border-0">
                <StepMark state={s.state} />
                <div className="min-w-0 flex-1">
                  <div className={s.label.includes("/") || s.label.includes(".") ? `break-all ${mono}` : undefined}>{s.label}</div>
                  <div className="text-(length:--text-sm) whitespace-pre-wrap text-fg-2">{s.detail}</div>
                  {s.retry && (
                    <Button className="mt-2" isDisabled={busy} onPress={() => void retry()}>
                      {busy ? "Running…" : "Try again"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : r!.installed ? (
          <PanelState title="Already in this project" text={`Found: ${r!.found}. When the site does not have it, deploy the project first.`} />
        ) : (
          <>
            {r!.file && (
              <p className="m-0">
                This recipe comes from the project (<span className={mono}>{r!.file}</span>), not from Nightdog.
              </p>
            )}
            <Section title="What it does">
              <Lines
                items={r!.changes.map((c, i) => (
                  <span key={i}>
                    <Change c={c} />
                    {/* the exact text the key pins, not the recipe template; one line per line */}
                    {(c.kind === "create" || c.kind === "append") && <pre className={pre}>{visible(c.kind === "create" ? c.text : c.lines.join("\n"))}</pre>}
                  </span>
                ))}
              />
            </Section>
            {packages.length > 0 && (
              <Section title="Packages">
                <Lines code items={packages.map((p) => `${p}@latest`)} />
                <p className="m-0 mt-1.5 text-(length:--text-sm) text-fg-2">Installing runs the install scripts of these packages.</p>
              </Section>
            )}
          </>
        )}
        {problem && <ErrorLine>{problem}</ErrorLine>}
        <div className="flex justify-end gap-2">
          {r && !r.installed && !steps ? (
            <>
              <Button isDisabled={busy} onPress={close}>
                Cancel
              </Button>
              <Button variant="primary" isDisabled={busy} onPress={() => void run(() => call<InstallStep[]>("packages.install", { id, key: r.key }))}>
                {busy ? "Installing…" : "Install"}
              </Button>
            </>
          ) : (
            <Button isDisabled={busy} onPress={close}>
              Close
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// Eigen recept toevoegen: writes a starter .nightdog/recipes/<naam>.json and opens it in the editor.
export function AddDialog({ project, onClose, onAdded }: { project: Project; onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [steps, setSteps] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const file = await call<string>("packages.add", { name, category, steps: steps.split("\n") });
      onAdded();
      await openFile(project.path, file);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Add custom recipe" isOpen isBusy={busy} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void submit())} className="mt-4 flex flex-col gap-3">
        <label className="block">
          <span className={label}>Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={`${field} h-(--size-input)`} />
        </label>
        <label className="block">
          <span className={label}>Category</span>
          <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Findability" className={`${field} h-(--size-input)`} />
        </label>
        <label className="block">
          <span className={label}>Steps, one per line</span>
          <textarea value={steps} onChange={(e) => setSteps(e.target.value)} rows={4} className={`${field} py-1.5`} />
        </label>
        {error && (
          <div role="alert" className="text-(length:--text-sm) text-error-fg">
            {error}
          </div>
        )}
        <div className="mt-2 flex justify-end gap-2">
          <Button onPress={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isDisabled={busy || !name.trim() || !category.trim()}>
            {busy ? "Creating…" : "Add"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Change({ c }: { c: RecipeChange }) {
  if (c.kind === "create") return <>Creates <span className={mono}>{c.path}</span></>;
  if (c.kind === "keep") return <><span className={mono}>{c.path}</span> already exists and stays as it is</>;
  if (c.kind === "append") return <>Adds to <span className={mono}>{c.path}</span>:</>;
  if (c.kind === "script") return <>Script <span className={mono}>{c.name}</span> in <span className={mono}>package.json</span></>;
  if (c.kind === "install" || c.kind === "exec") return <>Runs: <span className={mono}>{c.command.join(" ")}</span></>;
  return <>Do it yourself: {visible(c.text)}</>;
}

function StepMark({ state }: { state: InstallStep["state"] }) {
  return (
    <span className="mt-0.5 flex-none">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" strokeWidth="1.6" className={state === "done" ? "stroke-live-fg" : state === "error" ? "stroke-error-fg" : state === "manual" ? "stroke-warning-fg" : "stroke-fg-3"}>
        {state === "done" ? <path d="m3.5 8.5 3 3 6-7" /> : state === "error" ? <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /> : state === "manual" ? <path d="M8 4v5M8 11.5v.5" /> : <path d="M4 8h8" />}
      </svg>
      <span className="sr-only">{{ done: "done", error: "failed", manual: "do it yourself", skipped: "skipped" }[state]}</span>
    </span>
  );
}
