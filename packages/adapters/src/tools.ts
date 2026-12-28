import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";

// Free tools Nightdog installs on the user's click: the scanners (plan 0032) and GitHub's CLI (plan 0086).

// Nightdog's own tools folder: app data, not the cache, so the OS does not clear it.
export function toolsDir(): string {
  if (process.env.NIGHTDOG_TOOLS_DIR) return process.env.NIGHTDOG_TOOLS_DIR; // tests
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "nightdog", "tools");
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "nightdog", "tools");
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "nightdog", "tools");
}

export const tooLong = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export const run = (bin: string, args: string[], cwd: string, timeout = 10 * 60_000) =>
  new Promise<string>((resolve, reject) =>
    execFile(bin, args, { cwd, timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      error ? reject(new Error(tooLong(String(stderr || error.message).trim().split("\n").pop() ?? "", 200))) : resolve(stdout),
    ),
  );

// member: where the program is inside the archive, when it is not at the top.
export type Asset = { url: string; sha256: string; archive: boolean; member?: string };

// Downloads one program, checks it against the SHA-256 in the code (decision 0034) and puts it in toolsDir()/bin.
export async function installBinary(program: string, asset: Asset, opts: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<void> {
  const limit = AbortSignal.timeout(5 * 60_000);
  const res = await (opts.fetch ?? fetch)(asset.url, { signal: opts.signal ? AbortSignal.any([opts.signal, limit]) : limit });
  if (!res.ok) throw new Error(`Downloading ${program} failed (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) throw new Error(`Download of ${program} does not match the checksum; nothing installed`);
  const name = process.platform === "win32" ? `${program}.exe` : program;
  const member = asset.member ?? name;
  const tmp = await mkdtemp(join(tmpdir(), "nightdog-tool-"));
  try {
    const file = join(tmp, asset.archive ? basename(asset.url) : name);
    await writeFile(file, bytes);
    // Windows' own tar (bsdtar) reads zip; a GNU tar from Git or MSYS does not
    if (asset.archive) await run(process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", file, "-C", tmp, member], tmp);
    const made = join(tmp, ...(asset.archive ? member.split("/") : [name]));
    await chmod(made, 0o755);
    const bin = join(toolsDir(), "bin");
    await mkdir(bin, { recursive: true });
    const target = join(bin, name);
    // rename fails across disks; then copy next to the target first, so a broken copy never has the real name
    await rename(made, target).catch(async () => (await writeFile(`${target}.tmp`, await readFile(made), { mode: 0o755 }), await rename(`${target}.tmp`, target)));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
