import type { PackagesOverview, VisitorsOverview, VisitorsSite } from "@nightdog/protocol";
import { Button, Dialog, ErrorLine } from "@nightdog/ui";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { openUrl } from "./editor.ts";
import { InstallDialog } from "./Recipes.tsx";
import { call } from "./sidecar.ts";
import { agentLine, copyText } from "./Tasks.tsx";
import { addressOf, layoutPrompt, setupStep, siteText, type SetupStep } from "./visitorsSetup.ts";

const mono = "font-(family-name:--font-mono)";
const field = "h-(--size-button) min-w-0 flex-1 rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ORDER: SetupStep[] = ["account", "key", "script", "visit", "done"];

function Step({ n, title, state, children }: { n: number; title: string; state: "done" | "now" | "later"; children?: ReactNode }) {
  return (
    <li aria-current={state === "now" ? "step" : undefined} className="flex gap-3.5 border-t border-line py-3.5 first:border-0">
      <span className="grid size-6 flex-none place-items-center rounded-full bg-surface-hover text-(length:--text-sm) font-semibold">
        {state === "done" ? (
          <svg role="img" aria-label="Done" width="14" height="14" viewBox="0 0 16 16" fill="none" strokeWidth="1.8" className="stroke-live-fg">
            <path d="m3.5 8.5 3 3 6-7" />
          </svg>
        ) : (
          <span aria-hidden="true">{n}</span>
        )}
      </span>
      <div className={`min-w-0 flex-1 ${state === "later" ? "text-fg-2" : ""}`}>
        <div className="leading-6 font-semibold">{title}</div>
        {children}
      </div>
    </li>
  );
}
const Detail = ({ children, code }: { children: ReactNode; code?: boolean }) => <div className={`text-(length:--text-sm) break-words text-fg-2 ${code ? mono : ""}`}>{children}</div>;

// Set up GoatCounter (plan 0082): account, key, script and first visit. Each step is read from the project, so closing loses nothing.
export function VisitorsSetup({ data, keyMissing, address, onAddress, onConnect, onRefresh, onClose }: { data: VisitorsOverview; keyMissing: boolean; address?: string; onAddress: (url?: string) => void; onConnect: (url: string, key: string) => Promise<void>; onRefresh: () => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [recipe, setRecipe] = useState<{ file: string; installed: boolean }>();
  const [installing, setInstalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [site, setSite] = useState<VisitorsSite>();

  const step = setupStep(data, keyMissing, address);
  const url = data.config?.provider === "goatcounter" ? data.config.url : address;
  const stateOf = (s: SetupStep) => (ORDER.indexOf(s) < ORDER.indexOf(step) ? "done" : s === step ? "now" : "later");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  const readRecipe = async () => {
    const r = (await call<PackagesOverview | null>("packages.get"))?.recipes.find((x) => x.id === "goatcounter");
    if (r) setRecipe({ file: r.detail.files[0].path, installed: r.installed });
  };
  const readSite = async () => setSite(await call<VisitorsSite>("visitors.site"));
  useEffect(() => void (step === "script" && run(readRecipe)), [step]);
  useEffect(() => void (step === "visit" && run(readSite)), [step]);
  const check = () => run(async () => (await onRefresh(), step === "visit" && (await readSite())));
  const open = (to: string) => void openUrl(to).catch((e) => setProblem(message(e)));

  // The recipe's own window shows every change before it is made (decision 0067).
  if (installing) return <InstallDialog id="goatcounter" onClose={() => (setInstalling(false), void run(async () => (await readRecipe(), await onRefresh())))} />;

  const saveName = (e: FormEvent) => {
    e.preventDefault();
    const next = addressOf(name);
    setProblem(next ? undefined : "Use the account name from the address of your GoatCounter: letters, numbers and dashes.");
    if (next) onAddress(next);
  };
  const saveKey = (e: FormEvent) => (e.preventDefault(), void run(async () => (await onConnect(url!, key), setKey(""))));
  const failed = problem ?? (step === "key" ? undefined : data.error); // the numbers could not be read again
  const error = failed && <ErrorLine className="mt-2">{failed}</ErrorLine>;
  const buttons = "mt-2.5 flex flex-wrap gap-2";

  return (
    <Dialog title="Set up GoatCounter" isOpen isBusy={busy} onClose={onClose}>
      <ol className="m-0 mt-2 list-none p-0">
        <Step n={1} title="Account" state={stateOf("account")}>
          {step === "account" ? (
            <form onSubmit={saveName}>
              <Detail>Make a free account at GoatCounter and fill in the name you chose there.</Detail>
              <div className="mt-2 flex items-center gap-2">
                <input aria-label="Account name" autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="my-shop" spellCheck={false} autoCapitalize="off" autoComplete="off" className={`${field} ${mono}`} />
                <span className={`text-(length:--text-sm) text-fg-2 ${mono}`}>.goatcounter.com</span>
              </div>
              {error}
              <div className={buttons}>
                <Button onPress={() => open("https://www.goatcounter.com/signup")}>Create an account</Button>
                <Button type="submit" variant="primary">
                  Continue
                </Button>
              </div>
            </form>
          ) : (
            <Detail code>{url!.replace("https://", "")}</Detail>
          )}
        </Step>
        <Step n={2} title="API key" state={stateOf("key")}>
          {step === "key" ? (
            <form onSubmit={saveKey}>
              <Detail>Make a key with only the permission Read statistics.</Detail>
              <div className="mt-2 flex">
                <input aria-label="API key" autoFocus required type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" className={field} />
              </div>
              {error}
              <div className={buttons}>
                <Button onPress={() => open(`${url}/user/api`)}>Open the API page</Button>
                <Button type="submit" variant="primary" isDisabled={busy}>
                  {busy ? "Checking…" : "Check and save"}
                </Button>
                {data.config?.provider !== "goatcounter" && (
                  <Button variant="ghost" isDisabled={busy} onPress={() => (setProblem(undefined), setName(""), onAddress(undefined))}>
                    Other account
                  </Button>
                )}
              </div>
            </form>
          ) : (
            stateOf("key") === "done" && <Detail>Works, saved in the keychain</Detail>
          )}
        </Step>
        <Step n={3} title="Script" state={stateOf("script")}>
          {step === "script" && (
            <>
              <Detail>{!recipe ? (busy ? "Reading the project…" : "") : recipe.installed ? <><span className={mono}>{recipe.file}</span> is in your project. Your agent puts it in the root layout.</> : <>Adds <span className={mono}>{recipe.file}</span> with your address filled in.</>}</Detail>
              {error}
              <div className={buttons}>
                {!recipe && !busy && <Button onPress={() => void run(readRecipe)}>Try again</Button>}
                {recipe && !recipe.installed && (
                  <Button variant="primary" onPress={() => setInstalling(true)}>
                    Install
                  </Button>
                )}
                {recipe?.installed && (
                  <>
                    <Button variant="primary" onPress={() => copyText(agentLine("Put GoatCounter in the root layout", layoutPrompt(recipe.file, url!))).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), (e) => setProblem(message(e)))}>
                      {copied ? "Copied" : "Copy for your agent"}
                    </Button>
                    <Button isDisabled={busy} onPress={() => void check()}>
                      {busy ? "Checking…" : "Check again"}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
          {stateOf("script") === "done" && <Detail>In your code</Detail>}
        </Step>
        <Step n={4} title="First visit" state={stateOf("visit")}>
          {step === "visit" && (
            <>
              <Detail>{site ? siteText(site) : busy ? "Reading your site…" : ""}</Detail>
              {error}
              <div className={buttons}>
                {site?.site && <Button onPress={() => open(site.site!)}>Open site</Button>}
                <Button variant="primary" isDisabled={busy} onPress={() => void check()}>
                  {busy ? "Checking…" : "Check again"}
                </Button>
              </div>
            </>
          )}
          {step === "done" && (
            <Detail>
              {data.stats!.visitors.toLocaleString("en-GB")} {data.stats!.visitors === 1 ? "visit" : "visits"} in the last {data.stats!.days} days
            </Detail>
          )}
        </Step>
      </ol>
      <div className="mt-1 flex justify-end border-t border-line pt-3.5">
        <Button variant={step === "done" ? "primary" : undefined} isDisabled={busy} onPress={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
