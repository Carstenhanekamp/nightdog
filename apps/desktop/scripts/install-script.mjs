// Fills in install.sh for one release and prints it (plan 0094):
// node install-script.mjs <Nightdog_…_aarch64.app.tar.gz> <address of the folder it is downloaded from>
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import pkg from "../package.json" with { type: "json" };

export function installScript(file, from) {
  const values = { VERSION: pkg.version, URL: `${from}/${basename(file)}`, SHA256: createHash("sha256").update(readFileSync(file)).digest("hex") };
  return readFileSync(new URL("install.sh", import.meta.url), "utf8").replace(/@(VERSION|URL|SHA256)@/g, (_, name) => values[name]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(installScript(process.argv[2], process.argv[3]));
