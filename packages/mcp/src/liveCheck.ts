import { checkLive, proofLine } from "@nightdog/adapters";
import type { LiveCheckState, LiveTargets, SecurityOverview } from "@nightdog/protocol";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { domainSites } from "./findability.ts";
import { isUrl, readEnvironments } from "./hosting.ts";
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
const holds = (text: string, code: string) => text.split(/\r?\n/).some((l) => l.trim() === proofLine(code));

export async function readLiveState(root: string, code?: unknown): Promise<LiveCheckState> {
  return { sites: await liveSites(root), proofFile: `${proofFolder(root)}/.well-known/nightdog.txt`, proven: isCode(code) && holds(await readProof(root), code) };
}

// Adds this computer's line; the lines of others stay.
export async function writeProof(root: string, code: unknown): Promise<LiveCheckState> {
  if (!isCode(code)) throw new Error("Not a proof code");
  const folder = join(root, proofFolder(root), ".well-known");
  const text = await readProof(root);
  if (!holds(text, code)) {
    // A link in the repo could lead the line to a file outside the project. The folders that exist are looked at before one is made.
    const real = await realpath(root);
    for (const at of [join(root, proofFolder(root)), folder]) if (existsSync(at) && !(await realpath(at)).startsWith(real + sep)) throw new Error("The public folder is a link to a place outside the project");
    if (await lstat(proofPath(root)).then((f) => !f.isFile(), () => false)) throw new Error("nightdog.txt is not an ordinary file");
    await mkdir(folder, { recursive: true });
    await writeFile(proofPath(root), `${text}${text && !text.endsWith("\n") ? "\n" : ""}${proofLine(code)}\n`);
  }
  return readLiveState(root, code);
}

export async function runLiveCheck(root: string, o: { site: unknown; code: unknown; login?: boolean; targets: LiveTargets }, check: typeof checkLive = checkLive): Promise<SecurityOverview> {
  const site = (await liveSites(root)).find((s) => s === o.site);
  if (!site) throw new Error("This address is not one of the project's own sites. Add it under Domains first.");
  if (!isCode(o.code)) throw new Error("Add the proof file first");
  const at = Date.now();
  const hosts = new Set((await liveSites(root)).map((x) => new URL(x).host));
  const result = await check(site, o.code, o.targets, { login: o.login === true }).then(
    (r) => ({ ...r, site }),
    (e: Error) => ({ error: e.message }),
  );
  // What was not looked at this time, also of another site of the project, stays as it was; a site that left the list goes with it.
  await saveRun(root, "live", result, { at, seen: "error" in result ? undefined : (f) => result.looked(f) || !f.url || (!hosts.has(new URL(f.url).host) && !f.key.startsWith("live:supabase")) });
  if ("error" in result) throw new Error(result.error);
  return readSecurity(root);
}
