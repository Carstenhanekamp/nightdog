import type { CloneResult, GitHubStatus, Repo, RepoPage, SignInResult, SignInStep } from "@nightdog/protocol";
import { Button, MenuButton, Segmented } from "@nightdog/ui";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { State } from "./App.tsx";
import { loadSettings, saveSettings } from "./appSettings.ts";
import { openUrl } from "./editor.ts";
import { ago } from "./Git.tsx";
import { loadRecent } from "./recent.ts";
import { mergeRepos, repoKey, repoLine, searchRepos, shortPath } from "./repos.ts";
import { call, on } from "./sidecar.ts";

// Step Project of the onboarding, and *Add project…* (plan 0086, canvas "Nightdog: project kiezen van GitHub"):
// a repository from GitHub, a folder on this computer, or a URL.

export const files = (n: number) => `${n.toLocaleString("en-GB")} ${n === 1 ? "file" : "files"}`;
const mono = "font-(family-name:--font-mono)";
const field = "h-(--size-input) w-full min-w-0 rounded-(--radius-sm) border border-line bg-bg px-2.5 text-(length:--text-ui) outline-none focus:ring-2 focus:ring-accent-4";
const label = "mb-1.5 block text-(length:--text-ui) font-medium";
const small = "text-(length:--text-sm)";

const Icon = ({ d, size = 15, width = 1.6 }: { d: ReactNode; size?: number; width?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
    {d}
  </svg>
);
export const check = <Icon size={13} width={2} d={<path d="m5 10.5 3.2 3L15 6.5" />} />;
const lock = <Icon size={13} d={<><rect x="4.5" y="9" width="11" height="7.5" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></>} />;
const folderIcon = <Icon d={<path d="M2.5 6A1.5 1.5 0 0 1 4 4.5h3.2l1.8 2h7A1.5 1.5 0 0 1 17.5 8v6.5A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5Z" />} />;
const GitHubMark = ({ size }: { size: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" className="shrink-0">
    <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
  </svg>
);

export function Card({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <section className="rounded-(--radius-sidebar) bg-surface p-2">
      <div className="px-4.5 pt-4.5 pb-3.5">
        <h1 className="m-0 text-xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 mb-0 text-fg-2">{text}</p>
      </div>
      <div className="flex flex-col gap-4 rounded-(--radius-panel) border border-line bg-bg p-5">{children}</div>
    </section>
  );
}

type Source = "github" | "folder" | "url" | "site";
// The sign-in in progress. again: the URL to clone once it is done.
type Auth = ({ state: "starting" } | SignInStep | { state: "expired" } | { state: "failed"; message: string }) & { again?: string };
// One clone at a time. key: the row of the list, or "url".
type Clone = { key: string; percent?: number; result?: Exclude<CloneResult, { state: "done" | "cancelled" }> };
type List = { state: "loading" | "error" } | { state: "ready"; repos: Repo[]; more: boolean; failed: string[] };

const message = (e: unknown) => (e as Error).message;

export function ProjectStep({ state, picked, onOpen }: { state: State; picked: boolean; onOpen: (path: string) => Promise<void> }) {
  const [source, setSource] = useState<Source>("github");
  const [choosing, setChoosing] = useState(!picked); // false: what was found is on the screen
  const [status, setStatus] = useState<GitHubStatus>(); // undefined: looking
  const [list, setList] = useState<List>({ state: "loading" });
  const [auth, setAuth] = useState<Auth>();
  const [fresh, setFresh] = useState(false); // signed in just now
  const [cloning, setCloning] = useState<Clone>();
  const [url, setUrl] = useState("");
  const [saved, setSaved] = useState(() => loadSettings().projectsDir);
  const [base, setBase] = useState<{ path: string; home: string }>();
  const parent = saved ?? base?.path;

  // An answer that comes after a newer question, or after this step is gone, is dropped.
  const looking = useRef(0);
  const signing = useRef(0);
  const clone = useRef<string>(undefined);
  const nextId = useRef(0);

  async function look(dir = parent) {
    const mine = ++looking.current;
    setStatus(undefined);
    setList({ state: "loading" });
    const s = await call<GitHubStatus>("github.status").catch((): GitHubStatus => ({ state: "offline" }));
    if (mine !== looking.current) return;
    setStatus(s);
    if (s.state !== "ready" || !s.accounts.some((a) => a.ok)) return setList({ state: "ready", repos: [], more: false, failed: [] });
    const recent = loadRecent().map((r) => r.path);
    let repos: Repo[] = [];
    const failed = new Set<string>();
    for (let page = 1, more = true; more; page++) {
      const answer = await call<RepoPage>("github.repos", { page, parent: dir, recent }).catch(() => undefined);
      if (mine !== looking.current) return;
      if (!answer) return page === 1 ? setList({ state: "error" }) : setList({ state: "ready", repos, more: false, failed: [...failed] });
      more = answer.more;
      repos = [...repos, ...answer.repos];
      answer.failed.forEach((a) => failed.add(a));
      setList({ state: "ready", repos, more, failed: [...failed] });
    }
  }

  useEffect(() => {
    call<{ path: string; home: string }>("projects.dir").then(setBase, () => {});
    void look();
    const offs = [
      on<{ id: string; percent: number }>("clone.progress", (p) => p.id === clone.current && setCloning((c) => c && { ...c, percent: p.percent })),
      on<SignInStep>("github.signIn", (step) => {
        if (!signing.current) return;
        setAuth((a) => a && { ...step, again: a.again });
        if (step.state === "code" && step.copied) void openUrl(step.url).catch(() => {});
      }),
    ];
    return () => {
      offs.forEach((off) => off());
      looking.current++;
      if (signing.current) void call("github.cancel");
      signing.current = 0;
      if (clone.current) void call("project.cancelClone", { id: clone.current });
      clone.current = undefined;
    };
  }, []);

  async function signIn(again?: string) {
    const mine = (signing.current = ++nextId.current);
    setAuth({ state: "starting", again });
    const result = await call<SignInResult>("github.signIn").catch((e): SignInResult => ({ state: "failed", message: message(e) }));
    if (signing.current !== mine) return;
    signing.current = 0;
    if (result.state === "expired" || result.state === "failed") return setAuth({ ...result, again });
    setAuth(undefined);
    if (result.state !== "done") return;
    setFresh(true);
    void look();
    if (again) void start("url", again);
  }
  const cancelSignIn = () => {
    if (signing.current) void call("github.cancel");
    signing.current = 0;
    setAuth(undefined);
  };

  async function start(key: string, address: string, account?: string) {
    const id = (clone.current = String(++nextId.current));
    setCloning({ key, percent: 0 });
    const result = await call<CloneResult>("project.clone", { id, url: address, parent, account }).catch((e): CloneResult => ({ state: "failed", message: message(e) }));
    if (clone.current !== id) return;
    clone.current = undefined;
    if (result.state === "done") return setCloning(undefined), openIt(result.path);
    setCloning(result.state === "cancelled" ? undefined : { key, result });
  }
  const stop = () => {
    if (clone.current) void call("project.cancelClone", { id: clone.current });
  };

  const openIt = (path: string) => (setChoosing(false), void onOpen(path));
  const pickFolder = async () => {
    const path = await open({ directory: true, title: "Open project", defaultPath: saved });
    if (typeof path === "string") openIt(path);
  };
  const changeParent = async () => {
    const path = await open({ directory: true, title: "Choose projects folder", defaultPath: saved });
    if (typeof path !== "string") return;
    saveSettings({ ...loadSettings(), projectsDir: path });
    setSaved(path);
    void look(path); // other folders are on this computer now
  };

  const found = !choosing && picked && state.status !== "none";
  const accounts = status?.state === "ready" ? status.accounts : [];
  const signedIn = accounts.length > 0;
  const [only, setOnly] = useState<string>();
  const shown = only && accounts.some((a) => a.login === only) ? only : undefined;
  const busy = cloning && !cloning.result;

  const where = (
    <div className="flex items-center gap-2 text-fg-2">
      {folderIcon}
      <span className="shrink-0">Saved in</span>
      <span title={parent} className={`min-w-0 truncate ${small} ${mono} text-fg`}>
        {parent && shortPath(parent, base?.home)}
      </span>
      <Button variant="ghost" className="-mr-3 ml-auto" isDisabled={!!busy} onPress={() => void changeParent()}>
        Change…
      </Button>
    </div>
  );

  return (
    <Card title="Add project" text="Choose the web app you want to work on.">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <Segmented
          label="Source"
          value={source}
          onChange={(s) => (cancelSignIn(), setSource(s), setChoosing(true))}
          options={[
            { id: "github", label: "GitHub" },
            { id: "folder", label: "Folder" },
            { id: "url", label: "URL" },
            { id: "site", label: "Live site" },
          ]}
        />
        {source === "github" && signedIn && !auth && !found && (
          <MenuButton
            label="GitHub account"
            items={[
              ...(accounts.length > 1 ? [{ id: "all", text: "All accounts", content: <MenuRow text="All accounts" on={!shown} /> }] : []),
              ...accounts.map((a) => ({ id: `account:${a.login}`, text: a.login, content: <MenuRow text={a.login} on={accounts.length === 1 || shown === a.login} /> })),
              { id: "add", text: "Add account…", separated: true },
            ]}
            onAction={(id) => (id === "add" ? void signIn() : setOnly(id === "all" || accounts.length === 1 ? undefined : id.slice("account:".length)))}
          >
            <GitHubMark size={14} />
            <span className="truncate">{shown ?? (accounts.length > 1 ? `${accounts.length} accounts` : accounts[0].login)}</span>
            <Icon size={13} width={1.8} d={<path d="m6 8 4 4 4-4" />} />
          </MenuButton>
        )}
      </div>
      {auth ? (
        <SignIn auth={auth} onRetry={() => void signIn(auth.again)} onCancel={cancelSignIn} />
      ) : found ? (
        <>
          <Found state={state} />
          <div className="flex items-center gap-2 text-fg-2">
            {folderIcon}
            <span className={`min-w-0 truncate ${small} ${mono} text-fg`}>{shortPath(state.status === "ready" ? state.project.path : state.path, base?.home)}</span>
            <Button variant="ghost" className="-mr-3 ml-auto" onPress={() => (setChoosing(true), source === "github" && void look())}>
              Choose another
            </Button>
          </div>
        </>
      ) : source === "folder" ? (
        <div>
          <span className={label}>Folder</span>
          <div className="flex gap-2">
            <input readOnly aria-label="Folder" value="" placeholder="No folder chosen yet" className={`${field} ${mono}`} />
            <Button onPress={() => void pickFolder()}>Choose…</Button>
          </div>
        </div>
      ) : source === "site" ? (
        <>
          <SiteForm blocked={!parent} onAdd={(address) => call<string>("project.addSite", { address, parent }).then(openIt)} />
          {where}
        </>
      ) : source === "url" ? (
        <>
          <UrlForm url={url} onUrl={(v) => (setUrl(v), !busy && setCloning(undefined))} clone={cloning?.key === "url" ? cloning : undefined} blocked={!!busy || !parent} onClone={() => void start("url", url)} onStop={stop} onSignIn={() => void signIn(url)} />
          {where}
        </>
      ) : !status || (signedIn && list.state === "loading") ? (
        <Looking />
      ) : status.state === "offline" || list.state === "error" ? (
        <Center title="GitHub is not reachable" text="Check your internet connection. A folder on this computer still opens." alert>
          <Button variant="primary" onPress={() => void look()}>
            Try again
          </Button>
          <Button onPress={() => void pickFolder()}>Open folder</Button>
        </Center>
      ) : status.state === "old" ? (
        <Center title={`GitHub CLI ${status.version} is too old`} text="Update it to 2.40 or newer. Then try again." alert>
          <Button variant="primary" onPress={() => void look()}>
            Try again
          </Button>
          <Button onPress={() => setSource("url")}>Use a URL instead</Button>
        </Center>
      ) : !signedIn ? (
        <Center
          icon
          title="Pick from your repositories"
          text="You sign in once, in your browser. GitHub keeps the sign-in on this computer; Nightdog never sees your password."
          note="GitHub shows the name “GitHub CLI”. That is GitHub’s own free tool; Nightdog installs it if it is missing."
        >
          <Button variant="primary" onPress={() => void signIn()}>
            Continue with GitHub
          </Button>
        </Center>
      ) : (
        list.state === "ready" && (
          <div>
            <RepoList
              rows={mergeRepos(list.repos, accounts, shown)}
              accounts={accounts.length}
              more={list.more}
              out={accounts.filter((a) => !a.ok && (!shown || shown === a.login)).map((a) => a.login)}
              failed={list.failed}
              clone={cloning}
              ready={!!parent}
              onClone={(r) => void start(repoKey(r), `https://github.com/${r.owner}/${r.name}.git`, r.account)}
              onStop={stop}
              onOpen={openIt}
              onSignIn={() => void signIn()}
              onRetry={() => void look()}
              onUrl={() => setSource("url")}
            />
            <div className="pt-3">{where}</div>
            {fresh && accounts.some((a) => a.plain) && <p className={`mt-2 mb-0 ${small} text-fg-2`}>This computer has no keychain, so GitHub CLI keeps the sign-in in a file.</p>}
          </div>
        )
      )}
    </Card>
  );
}

// A site that is online already, without its code: Nightdog makes a folder with only the address.
function SiteForm({ blocked, onAdd }: { blocked: boolean; onAdd: (address: string) => Promise<void> }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const add = async () => {
    setBusy(true);
    setFailed(undefined);
    await onAdd(address).catch((e) => setFailed(message(e)));
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), void add())}>
      <label className={label} htmlFor="site-address">
        Address of the site
      </label>
      <div className="flex gap-2">
        <input id="site-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="example.com" autoComplete="off" spellCheck={false} className={`${field} ${mono}`} />
        <Button type="submit" variant="primary" isDisabled={blocked || busy || !address.trim()}>
          Add
        </Button>
      </div>
      {failed && (
        <p role="alert" className={`mt-2 mb-0 ${small} text-error-fg`}>
          {failed}
        </p>
      )}
    </form>
  );
}

const MenuRow = ({ text, on }: { text: string; on: boolean }) => (
  <>
    <span className="min-w-0 flex-1 truncate">{text}</span>
    {on && check}
  </>
);

// The panel keeps the height of the list, so nothing jumps between the states.
function Center({ title, text, note, icon, alert, children }: { title: string; text?: string; note?: string; icon?: boolean; alert?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-h-[366px] flex-col items-center justify-center gap-3.5 px-6 pb-7 text-center">
      {icon && (
        <span className="grid size-11 place-items-center rounded-(--radius-card) bg-surface-hover">
          <GitHubMark size={22} />
        </span>
      )}
      <div className="flex flex-col gap-1">
        <h2 role={alert ? "alert" : undefined} className="m-0 text-(length:--text-md) font-semibold">
          {title}
        </h2>
        {text && <p className="m-0 max-w-[380px] text-pretty text-fg-2">{text}</p>}
      </div>
      {children && <div className="flex gap-2">{children}</div>}
      {note && <p className={`m-0 max-w-[380px] text-pretty ${small} text-fg-3`}>{note}</p>}
    </div>
  );
}

function Looking() {
  return (
    <div role="status" aria-label="Looking at GitHub" className="h-[366px] overflow-hidden">
      <div className="mb-3 h-7 animate-pulse rounded-(--radius-sm) bg-surface" />
      {[92, 120, 76, 104, 84, 110].map((w) => (
        <div key={w} aria-hidden="true" className="flex h-12 items-center border-t border-line">
          <div className="flex flex-1 flex-col gap-[7px]">
            <div className="h-[9px] animate-pulse rounded-full bg-surface-hover" style={{ width: w }} />
            <div className="h-[7px] animate-pulse rounded-full bg-surface" style={{ width: w + 70 }} />
          </div>
          <div className="h-7 w-[60px] animate-pulse rounded-full bg-surface" />
        </div>
      ))}
    </div>
  );
}

function SignIn({ auth, onRetry, onCancel }: { auth: Auth; onRetry: () => void; onCancel: () => void }) {
  const [copied, setCopied] = useState(false);
  if (auth.state === "starting" || auth.state === "installing")
    return (
      <div role="status">
        <Center title={auth.state === "starting" ? "Opening GitHub…" : "Installing GitHub CLI…"} text={auth.state === "installing" ? "Your browser opens when this is done." : undefined}>
          <Button autoFocus onPress={onCancel}>
            Cancel
          </Button>
        </Center>
      </div>
    );
  if (auth.state !== "code")
    return (
      <Center alert title={auth.state === "expired" ? "This code has expired" : "Signing in did not work"} text={auth.state === "expired" ? "A code works for 15 minutes." : auth.message}>
        <Button autoFocus variant="primary" onPress={onRetry}>
          {auth.state === "expired" ? "Get a new code" : "Try again"}
        </Button>
        <Button variant="ghost" onPress={onCancel}>
          Cancel
        </Button>
      </Center>
    );
  const done = auth.copied || copied;
  const openIt = () => void openUrl(auth.url).catch(() => {});
  return (
    <div className="flex min-h-[366px] flex-col items-center justify-center gap-3.5 px-6 pb-7 text-center">
      <h2 className="m-0 text-(length:--text-md) font-semibold">Paste this code on GitHub</h2>
      <div className={`rounded-(--radius-card) bg-surface px-5.5 py-4 text-(length:--text-stat) leading-none font-semibold tracking-[0.06em] select-all ${mono}`}>{auth.code}</div>
      {done && (
        <div role="status" className="flex items-center gap-1.5 text-live-fg">
          {check}
          Copied. Your browser is open.
        </div>
      )}
      <div className="flex gap-2">
        {done ? (
          <Button autoFocus onPress={openIt}>
            Open browser again
          </Button>
        ) : (
          <Button autoFocus variant="primary" onPress={() => void navigator.clipboard.writeText(auth.code).then(() => setCopied(true), () => {}).finally(openIt)}>
            Copy code and open GitHub
          </Button>
        )}
        <Button variant="ghost" onPress={onCancel}>
          Cancel
        </Button>
      </div>
      <p className={`m-0 ${small} text-fg-3`}>Waiting for GitHub. This page continues by itself.</p>
    </div>
  );
}

function Progress({ percent }: { percent: number }) {
  return (
    <div className="flex items-center gap-2.5">
      <div role="progressbar" aria-label="Cloning" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1 flex-1 overflow-hidden rounded-full bg-surface-hover">
        <div className="h-full rounded-full bg-fg" style={{ width: `${percent}%` }} />
      </div>
      <span className={`w-8 text-right ${small} text-fg-2 tabular-nums`}>{percent}%</span>
    </div>
  );
}

const names = (accounts: string[]) => (accounts.length === 1 ? accounts[0] : "Your accounts");
const cannot = (accounts: string[]) => `${names(accounts)} cannot open this repository`;

interface RepoListProps {
  rows: Repo[];
  accounts: number;
  more: boolean;
  out: string[]; // accounts that are signed out
  failed: string[]; // accounts whose list did not come
  clone?: Clone;
  ready: boolean;
  onClone: (r: Repo) => void;
  onStop: () => void;
  onOpen: (path: string) => void;
  onSignIn: () => void;
  onRetry: () => void;
  onUrl: () => void;
}

function RepoList({ rows, accounts, more, out, failed, clone, ready, onClone, onStop, onOpen, onSignIn, onRetry, onUrl }: RepoListProps) {
  const [query, setQuery] = useState("");
  const [now] = useState(Date.now);
  const shown = searchRepos(rows, query);
  const busy = clone && !clone.result;
  const line = "flex min-h-12 items-center gap-3 border-t border-line py-1";
  return (
    <>
      <label className="relative mb-3 block">
        <span className="absolute top-[6.5px] left-[9px] text-fg-3">
          <Icon d={<><circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 4 4" /></>} />
        </span>
        <input type="search" aria-label="Search repositories" placeholder="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" className={`${field} pl-8`} />
      </label>
      <ul aria-label="Repositories" aria-busy={more} className="m-0 -mr-1 h-[274px] list-none overflow-y-auto border-b border-line p-0 pr-1 [scrollbar-width:thin]">
        {!query &&
          [...out.map((a) => ({ a, title: `${a} is signed out`, action: "Sign in again", run: onSignIn })), ...failed.map((a) => ({ a, title: `${a} could not be read`, action: "Try again", run: onRetry }))].map((x) => (
            <li key={x.title} className={line}>
              <div role="alert" className="min-w-0 flex-1">
                <div className="truncate font-semibold">{x.title}</div>
                <div className={`${small} text-fg-2`}>Its repositories are not in this list.</div>
              </div>
              <Button variant="primary" onPress={x.run}>
                {x.action}
              </Button>
            </li>
          ))}
        {shown.map((r) => {
          const mine = clone?.key === repoKey(r) ? clone : undefined;
          const running = mine && !mine.result;
          return (
            <li key={repoKey(r)} className={`${line} ${busy && !running ? "opacity-50" : ""}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-semibold">{r.name}</span>
                  {r.private && (
                    <span role="img" aria-label="Private" className="text-fg-3">
                      {lock}
                    </span>
                  )}
                </div>
                {running ? (
                  <div className="pt-1">
                    <Progress percent={mine.percent ?? 0} />
                  </div>
                ) : mine?.result ? (
                  <div role="alert" className={`${small} text-error-fg`}>
                    {mine.result.state === "failed" ? mine.result.message : `${cannot([r.account])}.`}
                  </div>
                ) : (
                  <div className={`truncate ${small} text-fg-2`}>{repoLine(r, accounts, ago(r.pushedAt ?? now, now))}</div>
                )}
              </div>
              {/* One button that changes, so the keyboard stays where it is. */}
              <Button
                variant={running ? "ghost" : "secondary"}
                aria-label={`${running ? "Cancel" : r.path ? "Open" : "Clone"} ${r.owner}/${r.name}`}
                isDisabled={(!!busy && !running) || !ready}
                onPress={() => (running ? onStop() : r.path ? onOpen(r.path) : onClone(r))}
              >
                {running ? "Cancel" : r.path ? "Open" : "Clone"}
              </Button>
            </li>
          );
        })}
        {!shown.length && !more && (query || (!out.length && !failed.length)) && (
          <li className="flex h-full flex-col items-center justify-center gap-3 border-t border-line text-center">
            <div className="flex flex-col gap-1">
              <span className="font-semibold">{query ? `No repository called “${query}”` : "No repositories yet"}</span>
              <span className="max-w-[350px] text-pretty text-fg-2">Is it from an organisation? An owner may have to approve GitHub CLI there first.</span>
            </div>
            <Button onPress={onUrl}>Use a URL instead</Button>
          </li>
        )}
      </ul>
    </>
  );
}

function UrlForm({ url, onUrl, clone, blocked, onClone, onStop, onSignIn }: { url: string; onUrl: (v: string) => void; clone?: Clone; blocked: boolean; onClone: () => void; onStop: () => void; onSignIn: () => void }) {
  const running = clone && !clone.result;
  const result = clone?.result;
  const [copied, setCopied] = useState(false);
  const again = (
    <Button isDisabled={blocked} onPress={onClone}>
      Try again
    </Button>
  );
  return (
    <div className="flex flex-col gap-3.5">
      <form onSubmit={(e) => (e.preventDefault(), url.trim() && !blocked && onClone())}>
        <label htmlFor="repository-url" className={label}>
          Repository URL
        </label>
        <div className="flex gap-2">
          <input id="repository-url" value={url} readOnly={running} onChange={(e) => onUrl(e.target.value)} placeholder="github.com/owner/repository" spellCheck={false} autoCapitalize="off" autoCorrect="off" className={`${field} ${mono}`} />
          <Button isDisabled={!running && (blocked || !url.trim())} onPress={() => (running ? onStop() : onClone())}>
            {running ? "Cancel" : "Clone"}
          </Button>
        </div>
      </form>
      {running && <Progress percent={clone.percent ?? 0} />}
      {result?.state === "failed" && (
        <div role="alert" className="text-error-fg">
          {result.message}
        </div>
      )}
      {result?.state === "signin" && (
        <Notice title="Is this repository private?" text="GitHub does not show it without signing in. Sign in and the clone starts by itself. If it still fails, check the address.">
          <Button variant="primary" onPress={onSignIn}>
            Continue with GitHub
          </Button>
        </Notice>
      )}
      {result?.state === "account" && (
        <Notice title={cannot(result.accounts)} text={`The address is wrong, or the repository is private and ${result.accounts.length === 1 ? "this account has" : "they have"} no access. Its owner can add you on GitHub.`}>
          {again}
        </Notice>
      )}
      {result?.state === "host" && (
        <Notice title="Git on this computer cannot open this repository" text={result.command ? "Is it private? Run this once in your terminal and sign in when it asks. Then try again." : "Is it private? Clone it once in your terminal and sign in when it asks. Then try again."}>
          {result.command && (
            <div className="flex w-full items-center gap-2 rounded-lg border border-line bg-bg py-1.5 pr-1.5 pl-3">
              <code className={`min-w-0 flex-1 break-words select-text ${small} ${mono}`}>{result.command}</code>
              <Button aria-label="Copy command" onPress={() => void navigator.clipboard.writeText(result.command!).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)), () => {})}>
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          )}
          {again}
        </Notice>
      )}
    </div>
  );
}

const Notice = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="flex flex-col items-start gap-3 rounded-(--radius-card) bg-surface px-4 py-3.5">
    <div role="alert">
      <div className="font-semibold break-words">{title}</div>
      <div className="text-pretty text-fg-2">{text}</div>
    </div>
    {children}
  </div>
);

function Found({ state }: { state: Exclude<State, { status: "none" }> }) {
  if (state.status === "loading") return <div role="status" className="rounded-(--radius-card) bg-surface px-4 py-3.5 text-fg-2">Reading project…</div>;
  if (state.status === "error")
    return (
      <div role="alert" className="rounded-(--radius-card) bg-surface px-4 py-3.5 text-error-fg">
        {state.message}
      </div>
    );
  const p = state.project;
  const rows: [string, string][] = [
    [p.name, files(p.fileCount)],
    ...(p.framework === "nextjs" ? ([["Next.js", "found in package.json"]] as [string, string][]) : []),
    ...(p.payload ? ([["Payload", "found in package.json"]] as [string, string][]) : []),
  ];
  return (
    <ul className="m-0 flex list-none flex-col gap-2.5 rounded-(--radius-card) bg-surface px-4 py-3.5">
      {rows.map(([a, b], i) => (
        <li key={a} className="flex items-center gap-2.5">
          <span className="text-live-fg">{check}</span>
          <span className={i === 0 ? "font-semibold" : ""}>{a}</span>
          <span className="ml-auto text-fg-2">{b}</span>
        </li>
      ))}
    </ul>
  );
}
