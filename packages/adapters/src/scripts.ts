import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { delimiter, join } from "node:path";
import { isSea } from "node:sea";

// Werkwijzen (plan 0012): the project's own check scripts, run with its package manager on a click.

export const CHECK_SCRIPTS = ["lint", "typecheck", "type-check", "check-types", "tsc"];

export async function scriptsOf(root: string): Promise<string[]> {
  const pkg = await readFile(join(root, "package.json"), "utf8").then(JSON.parse, () => ({}));
  return Object.keys(pkg?.scripts ?? {}).filter((s) => /^[\w:-]+$/.test(s));
}

export const packageManager = (root: string) =>
  existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(root, "yarn.lock")) ? "yarn" : existsSync(join(root, "bun.lockb")) || existsSync(join(root, "bun.lock")) ? "bun" : "npm";

export type ScriptResult = { script: string; ok: boolean; place?: string; why?: string; tail: string; ms: number };
export type RunScript = (pm: string, script: string, cwd: string, signal?: AbortSignal) => Promise<{ code: number; output: string }>;

// The whole tree: a package manager starts tsc, vitest and Next. Unix: its own process group; Windows: taskkill /T.
export const killTree = (pid: number | undefined, signal: "SIGTERM" | "SIGKILL" = "SIGTERM") => {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  else
    try {
      process.kill(-pid, signal);
    } catch {}
};

// An AppImage points its programs at its own libraries and Python (AppRun); what Nightdog starts needs those of the system.
export const leaveAppImage = (env: NodeJS.ProcessEnv): void => {
  const own = env.APPDIR;
  if (!own) return;
  if (env.PYTHONHOME?.startsWith(own)) delete env.PYTHONHOME;
  const rest = (env.LD_LIBRARY_PATH ?? "").split(":").filter((p) => p && !p.startsWith(own));
  if (rest.length) env.LD_LIBRARY_PATH = rest.join(":");
  else delete env.LD_LIBRARY_PATH;
};

// The PATH of the user's own terminal. An app opened from Finder or a menu does not get it, so tools from nvm, fnm or
// Volta are not found. Asks the login shell; undefined when it does not answer in time.
export const readShellPath = (shell: string, wait = 3000): Promise<string | undefined> =>
  new Promise((resolve) => {
    // Its own session: an interactive shell would otherwise take over the terminal that `nightdog mcp` was started from.
    const child = spawn(shell, ["-ilc", 'printf "\n__NIGHTDOG_PATH__%s\n" "$PATH"'], { stdio: ["ignore", "pipe", "ignore"], detached: true });
    let out = "";
    const end = (path?: string) => {
      clearTimeout(timer);
      killTree(child.pid, "SIGKILL"); // what the startup files left running
      child.stdout.destroy();
      resolve(path);
    };
    const timer = setTimeout(end, wait);
    child.on("error", () => end());
    child.on("close", () => end());
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      const path = /\n__NIGHTDOG_PATH__(.+)\n/.exec((out += chunk))?.[1];
      if (path) end(path);
    });
  });

// Adds it to this process once, so everything Nightdog starts gets it. Only for the installed app: in development
// Nightdog runs from a terminal. Windows gives every app the full PATH.
let asked: Promise<void> | undefined;
export const shellPath = (): Promise<void> =>
  (asked ??= (async () => {
    if (!isSea() || process.platform === "win32") return;
    const path = await readShellPath(process.env.SHELL || userInfo().shell || "/bin/sh");
    if (path) process.env.PATH = [...new Set([...path.split(delimiter), ...(process.env.PATH ?? "").split(delimiter)])].filter(Boolean).join(delimiter);
  })().catch(() => {}));

// One command of the package manager. Stops after 10 minutes or with the signal, children included.
export const runPackage = async (pm: string, args: string[], cwd: string, signal?: AbortSignal): Promise<{ code: number; output: string }> => {
  await shellPath();
  return new Promise((resolve) => {
    // Homebrew's folders for when the shell did not answer.
    const PATH = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(delimiter);
    // Windows: pnpm and npm are .cmd shims that need a shell; callers pass fixed or checked arguments, so nothing is injected.
    const child = spawn(pm, args, { cwd, env: { ...process.env, PATH, CI: "1", FORCE_COLOR: "0" }, shell: process.platform === "win32", detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const add = (chunk: string) => void (output = (output + chunk).slice(-1024 * 1024));
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", add);
    const end = (code: number, more = "") => {
      for (const t of timers) clearTimeout(t);
      signal?.removeEventListener("abort", stop);
      if (process.platform !== "win32") killTree(child.pid, "SIGKILL"); // what is left of the group: a server in the background, a deaf child
      child.stdout.destroy(); // a child that left the process group may still hold the pipe
      child.stderr.destroy();
      resolve({ code, output: output + more });
    };
    // Asks first, then forces, and never waits for what does not go.
    const stop = () => {
      killTree(child.pid);
      timers.push(setTimeout(() => (killTree(child.pid, "SIGKILL"), end(1, "\nStopped")), 3000));
    };
    const timers = [setTimeout(stop, 10 * 60_000)];
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", (e: NodeJS.ErrnoException) => end(127, e.code === "ENOENT" ? `${pm} not found` : e.message));
    child.on("close", (code) => end(code ?? 1));
    // Ended, but a process it left behind holds the output: do not wait for that one.
    child.on("exit", (code) => timers.push(setTimeout(() => end(code ?? 1), 2000)));
  });
};

const liveRun: RunScript = (pm, script, cwd, signal) => runPackage(pm, ["run", script], cwd, signal);

// Install what the lockfile says, without changing it. berry: Yarn 2 and newer.
export const installOf = (pm: string, berry: boolean, npmLock: boolean): string =>
  ({ pnpm: "pnpm install --frozen-lockfile", bun: "bun install --frozen-lockfile", yarn: berry ? "yarn install --immutable" : "yarn install --frozen-lockfile" })[pm] ?? (npmLock ? "npm ci" : "npm install");

// Why a package manager stopped, in one line. Its last line is often only where the log is.
export function failReason(output: string): string {
  const lines = output
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((l) => ({ npm: /^npm (error|ERR!)/.test(l), text: l.replace(/^npm (error|ERR!) ?/, "").trim() }))
    .filter(({ text }) => text && !/^(A complete log of this run|code |path |command |errno |syscall |Node\.js v)/.test(text));
  const found = lines.find(({ text }) => /^\w*Error: |\bERR_[A-Z_]+/.test(text)) ?? lines.find((l) => l.npm) ?? lines.at(-1);
  return found?.text.slice(0, 200) ?? "";
}

// The first file:line in the output, as TypeScript, ESLint and test runners print it.
export function placeOf(output: string): string | undefined {
  const m = /(?:^|[\s(])((?:\.{0,2}\/)?[\w@.-]+(?:\/[\w@.[\]()-]+)*\.(?:tsx?|jsx?|mjs|cjs|vue|svelte|astro))[(:](\d+)/m.exec(output);
  return m ? `${m[1].replace(/^\.\//, "")}:${m[2]}` : undefined;
}

// The error itself, for someone who has to solve it, as TypeScript, Next.js, ESLint, Biome and test runners print it.
const ERRORS = [/\berror TS\d+: .+/, /\bModule not found.*|\bCan't resolve .+/, /\b(?:[A-Z]\w*Error|Error|[Tt]ype error): .+/, /^\d+:\d+\s+error\s+(.+)/, /^[✖×]\s+(.+)/];
export function errorOf(output: string): string | undefined {
  const lines = output.replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim());
  for (const r of ERRORS)
    for (const l of lines) {
      const m = r.exec(l);
      if (m) return (m[1] ?? m[0]).replace(/\s{2,}/g, " ").slice(0, 900); // shortened where it is shown, after its values are out
    }
  return failReason(output) || undefined;
}

export async function runScript(root: string, script: string, run: RunScript = liveRun, signal?: AbortSignal): Promise<ScriptResult> {
  if (!/^[\w:-]+$/.test(script)) throw new Error(`Unknown script: ${script}`);
  const start = Date.now();
  const { code, output } = await run(packageManager(root), script, root, signal);
  const clean = output.replace(/\u001b\[[0-9;]*m/g, "").trim();
  const ok = code === 0;
  return { script, ok, ...(ok ? {} : { place: placeOf(clean), why: errorOf(clean) }), tail: clean.split("\n").slice(-15).join("\n").slice(-2000), ms: Date.now() - start };
}
