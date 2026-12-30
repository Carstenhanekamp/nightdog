// Turns on the hooks in .githooks after `pnpm install` (decision 0137). A folder someone set up themselves stays.
import { spawnSync } from "node:child_process";

const git = (...args) => spawnSync("git", args, { encoding: "utf8" });
if (git("rev-parse", "--git-dir").status === 0 && !git("config", "core.hooksPath").stdout.trim()) git("config", "--local", "core.hooksPath", ".githooks");
