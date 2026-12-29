// Makes latest.json, the file installed apps look at for a new version (plan 0087).
// node apps/desktop/scripts/update-feed.mjs <folder with the files and their .sig> <owner/repo>
// Refuses a signature the public key in tauri.conf.json does not accept: installed apps would refuse that update too.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const FILES = { "darwin-aarch64": "_aarch64.app.tar.gz", "windows-x86_64": "_x64-setup.exe", "linux-x86_64": "_amd64.AppImage" };

// Tauri stores minisign's text files as base64; the second line holds algorithm (2), key id (8) and the key or signature.
const line2 = (text) => Buffer.from(Buffer.from(text.trim(), "base64").toString().split("\n")[1] ?? "", "base64");

export function isSigned(file, signature, pubkey) {
  const key = line2(pubkey);
  const sig = line2(signature);
  if (key.length !== 42 || sig.length !== 74 || sig.toString("latin1", 0, 2) !== "ED" || !key.subarray(2, 10).equals(sig.subarray(2, 10))) return false;
  const ed25519 = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.subarray(10).toString("base64url") }, format: "jwk" });
  return verify(null, createHash("blake2b512").update(file).digest(), ed25519, sig.subarray(10));
}

export function feed(folder, repo, version, pubkey) {
  const names = readdirSync(folder);
  const platforms = {};
  for (const [platform, end] of Object.entries(FILES)) {
    const name = names.find((n) => n === `Nightdog_${version}${end}`);
    if (!name) throw new Error(`No Nightdog_${version}${end} in ${folder}`);
    const signature = readFileSync(join(folder, `${name}.sig`), "utf8").trim();
    if (!isSigned(readFileSync(join(folder, name)), signature, pubkey)) throw new Error(`${name} is not signed with the key that belongs to plugins.updater.pubkey in tauri.conf.json`);
    platforms[platform] = { url: `https://github.com/${repo}/releases/download/v${version}/${name}`, signature };
  }
  return { version, platforms };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder, repo] = process.argv.slice(2);
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const latest = feed(folder, repo, read("../package.json").version, read("../src-tauri/tauri.conf.json").plugins.updater.pubkey);
  writeFileSync(join(folder, "latest.json"), JSON.stringify(latest, null, 2));
  console.log(`latest.json: ${latest.version} for ${Object.keys(latest.platforms).join(", ")}`);
}
