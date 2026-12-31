import { baseRef, cachedRun, changedFiles, cloneProject, createBranch, defaultProjectsDir, fetchedAt, getLatest, GhMissing, ghRun, GIT_PERIODS, installScanner, liveNet, liveWeb, localRepos, readBranchDiff, readCiLog, readCommitDiff, readCommitFiles, readGit, readGitHubStatus, readGitOverview, readRepos, readSwitch, SCANNERS, scannerPath, secretOf, signInGitHub, switchBranch, testKey, updateFolder } from "@nightdog/adapters";
import { addNote, buildIssues, fileOf, findApps, groupKeys, groupPackages, inboxKey, isInside, newMemoryFile, noteOf, readConfig, readGitUser, readIgnored, readMemory, readProject, setIgnored, withIgnored, withLoad, writeJson, writeText } from "@nightdog/core";
import { cacheDir, ProjectIndex } from "@nightdog/index";
import { addEnvironment, applyStaging, deployToStaging, finishMove, markMoveStep, moveDns, planStaging, readHosting, readHosts, readMove, removeEnvironment, startMove, stopMove } from "@nightdog/mcp";
import { createDraft, readTemplates } from "@nightdog/mcp";
import { addSite, checkOutside, checkWatch, confirmWatch, readWatch, stopWatch, writePlugin } from "@nightdog/mcp";
import { contentTargets, deleteRecord, duplicateRecord, findLive, linkLive, listMediaOf, readChoicesOf, readContent, readMediaOf, readRecord, readRecords, readSample, readVersions, restoreRecordVersion, saveRecord, uploadMedia } from "@nightdog/mcp";
import { createContentFile, readContentFile, readContentFiles, saveContentFile } from "@nightdog/mcp";
import { deleteMedia, readLibrary, readMediaFile, readUsage, saveMediaAlt } from "@nightdog/mcp";
import { aiUsed, isFindStale, readBing, readFindability, readFindabilityReports, refreshFindability, setKeyword, setQuestions, setSites, testAi } from "@nightdog/mcp";
import { connectVisitors, disconnectVisitors, readVisitorDetails, readVisitors, readVisitorsSite } from "@nightdog/mcp";
import { addRecipe, installRecipe, readPackages, retryExec } from "@nightdog/mcp";
import { checkMerges, mergeTask, readBranchScan, scanBranch, startPackageFix, projectChecks, readDocsReport, readDocumentation, readLive, readPlaces, readPull, scanOne, readLines, readTasks, shownTasks, syncPulls, stopTask } from "@nightdog/mcp";
import { claudeState, connectClient, isMcpClient, isStale, leaksOutdated, loginClaude, onScan, sourceName, mcpTools, readDataModel, readDomains, readLiveState, runLiveCheck, writeProof, readMcpOverview, readMcpTools, readServices, readSecurity, readSteps, readWorkflow, refreshDomains, writeCi, saveSteps, scanAgain, scanLeaks, scanSecurity, setDomain, setTool, syncAgents, updateMcpConfig } from "@nightdog/mcp";
import type { ContentTarget, IndexStatus, MemoryItem, SwitchCheck, WorkflowStep } from "@nightdog/protocol";
import { isUtf8 } from "node:buffer";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { activityOf, begin, LONG, once, onActivity } from "./activity.ts";
import { cancelDevServer, devServerOf, openPage, stopDevServer, stopDevServers } from "./devserver.ts";
import { endedTasks, mergedNotice, securityNotices, taskNotice, watchNotices } from "./notices.ts";
import { join } from "node:path";
import { buildPreview, clean, clearPreviews, record } from "./preview/index.ts";

// JSON-RPC 2.0 over stdio, one message per line. Notifications (no id) go out through `notify`.
export type Notify = (method: string, params: unknown) => void;
type Handler = (params: any, notify: Notify) => Promise<unknown>;

let index: ProjectIndex | undefined;
let root: string | undefined;
let indexed: Promise<unknown> = Promise.resolve(); // settles with the first full read of the open project's files
// GitHub answers are kept a minute unless the user asks for fresh data; local Git is read every time.
const gh = cachedRun(ghRun);
const clones = new Map<string, AbortController>();
let signIn: AbortController | undefined;
const projectsDir = (parent: unknown) => (typeof parent === "string" && parent ? parent : defaultProjectsDir()); // from Settings, else ~/Nightdog
let opens = 0;
let status: IndexStatus = { state: "indexing" };

// Builds the index of the open project in the background, then keeps it current with the watcher.
function startIndex(path: string, notify: Notify) {
  closeIndex();
  const send = (s: IndexStatus) => {
    if (index !== current) return; // a newer project was opened
    status = s;
    notify("index.changed", s);
  };
  const ready = () => {
    send({ state: "ready", summary: current!.summary() });
    if (index === current) void rescanLeaks(path, notify);
    if (index === current && refreshed !== current) void refreshOld(path, (refreshed = current!), notify);
  };
  const failed = (error: Error) => send({ state: "error", message: error.message });
  let current: ProjectIndex | undefined;
  try {
    current = index = new ProjectIndex(path);
  } catch (error) {
    current = index = undefined;
    indexed = Promise.resolve();
    return failed(error as Error);
  }
  send({ state: "indexing" });
  indexed = current.update().then(() => {
    ready();
    current!.watch(ready, failed);
  }, failed);
}

// The routes for the recipes. An index that is still reading would say a file that is there is missing, and offer it again.
async function routesOf(dir: string) {
  await indexed;
  if (dir !== root) throw new Error("Another project was opened");
  if (status.state === "error") throw new Error(`The project could not be read: ${status.message}`);
  return index?.structure().routes ?? [];
}

// Domain and page results older than a day are read again when the project opens (plan 0068), so no screen shows last month's answer
// as today's. Only what the user already has: their own domains and a site that was crawled before.
let refreshed: ProjectIndex | undefined;
async function refreshOld(dir: string, at: ProjectIndex, notify: Notify) {
  const domains = await readDomains(dir);
  const site = await readFindability(dir);
  const jobs = [
    ...(domains.checks.length && isStale(domains) ? [once(dir, "domains.check", {}, () => refreshDomains(dir))] : []),
    ...(site.report && isFindStale(site) ? [once(dir, "findability.check", { site: site.site }, () => refreshFindability(dir, at.structure().routes, liveWeb(), false, site.site))] : []),
  ];
  if (!jobs.length) return;
  await Promise.allSettled(jobs); // offline: the old result stays, with its date
  if (root === dir) notify("security.changed", {});
}

// After an update or a pull the known leaks are checked again (decision 0075); the file watcher brings every change of a lockfile here.
const rescanning = new Set<string>();
const changedAgain = new Set<string>();
async function scanned(dir: string, notify: Notify, scan: (dir: string) => ReturnType<typeof readSecurity>) {
  const before = await readSecurity(dir);
  const after = await scan(dir);
  if (root !== dir) return;
  securityNotices(before, after, (await readIgnored(dir)).map((i) => i.key)).forEach((n) => notify("notice", n));
  notify("security.changed", {});
}
async function rescanLeaks(dir: string, notify: Notify) {
  if (rescanning.has(dir)) return void changedAgain.add(dir);
  rescanning.add(dir);
  try {
    if (!(await leaksOutdated(dir))) return;
    await scanned(dir, notify, scanLeaks);
  } catch {
    // the next change or Scan nu tries again
  } finally {
    rescanning.delete(dir);
    if (changedAgain.delete(dir) && root === dir) void rescanLeaks(dir, notify); // a lockfile may have changed during the scan
  }
}

// Asks GitHub about open pull requests of tasks once a minute while a project is open, for every screen, the menu bar and the notifications
// (plan 0050, 0068). Without a task that has one, nothing is asked.
// One at a time: a merge that reached the folder is followed by a scan, which can take minutes.
let pulls = { root: "", at: 0 };
const pulling = new Set<string>();
async function checkPulls(dir: string, notify: Notify) {
  if (pulling.has(dir) || (pulls.root === dir && Date.now() - pulls.at < 60_000)) return;
  pulls = { root: dir, at: Date.now() };
  pulling.add(dir);
  const ended = await syncPulls(dir, () => scanned(dir, notify, scanAgain)).finally(() => pulling.delete(dir));
  if (ended.length) {
    gh.clear();
    const merged = (await readTasks(dir)).filter((t) => ended.includes(t.id) && t.merged);
    if (root === dir) {
      for (const id of ended) notify("task.ended", { id });
      for (const t of merged) notify("notice", mergedNotice(t));
    }
  }
  await checkMerges(dir); // problems only a live site shows stay "after it is live"
}
// New commits are in the folder: look at the tasks that were waiting for them.
function folderMoved(dir: string, notify: Notify) {
  pulls.at = 0;
  void checkPulls(dir, notify).catch(() => {});
}
let pullTimer: ReturnType<typeof setInterval> | undefined;
function watchPulls(dir: string, notify: Notify) {
  clearInterval(pullTimer);
  const look = () => void checkPulls(dir, notify).catch(() => {});
  look();
  pullTimer = setInterval(look, 60_000);
  pullTimer.unref(); // never keeps the sidecar alive
}
// Everything Issues and Checks are made from, read once for both.
async function project(dir: string, ix: ProjectIndex) {
  const components = ix.componentInfo();
  const payload = ix.codeIssues();
  const git = await readGitOverview(dir, gh).catch(() => undefined); // issues from the index still show
  const [domains, security, reports, docs] = [await readDomains(dir), await readSecurity(dir), await readFindabilityReports(dir), await readDocsReport(dir)];
  const issues = groupKeys(groupPackages(withIgnored(buildIssues(components, git, domains.checks, security.runs.flatMap((r) => r.findings), reports, await readMemory(dir), await payload, docs.issues), await readIgnored(dir))));
  return { git, domains, security, reports, docs, issues };
}

// Meldingen (plan 0036): the UI says which of the costly checks to run; they follow the open project.
let noticeOn = { build: false, domain: false };
let stopNotices = () => {};
function restartNotices(notify: Notify) {
  stopNotices();
  const dir = root;
  if (!dir) return;
  const domains = async () => {
    const o = await readDomains(dir);
    return (isStale(o) ? await refreshDomains(dir).catch(() => o) : o).checks;
  };
  stopNotices = watchNotices(noticeOn, { overview: () => readGitOverview(dir, gh), domains, send: (n) => notify("notice", n) });
}

export function closeIndex() {
  index?.close();
  index = undefined;
}

// Inbox notes moved to AGENTS.md or ignored, per project, on this computer only. Each is kept with its
// version, so a note Claude Code changes later comes back.
const handledFile = () => join(cacheDir(), "inbox.json");
const readHandled = (): Promise<Record<string, string[]>> => readFile(handledFile(), "utf8").then(JSON.parse).catch(() => ({}));
async function handle(dir: string, key: string) {
  const all = await readHandled();
  await writeJson(handledFile(), { ...all, [dir]: [...(all[dir] ?? []), key] });
}
// Every handler takes the project folder once, at its start, so a project switch halfway never writes elsewhere.
function projectRoot(): string {
  if (!root) throw new Error("No project open");
  return root;
}
// For what the app does with something of one project, such as its proof code: another one may be open by now.
function sameProject(path: unknown): string {
  const dir = projectRoot();
  if (path !== dir) throw new Error("Another project was opened");
  return dir;
}
const blogCollections = () => {
  if (!index) throw new Error("The index is not ready yet");
  return index.structure().collections;
};
// The target and the address the UI's login belongs to; content.ts refuses when the address changed since.
const targetOf = (params: any): { id: ContentTarget; url: string } => ({ id: params?.target === "production" || params?.target === "staging" ? params.target : "local", url: String(params?.url ?? "") });
const memory = async (dir: string) => readMemory(dir, (await readHandled())[dir] ?? []);
// Only items in the list can be read or written, so an id never reaches outside the project or the inbox.
async function memoryItem(dir: string, id: unknown) {
  let m: { items: MemoryItem[]; texts: Map<string, string> } = await memory(dir);
  // Documentation is asked of Git, so only for an id the memory does not have: the screen reads every decision.
  if (!m.items.some((i) => i.id === id)) m = await readDocumentation(dir);
  const item = m.items.find((i) => i.id === id);
  if (!item) throw new Error(`No memory item ${String(id)}`);
  return { m, item, text: m.texts.get(item.id)! };
}
// Never through a link out of the project, and never a file that reading as UTF-8 already changed: saving would lose its characters.
async function mayWrite(dir: string, item: MemoryItem) {
  if (!(await isInside(dir, item.id))) throw new Error("This file is outside the project");
  await mustBeUtf8(dir, item);
}
async function mustBeUtf8(dir: string, item: MemoryItem) {
  if (!isUtf8(await readFile(fileOf(dir, item)))) throw new Error("This file is not saved as UTF-8. Open it in your editor.");
}
const layouts = () => (index ? [...new Set(index.structure().routes.flatMap((r) => r.layouts))] : []);
const listed = async (dir: string) => {
  const [{ texts: _, ...m }, docs] = await Promise.all([memory(dir), readDocumentation(dir)]);
  return { ...m, items: [...m.items, ...docs.items] };
};

// Plan 0018: only a component in the index can be a preview's entry; the bundler refuses files outside the project.
// The list is kept per index update: every visible card asks for its preview.
let previewList: { index: ProjectIndex; at: number; list: ReturnType<ProjectIndex["componentInfo"]> } | undefined;
function previewComponent(params: any) {
  if (!index) throw new Error("No project open");
  if (previewList?.index !== index || previewList.at !== index.indexedAt) previewList = { index, at: index.indexedAt, list: index.componentInfo() };
  const c = previewList.list.find((x) => x.file === params?.file && x.name === params?.name);
  if (!c) throw new Error(`No component ${String(params?.file)}#${String(params?.name)}`);
  return { index, c };
}

const methods: Record<string, Handler> = {
  "project.apps": async (params) => findApps(String(params?.path ?? "")),
  "project.open": async (params, notify) => {
    const ticket = ++opens;
    const project = await readProject(String(params?.path ?? ""));
    if (ticket === opens) {
      root = project.path;
      stopDevServers(project.path);
      clearPreviews();
      startIndex(project.path, notify);
      onActivity((dir, failed) => {
        if (dir !== root) return;
        if (failed) notify("activity.failed", failed); // first, so a page knows why its action ended
        notify("activity.changed", activityOf(dir));
      });
      onScan((dir, s) => begin(dir, { id: `scan:${s}`, label: `${sourceName[s]} scan`, page: "security" }));
      restartNotices(notify);
      watchPulls(project.path, notify);
    } // else a newer open won the race
    return project;
  },
  // Add project (plans 0039 and 0086): clone into parent/<repo name>, as `account` or with the user's own Git access; the app then opens it.
  // `id` is the screen's own, for the progress and for *Cancel*.
  "project.clone": async (params, notify) => {
    const id = String(params?.id ?? "");
    const stop = new AbortController();
    clones.set(id, stop);
    return cloneProject(String(params?.url ?? ""), projectsDir(params?.parent), {
      ...(params?.account && { account: String(params.account) }),
      signal: stop.signal,
      onProgress: (percent) => notify("clone.progress", { id, percent }),
    }).finally(() => clones.delete(id));
  },
  "project.cancelClone": async (params) => (clones.get(String(params?.id ?? ""))?.abort(), true),
  "project.addSite": async (params) => addSite(String(params?.address ?? ""), projectsDir(params?.parent)),
  "projects.dir": async () => ({ path: defaultProjectsDir(), home: homedir() }),
  // GitHub through the user's own gh (decision 0129). One sign-in at a time; its code goes out as `github.signIn`.
  "github.status": async () => readGitHubStatus(),
  "github.signIn": async (_params, notify) => {
    signIn?.abort();
    const mine = (signIn = new AbortController());
    const result = await signInGitHub((step) => notify("github.signIn", step), mine.signal);
    if (result.state === "done") gh.clear(); // "not signed in" answers are out of date
    return result;
  },
  "github.cancel": async () => (signIn?.abort(), true),
  "github.repos": async (params) => {
    const page = Math.max(1, Math.trunc(Number(params?.page)) || 1);
    const recent = Array.isArray(params?.recent) ? params.recent.map(String) : [];
    return readRepos(page, await localRepos(projectsDir(params?.parent), recent));
  },
  "index.status": async () => status,
  "activity.get": async () => activityOf(root), // Bezig (plan 0051)
  // Opnieuw indexeren: a new index and new file watchers, and nothing else of the open project starts over.
  "index.refresh": async (_params, notify) => (startIndex(projectRoot(), notify), true),
  "structure.get": async () => index?.structure() ?? null,
  // Plan 0067. `{ route, target }`: the paths between a page and a collection or API route, with the page's gaps;
  // `{ collection }` (a slug or an API route path): every page and API route that reaches it.
  "structure.paths": async (params) => {
    if (!index) return null;
    if (params?.collection !== undefined) return index.paths({ collection: String(params.collection) });
    return index.paths({ route: String(params?.route ?? ""), target: String(params?.target ?? "") });
  },
  // The edges and third column of a route's graph, and what the index cannot follow on it (Not traced).
  "structure.graph": async (params) => {
    if (!index) return null;
    const route = String(params?.route ?? "");
    return { ...index.graph(route), gaps: index.gaps(route) };
  },
  // Plan 0067, part B: the map of the whole app (sections, API routes, collections and the lines between them).
  "structure.map": async () => index?.map() ?? null,
  "structure.changed": async () => (root ? changedFiles(root, await baseRef(root, (await readGitOverview(root, gh).catch(() => undefined))?.defaultBranch ?? "main")) : []),
  "components.get": async () => index?.componentInfo() ?? null,
  "preview.build": async (params) => {
    const dir = projectRoot();
    const { index, c } = previewComponent(params);
    return buildPreview(dir, c, index.structure(), previewList!.list, { force: params?.force === true });
  },
  // How the render in the app's iframe went: { ok: true }, { ok: false, code: "render" | "timeout", detail },
  // or { cancel: true } when the frame was removed before it answered.
  "preview.result": async (params) => {
    const dir = projectRoot();
    const { c } = previewComponent(params);
    const s = params?.status;
    const status = s?.cancel === true ? null : s?.ok === true ? { ok: true as const } : { ok: false as const, code: s?.code === "timeout" ? ("timeout" as const) : ("render" as const), detail: clean(String(s?.detail ?? "")) };
    record(dir, `${c.file}#${c.name}`, status);
    return true;
  },
  // Echte pagina: starts the project's dev script (or finds it running) only on the user's click.
  "devserver.open": async (params, notify) => openPage(projectRoot(), String(params?.route ?? "/"), notify),
  "devserver.cancel": async () => (cancelDevServer(projectRoot()), true),
  "git.get": async (params) => {
    if (!root) return null;
    if (params?.fresh) (gh.clear(), (pulls.at = 0));
    const days = GIT_PERIODS.includes(Number(params?.days)) ? Number(params?.days) : 14;
    return (await readGitOverview(root, gh, days)) ?? null;
  },
  // Bouwlog (plan 0030): read on the user's click, never cached, so a new failure shows at once.
  "ci.log": async (params) => {
    const branch = String(params?.branch ?? "");
    if (!branch) throw new Error("No branch");
    const log = await readCiLog(projectRoot(), branch).catch((error: Error & { stderr?: string }) => {
      throw new Error(error instanceof GhMissing ? "GitHub CLI (gh) not found" : /auth|login/i.test(error.stderr ?? "") ? "Not signed in to gh" : "The log could not be read");
    });
    return log ?? null;
  },
  "issues.get": async () => {
    if (!root || !index) return null;
    return (await project(root, index)).issues;
  },
  // Checks (plan 0068): what Nightdog could check and what it did.
  "checks.get": async () => {
    if (!root || !index) return null;
    const [dir, indexedAt] = [root, index.indexedAt];
    return projectChecks({ ...(await project(dir, index)), project: await readProject(dir), indexedAt });
  },
  // The lines around an issue, for its open row: only a text file inside the project.
  "file.lines": async (params) => readLines(projectRoot(), String(params?.file ?? ""), Number(params?.line)),
  // Tasks (plan 0029, plan 0070): the user's agent opens and reports them through nightdog_task; the app shows, stops and merges.
  "tasks.get": async (_params, notify) => {
    if (!root) return [];
    const tasks = await readTasks(root);
    for (const t of endedTasks(root, tasks)) notify("notice", taskNotice(t)), notify("task.ended", { id: t.id }); // Git shows the new branch and PR
    return shownTasks(tasks);
  },
  "tasks.merged": async () => (root ? (await readTasks(root)).filter((t) => t.merged).sort((a, b) => (b.mergedAt ?? b.updated) - (a.mergedAt ?? a.updated)) : []),
  // One task with everything about it, also a merged one that left the list (the Fix page).
  "tasks.one": async (params) => (root ? ((await readTasks(root)).find((t) => t.id === params?.id) ?? null) : null),
  "tasks.live": async () => (root ? readLive(root, await readTasks(root), gh) : {}),
  "tasks.diff": async (params) => {
    const dir = projectRoot();
    const task = (await readTasks(dir)).find((t) => t.id === params?.id);
    if (!task?.branch && !task?.merged) throw new Error("There is no work for this task yet");
    const base = (await readGit(dir))?.defaultBranch ?? "main";
    // After a merge the default branch holds the work too, so it is compared with the commit before it.
    if (task.merged) return readBranchDiff(dir, `${task.merged}^1`, task.commit ?? task.merged);
    return readBranchDiff(dir, `origin/${base}`, task.commit ?? task.branch!).catch(() => readBranchDiff(dir, base, task.commit ?? task.branch!));
  },
  "tasks.pull": async (params) => readPull(projectRoot(), String(params?.id ?? "")),
  // Only from the button in the merge window (decision 0099).
  "tasks.merge": async (params, notify) => {
    const dir = projectRoot();
    const result = await mergeTask(dir, String(params?.id ?? ""));
    gh.clear();
    pulls.at = 0;
    void checkPulls(dir, notify).catch(() => {});
    return result;
  },
  // Scans on any branch (plan 0070, step 6): clean copies of the branch and its base, compared.
  "branch.scanned": async (params) => (root ? ((await readBranchScan(projectRoot(), String(params?.branch ?? ""))) ?? null) : null),
  "branch.scan": async (params) => scanBranch(projectRoot(), String(params?.branch ?? "")),
  // Apply fix (plan 0070, step 5): the row is looked up here, so only a package Nightdog found can be updated.
  "packages.fix": async (params) => {
    if (!root || !index) throw new Error("No project");
    const row = (await project(root, index)).issues.find((i) => i.key === String(params?.key ?? ""));
    if (!row?.package || row.ignored) throw new Error("This package is no longer in the list. Scan again.");
    const { task, done } = await startPackageFix(projectRoot(), { ...row.package, keys: row.leaks?.map((l) => l.key) ?? [row.key] }, { gh });
    void done;
    return task;
  },
  "tasks.stop": async (params) => {
    const id = String(params?.id ?? "");
    await stopTask(projectRoot(), id);
    return true;
  },
  "issues.ignore": async (params) => {
    const keys = [params?.key ?? []].flat().map(String).filter(Boolean); // a package ignores all its leaks at once
    if (!root || !keys.length) throw new Error("No project or no issue key");
    await setIgnored(root, keys, params?.ignored !== false, typeof params?.reason === "string" ? params.reason : undefined);
    return true;
  },
  // Decisions are the Markdown files in .nightdog/memory; the memory slice reads them in full.
  "git.files": async (params) => (root ? readCommitFiles(root, String(params?.hash ?? "")) : []),
  "git.diff": async (params) => readCommitDiff(projectRoot(), String(params?.hash ?? "")),
  "git.branch": async (params) => {
    const dir = projectRoot();
    const local = await readGit(dir);
    if (!local) throw new Error("Not a Git repository");
    await createBranch(dir, String(params?.name ?? "").trim(), await baseRef(dir, local.defaultBranch));
    gh.clear();
    return true;
  },
  // Get latest (decision 0130). Gives why the folder could not follow, or null.
  "git.fetch": async (_params, notify) => {
    if (!root) return null;
    const dir = root;
    const { came, kept } = await getLatest(dir, (await readGit(dir))?.defaultBranch ?? "main");
    gh.clear();
    if (came) folderMoved(dir, notify);
    return kept ?? null;
  },
  "git.places": async () => {
    const dir = projectRoot();
    const o = await readGitOverview(dir, gh);
    return o ? ((await readPlaces(dir, o, gh)) ?? null) : null;
  },
  // Update folder (decision 0100): only from a click.
  "git.update": async (_params, notify) => {
    const dir = projectRoot();
    const came = await updateFolder(dir, (await readGit(dir))?.defaultBranch ?? "main");
    gh.clear();
    folderMoved(dir, notify);
    return came;
  },
  // Switch branch (plan 0089): what the dialog says first, then the switch itself, only from a click.
  "git.switchCheck": async (params): Promise<SwitchCheck> => {
    const dir = projectRoot();
    const [{ changed, install, blocked }, server, tasks] = await Promise.all([readSwitch(dir, String(params?.branch ?? "")), devServerOf(dir), readTasks(dir)]);
    const task = tasks.find((t) => !t.own && (t.state === "run" || t.state === "check")); // Nightdog's own runs have a folder of their own
    return { changed, install, blocked, server, task: task?.title };
  },
  "git.switch": async (params, notify) => {
    const dir = projectRoot();
    const done = await switchBranch(dir, String(params?.branch ?? ""));
    // After the switch, so a refused one leaves the server alone.
    if (stopDevServer(dir)) notify("devserver.stopped", { root: dir, message: "Stopped: your folder is on another branch now." });
    if (root !== dir) return done;
    gh.clear();
    folderMoved(dir, notify);
    notify("git.moved", {});
    notify("security.changed", {});
    return done;
  },
  "git.fetchedAt": async () => (root ? ((await fetchedAt(root)) ?? null) : null), // Verouderd after a failed Ophalen
  "user.get": async () => ({ name: await readGitUser() }),
  "memory.get": async () => (root ? listed(root) : null),
  "memory.read": async (params) => {
    const dir = projectRoot();
    const { item, text } = await memoryItem(dir, params?.id);
    if (text.includes("\uFFFD")) await mustBeUtf8(dir, item);
    return text;
  },
  // base: the text the edit started from. When the file changed since (Claude Code moved a plan on), nothing is written.
  "memory.save": async (params) => {
    const dir = projectRoot();
    const { item, text } = await memoryItem(dir, params?.id);
    if (item.kind === "inbox") throw new Error("Notes in the inbox are Claude Code's; move them to AGENTS.md instead");
    if (typeof params?.text !== "string" || typeof params?.base !== "string") throw new Error("No text");
    await mayWrite(dir, item);
    // The editor works with \n only; a file with mostly Windows line endings keeps them.
    const lf = (t: string) => t.replace(/\r\n?/g, "\n");
    if (lf(text) !== lf(params.base)) throw new Error("The file has changed in the meantime. Copy your change, choose Revert and add it again.");
    await writeText(fileOf(dir, item), (text.match(/\r\n/g)?.length ?? 0) * 2 > (text.match(/\n/g)?.length ?? 0) ? lf(params.text).replace(/\n/g, "\r\n") : params.text);
    return listed(dir);
  },
  "memory.load": async (params) => {
    const dir = projectRoot();
    const { item, text } = await memoryItem(dir, params?.id);
    if (item.kind !== "decision" && item.kind !== "plan") throw new Error("Only a decision or a plan can be set to Always");
    await mayWrite(dir, item);
    await writeText(fileOf(dir, item), withLoad(text, params?.load === "always" ? "always" : "request"));
    return listed(dir);
  },
  // Nieuw (plan 0037): a numbered decision or plan to fill in; written, not committed.
  "memory.new": async (params) => {
    const dir = projectRoot();
    const id = await newMemoryFile(dir, params?.kind === "plan" ? "plan" : "decision", String(params?.title ?? ""));
    return { id, memory: await listed(dir) };
  },
  // Remember for next time (plan 0068): one rule under Notes in AGENTS.md, on the user's click.
  "memory.remember": async (params) => {
    const note = String(params?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!note) throw new Error("No text");
    const file = join(projectRoot(), "AGENTS.md");
    // Only a missing file is empty: one that cannot be read must not be replaced.
    const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? "" : Promise.reject(e)));
    if (!text.includes(note)) await writeText(file, addNote(text, note));
    return true;
  },
  // { action: "agents" } adds the note to AGENTS.md; "dismiss" only hides it here.
  "memory.inbox": async (params) => {
    const dir = projectRoot();
    const { m, item, text } = await memoryItem(dir, params?.id);
    if (item.kind !== "inbox") throw new Error("Not an inbox note");
    if (params?.action === "agents") await writeText(join(dir, "AGENTS.md"), addNote(m.texts.get("AGENTS.md") ?? "", noteOf(text)));
    await handle(dir, inboxKey(item));
    return listed(dir);
  },
  "database.get": async (params) => {
    const dir = projectRoot();
    if (!index) return null;
    return readDataModel(dir, index.structure().collections, typeof params?.compare === "string" && params.compare ? params.compare : undefined);
  },
  "blog.templates": async () => readTemplates(projectRoot()),
  // New post: always a draft (plan 0024). empty: without a template's text.
  "blog.create": async (params) => createDraft(projectRoot(), blogCollections(), { template: String(params?.template ?? ""), empty: params?.empty === true, title: String(params?.title ?? "") }, secretOf(params?.secret), undefined, undefined, targetOf(params)),
  // Content (plan 0034, decision 0036): the UI reads the login from the OS keychain and sends it with every call; only the JWT stays in memory.
  // target: the dev server, or production or staging at their https address from Hosting.
  "content.targets": async () => contentTargets(projectRoot()),
  // The live Payload on one of the project's domains, and the click that makes it production in Hosting (decision 0081).
  "content.live": async () => (root && index ? ((await findLive(root, index.structure().collections)) ?? null) : null),
  "content.link": async (params) => linkLive(projectRoot(), blogCollections(), String(params?.url ?? "")),
  "content.get": async (params) => (root && index ? readContent(root, index.structure().collections, targetOf(params), secretOf(params?.secret)) : null),
  "content.list": async (params) =>
    readRecords(
      projectRoot(),
      blogCollections(),
      targetOf(params),
      {
        collection: String(params?.collection ?? ""),
        page: Number(params?.page) || 1,
        search: typeof params?.search === "string" ? params.search : undefined,
        sort: typeof params?.sort === "string" ? params.sort : undefined,
        equals: params?.equals && typeof params.equals === "object" ? Object.fromEntries(Object.entries(params.equals).filter((e): e is [string, string] => typeof e[1] === "string")) : undefined,
      },
      secretOf(params?.secret),
    ),
  // Database (plan 0041): five rows for a table's detail; counts come from content.get.
  "content.sample": async (params) => readSample(projectRoot(), blogCollections(), targetOf(params), String(params?.collection ?? ""), secretOf(params?.secret)),
  // Plan 0060: versions, Terugzetten, Dupliceren and Verwijderen, each from a click; a delete only after the dialog.
  "content.versions": async (params) => readVersions(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)),
  "content.restore": async (params) =>
    restoreRecordVersion(
      projectRoot(),
      blogCollections(),
      targetOf(params),
      { collection: String(params?.collection ?? ""), id: String(params?.id ?? ""), version: String(params?.version ?? ""), base: typeof params?.base === "string" ? params.base : undefined },
      secretOf(params?.secret),
    ),
  "content.duplicate": async (params) => duplicateRecord(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)),
  "content.delete": async (params) =>
    deleteRecord(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? ""), base: typeof params?.base === "string" ? params.base : undefined }, secretOf(params?.secret)),
  "content.record": async (params) => readRecord(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)),
  // Only from a click on Save, Save as draft, Publish or Unpublish; never a delete.
  "content.save": async (params) =>
    saveRecord(
      projectRoot(),
      blogCollections(),
      targetOf(params),
      { collection: String(params?.collection ?? ""), id: typeof params?.id === "string" && params.id ? params.id : undefined, values: params?.values && typeof params.values === "object" ? params.values : {}, base: typeof params?.base === "string" ? params.base : undefined, publish: params?.publish === "publish" || params?.publish === "unpublish" ? params.publish : undefined, asDraft: params?.asDraft === true },
      secretOf(params?.secret),
    ),
  // Photos for an upload field (plan 0057); an upload only from a click on Uploaden.
  "content.media": async (params) => readMediaOf(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)),
  "content.mediaList": async (params) =>
    listMediaOf(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), search: typeof params?.search === "string" ? params.search : undefined }, secretOf(params?.secret)),
  "content.upload": async (params) =>
    uploadMedia(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), name: params?.name, type: params?.type, data: params?.data, alt: params?.alt }, secretOf(params?.secret)),
  // Records to link in a relationship field (plan 0058), by search or by id.
  "content.choices": async (params) =>
    readChoicesOf(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), search: typeof params?.search === "string" ? params.search : undefined, ids: params?.ids }, secretOf(params?.secret)),
  // Content in files (plan 0080, part 2): Markdown and MDX in the repository, without an index or a login. A save and a new file only
  // from a click; both end in a draft pull request.
  "content.files": async (params) => {
    if (!root) return null;
    if (params?.fresh === true) gh.clear();
    return readContentFiles(root, gh, params?.fresh === true);
  },
  "content.file": async (params) => readContentFile(projectRoot(), String(params?.path ?? ""), gh),
  "content.fileSave": async (params) =>
    saveContentFile(projectRoot(), {
      path: String(params?.path ?? ""),
      base: String(params?.base ?? ""),
      values: params?.values && typeof params.values === "object" ? params.values : undefined,
      body: typeof params?.body === "string" ? params.body : undefined,
      text: typeof params?.text === "string" ? params.text : undefined,
    }).finally(() => gh.clear()),
  "content.fileNew": async (params) => createContentFile(projectRoot(), { folder: String(params?.folder ?? ""), title: String(params?.title ?? "") }).finally(() => gh.clear()),
  // Media (plan 0062): the files of the upload collections with their usage; uploads go through content.upload.
  "media.list": async (params) =>
    readLibrary(
      projectRoot(),
      blogCollections(),
      targetOf(params),
      { collection: typeof params?.collection === "string" ? params.collection : undefined, page: Number(params?.page) || 1, search: typeof params?.search === "string" ? params.search : undefined },
      secretOf(params?.secret),
    ),
  // Where the files of a page are used; fresh only from Vernieuwen.
  "media.usage": async (params) => readUsage(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), ids: params?.ids, fresh: params?.fresh === true }, secretOf(params?.secret)),
  "media.file": async (params) => readMediaFile(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)),
  "media.alt": async (params) => saveMediaAlt(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? ""), alt: params?.alt, base: params?.base }, secretOf(params?.secret)),
  // Only after the confirmation dialog; refused when anything uses the file (decision 0090).
  "media.delete": async (params) => deleteMedia(projectRoot(), blogCollections(), targetOf(params), { collection: String(params?.collection ?? ""), id: String(params?.id ?? "") }, secretOf(params?.secret)).then(() => null),
  "domains.get": async () => (root ? readDomains(root) : null),
  "domains.check": async () => refreshDomains(projectRoot()),
  "domains.add": async (params) => {
    const dir = projectRoot();
    const name = await setDomain(dir, String(params?.name ?? ""), true);
    return refreshDomains(dir, [name]);
  },
  "domains.remove": async (params) => {
    const dir = projectRoot();
    await setDomain(dir, String(params?.name ?? ""), false);
    return readDomains(dir);
  },
  // { site } picks one of the saved sites; without it, the first.
  "findability.get": async (params) => (root ? readFindability(root, typeof params?.site === "string" ? params.site : undefined) : null),
  // Plan 0025: at most 5 http(s) sites, checked here as well as in the screen.
  "findability.sites": async (params) => {
    const dir = projectRoot();
    const sites = await setSites(dir, params?.sites);
    return readFindability(dir, sites[0]);
  },
  // Focus keyword of one page (board VindPaginas); "" removes it.
  "findability.keyword": async (params) => setKeyword(projectRoot(), params?.site, params?.path, params?.keyword),
  // { path } → { site, keyword } of the first site, also for a page not crawled yet (a post in the writing view).
  "findability.keywordOf": async (params) => {
    const dir = projectRoot();
    const { site } = await readFindability(dir);
    const keywords = ((await readConfig(dir).catch(() => ({}))) as { findability?: { keywords?: Record<string, Record<string, unknown>> } }).findability?.keywords;
    const kw = site && typeof params?.path === "string" ? keywords?.[site]?.[params.path] : undefined;
    return { site, keyword: typeof kw === "string" ? kw : "" };
  },
  // Test questions of one site (decision 0031): the whole list, at most 10 of at most 200 characters.
  "findability.questions": async (params) => setQuestions(projectRoot(), params?.site, params?.questions),
  // Only from the click on Nu testen: the questions go to each provider whose key the app passes (from the keychain); keys are never kept or logged.
  "findability.aitest": async (params, notify) => testAi(projectRoot(), params?.site, params?.keys, params?.limit, (p) => notify("findability.aitest.progress", p)),
  "findability.aiused": () => aiUsed(), // requests this month, for the limit in Instellingen (decision 0077)
  // { speed: true } only from a click: then the home page's address also goes to PageSpeed Insights,
  // with { key } from the keychain when the user set one in Instellingen (plan 0027).
  "findability.check": async (params) => {
    const dir = projectRoot();
    if (!index) throw new Error("The index is not ready yet");
    const key = typeof params?.key === "string" && params.key ? params.key : undefined;
    return refreshFindability(dir, index.structure().routes, liveWeb(undefined, key), params?.speed === true, typeof params?.site === "string" ? params.site : undefined);
  },
  // Bing (decision 0030): the UI reads the key from the keychain and sends it with each call; an hour cached per site.
  "bing.get": async (params) => {
    const site = typeof params?.site === "string" && URL.canParse(params.site) ? new URL(params.site) : undefined;
    if (!site || !/^https?:$/.test(site.protocol)) throw new Error("Not the address of a site");
    if (typeof params?.key !== "string" || !params.key.trim()) throw new Error("No Bing key");
    return readBing(site.origin, params.key.trim());
  },
  // Instellingen: one cheap request with the key; the UI stores it in the keychain only after this answers.
  "keys.test": async (params) => testKey(String(params?.service ?? ""), String(params?.key ?? "")),
  "workflow.get": async () => (root ? readWorkflow(root, await readGitOverview(root, gh).catch(() => undefined)) : null),
  "workflow.syncAgents": async () => {
    const dir = projectRoot();
    await syncAgents(dir);
    return readWorkflow(dir, await readGitOverview(dir, gh).catch(() => undefined));
  },
  // CI-bestand (plan 0047): writes one file in .github/workflows of the repository, only the YAML the dialog showed; no commit.
  "workflow.saveCi": async (params) => {
    const dir = projectRoot();
    const git = await readGitOverview(dir, gh).catch(() => undefined);
    await writeCi(dir, git?.defaultBranch ?? "main", String(params?.yaml ?? ""));
    return readWorkflow(dir, git);
  },
  "workflow.steps": async () => (root ? readSteps(root) : null),
  // Opslaan (plan 0013): the changed SKILL.md files, the order and the AGENTS.md block; no commit (decision 0016).
  "workflow.save": async (params) => {
    const dir = projectRoot();
    const steps = params?.steps;
    const changed = params?.changed;
    if (!Array.isArray(steps) || !Array.isArray(changed)) throw new Error("Invalid steps");
    await saveSteps(dir, steps as WorkflowStep[], changed.map(String));
    await syncAgents(dir);
    return readSteps(dir);
  },
  "security.get": async () => (root ? { ...(await readSecurity(root)), ignored: (await readIgnored(root)).map((i) => i.key) } : null),
  // Plan 0032: installs one scanner into Nightdog's tools folder, on the user's click.
  // Install and scan (plan 0068): what is missing, then every scanner. One that cannot be installed does not stop the others.
  "security.setup": async (_params, notify) => {
    const dir = projectRoot();
    const failed: string[] = [];
    for (const s of SCANNERS) if (!scannerPath(s)) await installScanner(s).catch((e: Error) => failed.push(`${sourceName[s]}: ${e.message}`));
    if (failed.length < SCANNERS.length) await scanned(dir, notify, scanSecurity);
    if (failed.length) throw new Error(`Could not install ${failed.join("; ")}`);
    return { ...(await readSecurity(dir)), ignored: (await readIgnored(dir)).map((i) => i.key) };
  },
  "security.scan": async (params, notify) => {
    const dir = projectRoot();
    const only = SCANNERS.find((s) => s === params?.scanner);
    await scanned(dir, notify, only ? (d) => scanOne(d, only) : scanSecurity);
    return { ...(await readSecurity(dir)), ignored: (await readIgnored(dir)).map((i) => i.key) };
  },
  // The live check (plan 0090). The app reads the proof code from the keychain and gives it along; without it nothing is asked.
  "live.get": async (params) => readLiveState(projectRoot(), params?.code),
  // path: the project the code belongs to; another one may have been opened while the keychain answered.
  "live.prove": async (params) => writeProof(sameProject(params?.path), params?.code),
  "live.check": async (params, notify) => {
    const dir = sameProject(params?.path);
    const at = index;
    await indexed;
    if (!at || at !== index || dir !== root) throw new Error("The project is still being read. Try again in a moment.");
    try {
      return { ...(await runLiveCheck(dir, { site: params?.site, code: params?.code, login: params?.login === true, targets: await at.liveTargets() })), ignored: (await readIgnored(dir)).map((i) => i.key) };
    } finally {
      if (root === dir) notify("security.changed", {});
    }
  },
  // Who has access (plan 0096). The app gives the key of the site from the keychain along; without it nothing is asked or confirmed.
  "watch.get": async (params) => readWatch(sameProject(params?.path), params?.site, params?.key),
  "watch.plugin": async (params) => (await writePlugin(sameProject(params?.path), { site: params?.site, key: params?.key, path: params?.file, isNew: params?.isNew }), true),
  "watch.check": async (params, notify) => {
    const dir = sameProject(params?.path);
    return checkWatch(dir, { site: params?.site, key: params?.key }).finally(() => root === dir && notify("security.changed", {}));
  },
  "watch.confirm": async (params, notify) => {
    const dir = sameProject(params?.path);
    return confirmWatch(dir, { site: params?.site, key: params?.key, id: params?.id }).finally(() => root === dir && notify("security.changed", {}));
  },
  "watch.stop": async (params, notify) => {
    const dir = sameProject(params?.path);
    return stopWatch(dir, { site: params?.site }).finally(() => root === dir && notify("security.changed", {}));
  },
  // The same for what everyone can see. code: the proof code of the live check, for the look as a search engine.
  "outside.get": async (params) => readWatch(sameProject(params?.path), params?.site, params?.key, "outside"),
  "outside.check": async (params, notify) => {
    const dir = sameProject(params?.path);
    return checkOutside(dir, { site: params?.site, key: params?.key, isNew: params?.isNew, code: params?.code }).finally(() => root === dir && notify("security.changed", {}));
  },
  "outside.confirm": async (params, notify) => {
    const dir = sameProject(params?.path);
    return confirmWatch(dir, { site: params?.site, key: params?.key, id: params?.id }, Date.now(), "outside").finally(() => root === dir && notify("security.changed", {}));
  },
  "outside.stop": async (params, notify) => {
    const dir = sameProject(params?.path);
    return stopWatch(dir, { site: params?.site }, "outside").finally(() => root === dir && notify("security.changed", {}));
  },
  "notices.set": async (params, notify) => {
    const next = { build: params?.build === true, domain: params?.domain === true };
    if (next.build === noticeOn.build && next.domain === noticeOn.domain) return true; // other switches: keep the watchers and their baseline
    noticeOn = next;
    restartNotices(notify);
    return true;
  },
  // Staging wizard: plan reads only; apply changes GitHub (branch, protection) and runs only on the user's click.
  "staging.plan": async () => {
    const dir = projectRoot();
    return planStaging(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch ?? "main");
  },
  "staging.apply": async (params) => {
    const dir = projectRoot();
    const c = params?.choice ?? {};
    const plan = await planStaging(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch ?? "main", String(c.branch ?? "staging"), ghRun); // fresh, not cached
    const steps = await applyStaging(dir, plan, { branch: String(c.branch ?? ""), target: c.target, ...(typeof c.url === "string" && c.url ? { url: c.url } : {}), protect: c.protect === true, review: c.review === true }, ghRun);
    gh.clear();
    return { steps, env: plan.env };
  },
  // Uitrollen naar staging: a merge on GitHub, only on the user's click.
  "staging.deploy": async (params) => {
    const message = await deployToStaging(projectRoot(), String(params?.staging ?? ""), String(params?.branch ?? ""), ghRun);
    gh.clear();
    return message;
  },
  "hosting.get": async () => (root ? readHosting(root, (await readGitOverview(root, gh).catch(() => undefined))?.defaultBranch, gh) : null),
  "hosting.hosts": async () => (root ? readHosts(root) : []), // Overzicht: no GitHub, no probes
  "hosting.add": async (params) => {
    const dir = projectRoot();
    await addEnvironment(dir, params?.environment);
    return readHosting(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch, gh);
  },
  "hosting.remove": async (params) => {
    const dir = projectRoot();
    await removeEnvironment(dir, params?.kind);
    return readHosting(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch, gh);
  },
  // Verhuizen (plan 0016): each change is the user's click; Nightdog only keeps the checklist and reads DNS.
  "hosting.moveStart": async (params) => {
    const dir = projectRoot();
    const branch = (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch;
    const production = (await readHosting(dir, branch, gh)).environments.find((e) => e.kind === "production")?.target;
    await startMove(dir, params?.from, params?.to, production);
    return readHosting(dir, branch, gh);
  },
  "hosting.moveStep": async (params) => {
    const dir = projectRoot();
    await markMoveStep(dir, params?.step, params?.on !== false);
    return readHosting(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch, gh);
  },
  "hosting.moveStop": async () => {
    const dir = projectRoot();
    await stopMove(dir);
    return readHosting(dir, (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch, gh);
  },
  "hosting.moveFinish": async () => {
    const dir = projectRoot();
    const branch = (await readGitOverview(dir, gh).catch(() => undefined))?.defaultBranch;
    await finishMove(dir, await readHosting(dir, branch, gh)); // fresh: the steps are checked again before production changes
    return readHosting(dir, branch, gh);
  },
  "hosting.moveDns": async () => {
    const dir = projectRoot();
    const move = await readMove(dir);
    return move ? moveDns(dir, move, liveNet(), (await readDomains(dir)).names) : [];
  },
  // Visitors (plan 0021): the key comes from the app's keychain with each call and is never kept here.
  "visitors.get": async (params) => (root ? readVisitors(root, layouts(), typeof params?.key === "string" ? params.key : undefined, params?.days) : null),
  "visitors.details": async (params) => readVisitorDetails(projectRoot(), String(params?.key ?? ""), params?.days),
  "visitors.site": async () => readVisitorsSite(projectRoot()),
  "visitors.connect": async (params) => connectVisitors(projectRoot(), layouts(), params ?? {}, params?.days),
  "visitors.disconnect": async () => {
    const dir = projectRoot();
    await disconnectVisitors(dir);
    return readVisitors(dir, layouts());
  },
  // Pakketten (plan 0022): get reads only; install applies the changes the user saw (same key), on their click.
  "packages.get": async () => (root ? readPackages(root, await routesOf(root)) : null),
  "packages.install": async (params) => {
    const dir = projectRoot();
    return installRecipe(dir, String(params?.id ?? ""), String(params?.key ?? ""), await routesOf(dir));
  },
  "packages.retry": async (params) => retryExec(projectRoot(), String(params?.id ?? "")),
  // Eigen recept toevoegen (plan 0044): a starter file in .nightdog/recipes/, never over an existing one; returns its path.
  "packages.add": async (params) => addRecipe(projectRoot(), params ?? {}),
  "mcp.get": async () => (root ? readMcpOverview(root) : null),
  "mcp.services": async () => (root ? readServices(root) : null),
  "mcp.tools": async () => (root ? readMcpTools(root) : null),
  "mcp.claude": async () => (root ? claudeState(root) : null), // Overzicht's chip, cached a minute
  // { tool, on } switches one tool.
  "mcp.set": async (params) => {
    if (!root) throw new Error("No project open");
    const config = await updateMcpConfig(root, (c) => setTool(c, String(params?.tool ?? ""), params?.on === true));
    return mcpTools(config); // quick: the clients are not asked again
  },
  "mcp.connect": async (params) => {
    if (!root) throw new Error("No project open");
    if (!isMcpClient(params?.client)) throw new Error(`Unknown client: ${params?.client}`);
    const dir = root;
    await connectClient(params.client, dir);
    return readMcpOverview(root);
  },
  // Claude Code's browser sign-in, on the user's click (plan 0033: Naar Claude needs it).
  "mcp.login": async () => {
    if (!root) throw new Error("No project open");
    await loginClaude(root);
    return readMcpOverview(root);
  },
};

export async function handleLine(line: string, notify: Notify = () => {}): Promise<string | undefined> {
  let id: unknown = null;
  try {
    const msg = JSON.parse(line);
    id = msg.id ?? null;
    const method = methods[msg.method];
    if (!method) return reply(id, { error: { code: -32601, message: `Unknown method: ${msg.method}` } });
    const run = () => method(msg.params, notify);
    const result = await (root && msg.method in LONG ? once(root, msg.method, msg.params, run) : run());
    return msg.id === undefined ? undefined : reply(id, { result });
  } catch (error) {
    const parseError = error instanceof SyntaxError;
    return reply(id, { error: { code: parseError ? -32700 : -32000, message: (error as Error).message } });
  }
}

function reply(id: unknown, body: object): string {
  return JSON.stringify({ jsonrpc: "2.0", id, ...body });
}
