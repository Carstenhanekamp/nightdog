import { readFile, realpath, stat } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { safeLines } from "./issueText.ts";

// The line of an issue with two lines around it, for the app and for the panel in the chat (plan 0077).
export async function readLines(dir: string, file: string, line: number): Promise<{ from: number; lines: string[] } | null> {
  if (!file || !Number.isInteger(line) || line < 1) return null;
  const [base, path] = [await realpath(dir), await realpath(resolve(dir, file)).catch(() => "")];
  // The keys and passwords of a project never go to the screen.
  if (!path.startsWith(base + sep) || /^\.env/.test(basename(path)) || (await stat(path)).size > 2_000_000) return null;
  const all = (await readFile(path, "utf8")).split(/\r?\n/);
  if (line > all.length) return null;
  const from = Math.max(1, line - 2);
  return { from, lines: safeLines(all.slice(from - 1, line + 2), all[from - 2]).map((l) => l.slice(0, 300)) };
}
