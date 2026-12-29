// Starts the sidecar of a finished build and asks for its MCP server: `node check-app.mjs <path to nightdog or the AppImage>`.
// Signing (macOS) or packing (AppImage) can break the binary without an error in the build (decision 0131).

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import pkg from "../package.json" with { type: "json" };

const bin = resolve(process.argv[2]);
const child = spawn(bin, ["mcp"], { cwd: tmpdir(), stdio: ["pipe", "pipe", "inherit"], timeout: 60_000 });
const first = new Promise((done, fail) => {
  createInterface({ input: child.stdout }).once("line", done);
  child.once("error", fail);
  child.once("exit", (code, signal) => fail(new Error(`${bin} stopped without an answer (${signal ?? code})`)));
});
child.stdin.on("error", () => {}); // a crash is reported by exit
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check-app", version: "1" } } }) + "\n");
const { serverInfo } = JSON.parse(await first).result;
// Codex passes no folder: the server must run where it was started, also from an AppImage.
if (process.platform === "linux") assert.equal(readlinkSync(`/proc/${child.pid}/cwd`), realpathSync(tmpdir()));
child.kill();
assert.deepEqual([serverInfo.name, serverInfo.version], ["nightdog", pkg.version]);

if (bin.endsWith(".AppImage")) {
  console.log(`check-app: ok (AppImage, nightdog ${serverInfo.version})`);
  process.exit(); // esbuild sits inside; checked in the unpacked one
}

const exe = process.platform === "win32" ? ".exe" : "";
const esbuild = execFileSync(join(dirname(bin), `nightdog-esbuild${exe}`), ["--version"], { encoding: "utf8" }).trim();
console.log(`check-app: ok (nightdog ${serverInfo.version}, esbuild ${esbuild})`);
