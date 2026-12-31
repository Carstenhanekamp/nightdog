import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { expect, it } from "vitest";
import { pluginFor, pluginVersion, pluginZip } from "./index.ts";
import { pluginSource } from "./source.ts";

const key = "a".repeat(64);

it("puts only the hash of the key and the host in the plugin", () => {
  const text = pluginFor("example.com", key);
  expect(text).toContain(createHash("sha256").update(`${key}:example.com`).digest("hex"));
  expect(text).not.toContain(key);
  expect(pluginFor("www.example.com", key)).not.toBe(text);
});

it("says the same version twice", () => {
  expect(pluginSource()).toContain(` * Version:           ${pluginVersion()}\n`);
});

// The promises of plan 0096, as far as text can show them. try.ts runs the plugin itself.
it("takes nothing in but the key, changes nothing and calls nobody", () => {
  const code = pluginSource().replace(/^\s*\/\/.*$/gm, "");
  expect(code).not.toMatch(/\$_(?:GET|POST|REQUEST|COOKIE|FILES|SERVER)|get_param|get_body|get_json|php:\/\/input/);
  expect([...code.matchAll(/get_header\( '([^']+)' \)/g)].map((m) => m[1]).sort()).toEqual(["x-forwarded-proto", "x-nightdog-key", "x-nightdog-key"]);
  expect(code).not.toMatch(/\b(?:(?:update|add|delete|set)_(?!action)\w+|wp_(?:insert|update|delete|remote|schedule|mail)\w*|file_put_contents|fopen|fwrite|curl_\w+|eval|\w*exec|system|include(?:_once)?)\s*\(|\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP)\b/);
  expect([...code.matchAll(/require_once (.+);/g)].map((m) => m[1])).toEqual(["ABSPATH . 'wp-admin/includes/plugin.php'"]);
  expect(code).not.toMatch(/user_pass|'password'|verifier/);
  expect(code).toContain(" * Update URI:        false\n");
});

it("makes a zip that other programs can read", () => {
  const zip = pluginZip("example.com", key);
  const text = pluginFor("example.com", key);
  expect(zip.subarray(30, 51).toString()).toBe("nightdog/nightdog.php");
  expect(zip.readUInt32LE(14)).toBe(crc32(text));
  expect(zip.readUInt32LE(zip.length - 6)).toBe(51 + Buffer.byteLength(text)); // where the list starts
  if (process.platform === "win32") return;
  const file = join(mkdtempSync(join(tmpdir(), "nightdog-zip-")), "p.zip");
  writeFileSync(file, zip);
  expect(execFileSync("unzip", ["-p", file, "nightdog/nightdog.php"], { encoding: "utf8" })).toBe(text);
});
