import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { errorOf, failReason, leaveAppImage, readShellPath, runPackage, runScript } from "./scripts.ts";

it("runs a real script, and a signal ends the script's children too", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-script-"));
  writeFileSync(join(root, "late.mjs"), `import { writeFileSync } from "node:fs"; console.log("bezig"); setTimeout(() => writeFileSync("late.txt", "x"), 4000);`);
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { ok: "node -e \"console.log('hoi')\"", late: "node late.mjs", "bad;rm": "x" } }));
  await expect(runScript(root, "bad;rm")).rejects.toThrow("Unknown script");
  expect(await runScript(root, "ok")).toMatchObject({ ok: true, tail: expect.stringContaining("hoi") });

  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1500);
  expect((await runPackage("npm", ["run", "late"], root, stop.signal)).code).not.toBe(0);
  await new Promise((r) => setTimeout(r, 4000));
  expect(existsSync(join(root, "late.txt"))).toBe(false);
}, 30_000);

it("says so when the package manager is missing", async () => {
  const { code, output } = await runPackage("geen-pakketbeheer", ["install"], tmpdir());
  expect(code).not.toBe(0);
  if (process.platform !== "win32") expect(output).toBe("geen-pakketbeheer not found");
});

it.skipIf(process.platform === "win32")("reads the PATH from the user's shell, and goes on without an answer", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-shell-"));
  const shell = (name: string, body: string) => {
    const file = join(root, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  // Startup files that print something and leave a process behind with the output open.
  expect(await readShellPath(shell("noisy", 'echo "Welcome back"; sleep 20 & PATH="/my/nvm/bin:$PATH"; eval "$2"'))).toMatch(/^\/my\/nvm\/bin:/);
  expect(await readShellPath(shell("silent", "exit 0"))).toBeUndefined();
  expect(await readShellPath(join(root, "missing"))).toBeUndefined();
  const start = Date.now();
  expect(await readShellPath(shell("stuck", "sleep 20"), 300)).toBeUndefined();
  expect(Date.now() - start).toBeLessThan(5000);
});

// A process group is a Unix idea; on Windows taskkill /F ends the tree at once.
it.skipIf(process.platform === "win32")("never hangs on a script that ignores the signal or leaves a process behind", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-hang-"));
  writeFileSync(join(root, "deaf.mjs"), `process.on("SIGTERM", () => {}); setTimeout(() => {}, 60_000);`);
  writeFileSync(join(root, "left.mjs"), `import { spawn } from "node:child_process"; spawn(process.execPath, ["-e", "setTimeout(() => {}, 12_000)"], { detached: true, stdio: "inherit" }).unref(); console.log("klaar");`);
  // A server left in the background goes when the script is done, so it holds no port for the next one.
  writeFileSync(join(root, "server.mjs"), `import { writeFileSync } from "node:fs"; setTimeout(() => writeFileSync("server.txt", "x"), 5000);`);
  await runPackage("sh", ["-c", `"${process.execPath}" server.mjs & echo klaar`], root);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 800);
  const start = Date.now();
  expect((await runPackage(process.execPath, ["deaf.mjs"], root, stop.signal)).code).not.toBe(0);
  expect(await runPackage(process.execPath, ["left.mjs"], root)).toMatchObject({ code: 0, output: "klaar\n" });
  expect(Date.now() - start).toBeLessThan(10_000);
  await new Promise((r) => setTimeout(r, 2500));
  expect(existsSync(join(root, "server.txt"))).toBe(false);
}, 30_000);

it("says why an install failed instead of where the log is", () => {
  const log = "npm error A complete log of this run can be found in: /x/debug-0.log";
  const script = ["npm warn deprecated x", "npm error code 1", "npm error path /p/node_modules/esbuild", "npm error command failed", "npm error command sh -c node install.js", "npm error     throw new Error(`Expected ${a}`);", "npm error           ^", "npm error", 'npm error Error: Expected "0.25.12" but got "0.28.2"', "npm error", "npm error Node.js v22.0.0", log];
  expect(failReason(script.join("\n"))).toBe('Error: Expected "0.25.12" but got "0.28.2"');
  expect(failReason(["npm error code EUSAGE", "npm error", "npm error `npm ci` can only install packages when they are in sync.", "npm error", 'npm error Run "npm help ci" for more info', log].join("\n"))).toBe("`npm ci` can only install packages when they are in sync.");
  expect(failReason("Lockfile is there\n ERR_PNPM_OUTDATED_LOCKFILE  Cannot install\n\nNote: more")).toBe("ERR_PNPM_OUTDATED_LOCKFILE  Cannot install");
  expect(failReason("pnpm not found")).toBe("pnpm not found");
  expect(failReason("")).toBe("");
});

it("finds the error itself in the output of a check", () => {
  expect(errorOf("> tsc\n\npayload.config.ts(15,3): error TS2322: Type 'string | undefined' is not assignable to type 'string'.")).toBe("error TS2322: Type 'string | undefined' is not assignable to type 'string'.");
  expect(errorOf("/p/src/a.ts\n  3:7  error  'x' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem (1 error, 0 warnings)\n[ELIFECYCLE] Command failed with exit code 1.")).toBe("'x' is assigned a value but never used no-unused-vars");
  expect(errorOf('FAIL a.test.ts\nAssertionError: expected 1 to be 2\n  1| import { expect } from "vitest";\n ❯ a.test.ts:3:5')).toBe("AssertionError: expected 1 to be 2");
  expect(errorOf("./app/page.tsx\nModule not found: Can't resolve './x'\n[ELIFECYCLE] Command failed")).toBe("Module not found: Can't resolve './x'");
  expect(errorOf("./app/page.tsx:3:10\nType error: Cannot find name 'x'.")).toBe("Type error: Cannot find name 'x'.");
  expect(errorOf("TypeError: x is not a function\n    at src/a.ts:12:3")).toBe("TypeError: x is not a function");
  expect(errorOf("something broke")).toBe("something broke");
  expect(errorOf("")).toBeUndefined();
});

it("leaves the libraries of the AppImage, and keeps the user's own", () => {
  const own = { APPDIR: "/tmp/.mount_N", PYTHONHOME: "/tmp/.mount_N/usr/", LD_LIBRARY_PATH: "/tmp/.mount_N/usr/lib/:/tmp/.mount_N/lib64/:/opt/cuda/lib" };
  leaveAppImage(own);
  expect(own).toEqual({ APPDIR: "/tmp/.mount_N", LD_LIBRARY_PATH: "/opt/cuda/lib" });
  const none = { APPDIR: "/tmp/.mount_N", LD_LIBRARY_PATH: "/tmp/.mount_N/usr/lib/:" };
  leaveAppImage(none);
  expect(none).toEqual({ APPDIR: "/tmp/.mount_N" });
  const other = { PYTHONHOME: "/opt/python", LD_LIBRARY_PATH: "/opt/lib" };
  leaveAppImage(other);
  expect(other).toEqual({ PYTHONHOME: "/opt/python", LD_LIBRARY_PATH: "/opt/lib" });
});
