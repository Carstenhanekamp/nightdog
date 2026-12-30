import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { parse, resolve } from "node:path";

// Some AI tools start the server outside the project: Freebuff's desktop app in the home folder, others in the root of
// the disk (plan 0088). That is no project, and reading it as one would go through everything the user has.
export const NO_PROJECT = "Which project? Nightdog was started outside a project. Give path: the full path of the project folder.";

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};
export const isNoProject = (path: string): boolean => {
  const dir = real(path);
  return dir === parse(dir).root || dir === real(homedir());
};
