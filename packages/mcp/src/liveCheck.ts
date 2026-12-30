import { checkLive, proofLine } from "@nightdog/adapters";
import type { Finding, LiveCheckState, LiveTargets, SecurityOverview } from "@nightdog/protocol";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { domainSites } from "./findability.ts";
import { isUrl, readEnvironments } from "./hosting.ts";
import { liveSetup } from "./liveSetup.ts";
import { readSecurity, saveRun } from "./security.ts";

// The live check (plan 0088): tries the open doors on the project's own site. Only the app starts it, on a click: the code that
// proves the site is this project's is in the keychain, which the MCP server never asks for (decision 0133).

// The sites that may be checked: production from Hosting and the domains. Never an address someone types.
export async function liveSites(root: string): Promise<string[]> {
  const production = (await readEnvironments(root).catch(() => [])).filter((e) => e.kind === "production" && e.url && isUrl(e.url)).map((e) => new URL(e.url!).origin);
  return [...new Set([...production, ...(await domainSites(root))])].filter((s) => s.startsWith("https://"));
}

const isCode = (code: unknown): code is string => typeof code === "string" && /^[0-9a-f]{64}$/.test(code);
const proofFolder = (root: string) => (!existsSync(join(root, "public")) && existsSync(join(root, "static")) ? "static" : "public");
const proofPath = (root: string) => join(root, proofFolder(root), ".well-known", "nightdog.txt");
const readProof = (root: string) => readFile(proofPath(root), "utf8").catch((e) => (e.code === "ENOENT" ? "" : Promise.reject(e)));
const missing = (text: string, code: string, sites: string[]) => sites.map((s) => proofLine(code, s)).filter((line) => !text.split(/\r?\n/).some((l) => l.trim() === line));

// shortcut: a Supabase that only another package of a monorepo uses is not seen.
async function usesSupabase(root: string): Promise<boolean> {
  if (existsSync(join(root, "supabase", "migrations")) || existsSync(join(root, "supabase", "config.toml"))) return true;
  const pkg = await readFile(join(root, "package.json"), "utf8").then(JSON.parse).catch(() => undefined);
  return Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies }).some((n) => n.startsWith("@supabase/"));
}

// For an agent: what is still to do before the user can start the check. Without the code, so without a word on whose line it is.
export async function liveSetupOf(root: string): Promise<string> {
  const state = await readLiveState(root);
  return liveSetup({ ...state, written: /^nightdog-site-proof=[0-9a-f]{64}\s*$/m.test(await readProof(root)) });
}

export async function readLiveState(root: string, code?: unknown): Promise<LiveCheckState> {
  const sites = await liveSites(root);
  return { sites, proofFile: `${proofFolder(root)}/.well-known/nightdog.txt`, proven: isCode(code) && sites.length > 0 && !missing(await readProof(root), code, sites).length, supabase: await usesSupabase(root) };
}

// Adds this computer's line for each site of the project; the lines of others stay.
export async function writeProof(root: string, code: unknown): Promise<LiveCheckState> {
  if (!isCode(code)) throw new Error("Not a proof code");
  const folder = join(root, proofFolder(root), ".well-known");
  const text = await readProof(root);
  const lines = missing(text, code, await liveSites(root));
  if (lines.length) {
    // A link in the repo could lead the line to a file outside the project. The folders that exist are looked at before one is made.
    const real = await realpath(root);
    for (const at of [join(root, proofFolder(root)), folder]) if (existsSync(at) && !(await realpath(at)).startsWith(real + sep)) throw new Error("The public folder is a link to a place outside the project");
    if (await lstat(proofPath(root)).then((f) => !f.isFile(), () => false)) throw new Error("nightdog.txt is not an ordinary file");
    await mkdir(folder, { recursive: true });
    await writeFile(proofPath(root), `${text}${text && !text.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`);
  }
  return readLiveState(root, code);
}

export async function runLiveCheck(root: string, o: { site: unknown; code: unknown; login?: boolean; targets: LiveTargets }, check: typeof checkLive = checkLive): Promise<SecurityOverview> {
  const site = (await liveSites(root)).find((s) => s === o.site);
  if (!site) throw new Error("This address is not one of the project's own sites. Add it under Domains first.");
  if (!isCode(o.code)) throw new Error("Add the proof file first");
  const at = Date.now();
  const hosts = new Set((await liveSites(root)).map((x) => new URL(x).host));
  const hostOf = (f: Finding) => f.key.split(":")[2]; // live:<rule>:<host>:<name>; the url of a Supabase finding is that of Supabase
  const result = await check(site, o.code, o.targets, { login: o.login === true }).then(
    (r) => ({ ...r, site }),
    (e: Error) => ({ error: e.message }),
  );
  if ("error" in result) {
    await saveRun(root, "live", result, { at });
    throw new Error(result.error);
  }
  // What was not looked at this time, also of another site of the project, stays as it was; a site that left the list goes with it.
  const seen = (f: Finding) => (hosts.has(hostOf(f)) ? result.looked(f) : "dropped");
  const before = (await readSecurity(root)).runs.find((r) => r.source === "live")?.findings ?? [];
  const left = before.filter((f) => hostOf(f) === new URL(site).host && seen(f) === false && !result.findings.some((n) => n.key === f.key)).length;
  const partial = [result.partial, left ? `${left} earlier ${left === 1 ? "problem" : "problems"} could not be tried again, so ${left === 1 ? "it stays" : "they stay"} open.` : ""].filter(Boolean).join(" ");
  await saveRun(root, "live", { site, findings: result.findings, ...(partial ? { partial } : {}) }, { at, seen });
  return readSecurity(root);
}
