import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { installScript } from "./install-script.mjs";

// The real script in a folder of its own, with stand-ins for what only a Mac has. The Mac build runs it for real (release.yml).
describe.skipIf(process.platform === "win32")("install.sh", () => {
  let root: string, apps: string, archive: string, script: string;
  const stub = (name: string, body: string) => (writeFileSync(join(root, "bin", name), `#!/bin/sh\n${body}\n`), chmodSync(join(root, "bin", name), 0o755));
  const app = (folder: string, text: string) => (mkdirSync(join(folder, "Nightdog.app"), { recursive: true }), writeFileSync(join(folder, "Nightdog.app", "version"), text));
  const run = (text = script) => spawnSync("/bin/sh", { input: text, encoding: "utf8", env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } });
  const installed = () => readFileSync(join(apps, "Nightdog.app", "version"), "utf8");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "nightdog-install-"));
    apps = join(root, "Applications");
    for (const f of ["bin", "Applications"]) mkdirSync(join(root, f));
    stub("uname", "echo Darwin");
    stub("sysctl", "echo 1");
    stub("sw_vers", "echo 12.7.1");
    stub("pgrep", "exit 1");
    stub("codesign", "exit 0");
    stub("open", `echo "$1" > "${join(root, "opened")}"`);
    app(join(root, "new"), "new");
    archive = join(root, "app.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", join(root, "new"), "Nightdog.app"]);
    script = installScript(archive, pathToFileURL(root).href).replace('apps="/Applications"', `apps="${apps}"`);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("installs, replaces an older version, opens it and leaves nothing behind", () => {
    expect(script).not.toMatch(/@[A-Z0-9]+@/);
    expect(run()).toMatchObject({ status: 0 });
    expect(installed()).toBe("new");
    writeFileSync(join(apps, "Nightdog.app", "version"), "old");
    expect(run()).toMatchObject({ status: 0 });
    expect(installed()).toBe("new");
    expect(readdirSync(apps)).toEqual(["Nightdog.app"]);
    expect(readFileSync(join(root, "opened"), "utf8").trim()).toBe(join(apps, "Nightdog.app"));
  });

  it.each([
    ["another system", () => stub("uname", "echo Linux"), "for a Mac"],
    ["an Intel Mac", () => stub("sysctl", "exit 1"), "Apple Silicon"],
    ["an old macOS", () => stub("sw_vers", "echo 11.7"), "macOS 12"],
    ["an open Nightdog", () => stub("pgrep", "exit 0"), "Quit Nightdog"],
    ["no download", () => rmSync(archive), "download failed"],
    ["another file", () => writeFileSync(archive, "changed"), "not the file of this release"],
    ["a damaged app", () => stub("codesign", "exit 1"), "damaged"],
    ["a new app that cannot be put in place", () => stub("mv", `case "$1" in */Nightdog.app) [ "$2" = "${join("$APPS", "Nightdog.app")}" ] && exit 1;; esac\nexec /bin/mv "$@"`.replace("$APPS", apps)), "cannot be put in"],
  ])("keeps the version that is there with %s", (_, change, says) => {
    app(apps, "old");
    change();
    const { status, stderr } = run();
    expect([status, stderr]).toEqual([1, expect.stringContaining(says)]);
    expect(installed()).toBe("old");
    expect(readdirSync(apps)).toEqual(["Nightdog.app"]);
    expect(existsSync(join(root, "opened"))).toBe(false);
  });

  it("does nothing when the script itself breaks off", () => {
    app(apps, "old");
    for (const part of [0.3, 0.6, 0.9]) run(script.slice(0, script.length * part));
    run(script.trimEnd().slice(0, -1));
    expect(installed()).toBe("old");
    expect(existsSync(join(root, "opened"))).toBe(false);
  });
});
