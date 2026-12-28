import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { feed, isSigned } from "./update-feed.mjs";

// Made with `tauri signer` and a key that was only for this test and is thrown away.
const PUBKEY = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDZFQjRBOUZBMThDQ0ZDMDEKUldRQi9Nd1krcW0wYnZTVU1HaDZKa0NMT2QrTU11TFg2Mzh2ME0rWGlKNmFrVnI3NXBaOVhseGgK";
const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRQi9Nd1krcW0wYm5yL3ppT1l4ZGhBSy9EMmVkWXI0WXlpR1I5SFl1MHV1K1NGTTBySlFFdVd0L0h2azh0UkpmR25zQkhKNVVUODRWVXBDZDVLMG1Uc05WZ3IyWVdXK2drPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NDk3NDU2CWZpbGU6ZgpBSFZFMjhGU3dPbWhTdk5IK0VPTlZXVWMyTmFOSm5yYlFKdkwwUUpCYmNXajJTNlFPTElYSzcxSXNPOTNwYTg0S2dBK1JQZnJTUTFlSHgxWld0V1NDQT09Cg==";
const FILE = "an update";

describe("isSigned", () => {
  it("accepts what tauri signed and refuses a changed file, another key and no key", () => {
    expect(isSigned(Buffer.from(FILE), SIGNATURE, PUBKEY)).toBe(true);
    expect(isSigned(Buffer.from("an Update"), SIGNATURE, PUBKEY)).toBe(false);
    const other = Buffer.from(PUBKEY, "base64").toString().split("\n");
    const key = Buffer.from(other[1]!, "base64");
    key[5]! ^= 1; // another key id
    expect(isSigned(Buffer.from(FILE), SIGNATURE, Buffer.from([other[0], key.toString("base64"), ""].join("\n")).toString("base64"))).toBe(false);
    expect(isSigned(Buffer.from(FILE), SIGNATURE, "")).toBe(false);
  });
});

describe("feed", () => {
  let folder: string;
  const names = ["Nightdog_0.2.0_aarch64.app.tar.gz", "Nightdog_0.2.0_x64-setup.exe", "Nightdog_0.2.0_amd64.AppImage"];
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "nightdog-feed-"));
    for (const n of names) (writeFileSync(join(folder, n), FILE), writeFileSync(join(folder, n + ".sig"), SIGNATURE + "\n"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("names the file of this version for each system", () => {
    const latest = feed(folder, "me/app", "0.2.0", PUBKEY);
    expect(latest.version).toBe("0.2.0");
    expect(latest.platforms["windows-x86_64"]).toEqual({ url: "https://github.com/me/app/releases/download/v0.2.0/Nightdog_0.2.0_x64-setup.exe", signature: SIGNATURE });
    expect(Object.keys(latest.platforms)).toHaveLength(3);
  });
  it("stops when a system is missing or a signature does not fit", () => {
    expect(() => feed(folder, "me/app", "0.3.0", PUBKEY)).toThrow("No Nightdog_0.3.0");
    writeFileSync(join(folder, names[2]!), "changed");
    expect(() => feed(folder, "me/app", "0.2.0", PUBKEY)).toThrow("not signed with the key");
  });
});
