import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { pluginSource } from "./source.ts";

// The plugin that lets Nightdog read who has access to a WordPress site (plan 0096, decision 0142).

export const pluginVersion = (): string => /^const NIGHTDOG_VERSION = '([\d.]+)';$/m.exec(pluginSource())![1]!;

// The plugin for one site. Only the hash of the key goes in, together with the host, so the file is no secret and works nowhere else.
export function pluginFor(host: string, key: string): string {
  const text = pluginSource().replace("{{KEY_HASH}}", createHash("sha256").update(`${key}:${host}`).digest("hex"));
  if (text.includes("{{")) throw new Error("The plugin was not filled in");
  return text;
}

// A zip with one file, not compressed: all that WordPress needs, without a package for it.
export function zipOf(path: string, text: string, at = new Date()): Buffer {
  const [name, data] = [Buffer.from(path), Buffer.from(text)];
  const both = Buffer.alloc(26); // what the entry and the list at the end have in common
  both.writeUInt16LE(20, 0); // version 2.0
  both.writeUInt16LE((at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), 6);
  both.writeUInt16LE(((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(), 8);
  both.writeUInt32LE(crc32(data), 10);
  both.writeUInt32LE(data.length, 14);
  both.writeUInt32LE(data.length, 18);
  both.writeUInt16LE(name.length, 22);
  const entry = Buffer.concat([Buffer.from("PK\x03\x04"), both, name, data]);
  const list = Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), both, Buffer.alloc(14), name]);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06");
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(entry.length, 16);
  return Buffer.concat([entry, list, end]);
}

export const pluginZip = (host: string, key: string): Buffer => zipOf("nightdog/nightdog.php", pluginFor(host, key));
