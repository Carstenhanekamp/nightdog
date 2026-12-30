import { randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

// Whether a path ("docs/a.md") really is a file of this folder. No link may lead out of it; with exact, no link at all.
export async function isInside(root: string, path: string, exact = false): Promise<boolean> {
  const real = await Promise.all([realpath(root), realpath(join(root, ...path.split("/")))]).catch(() => undefined);
  if (!real) return false;
  const rel = relative(real[0], real[1]);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  const same = (p: string) => p.normalize("NFC").toLowerCase(); // macOS and Windows give the name as it is on the disk
  return !exact || same(rel.split(sep).join("/")) === same(path);
}

// Text into the user's repo through a temporary file with its own name, so a crash or a second writer never
// leaves half a file. The temporary file is removed when the rename fails, so it cannot end up in a commit.
// exclusive: fail when the file already exists (a new decision never replaces another).
// A symlink to a file in the same folder (AGENTS.md → CLAUDE.md) is written through, so it stays a link.
// A link elsewhere is replaced, never followed: a repo must not make Nightdog write outside it.
export async function writeText(link: string, text: string, exclusive = false): Promise<void> {
  const real = exclusive ? link : await realpath(link).catch(() => link);
  const path = dirname(real) === (await realpath(dirname(link)).catch(() => dirname(link))) ? real : link;
  await mkdir(dirname(path), { recursive: true });
  if (exclusive) return writeFile(path, text, { flag: "wx" });
  const tmp = `${path}.${randomUUID()}.tmp`;
  const mode = await stat(path).then((s) => s.mode & 0o777, () => undefined); // a file only its owner may read stays that way
  await writeFile(tmp, text, { mode });
  await renameRetry(tmp, path).catch(async (error) => {
    await rm(tmp, { force: true });
    throw error;
  });
}

// Windows refuses a rename onto a file another process has open for reading (EPERM/EACCES/EBUSY) for a few ms;
// try again briefly, as graceful-fs does, so a reader polling the file does not fail a write.
async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return await rename(from, to);
    } catch (error) {
      if (i >= 20 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((r) => setTimeout(r, 10 * (i + 1)));
    }
  }
}

export const writeJson = (path: string, value: unknown) => writeText(path, JSON.stringify(value, null, 2) + "\n");
