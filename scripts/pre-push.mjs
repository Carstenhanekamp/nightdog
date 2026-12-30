// Runs before `git push` (decision 0137): what CI would find, a few minutes earlier, and a key before it is public.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { scannerPath } from "../packages/adapters/src/scanners.ts";

// Git gives one line per branch: <local ref> <local commit> <remote ref> <remote commit>. Deleting a branch has no commit.
const commits = readFileSync(0, "utf8").split("\n").map((line) => line.split(" ")[1]).filter((sha) => sha && !/^0+$/.test(sha));
if (!commits.length) process.exit(0);

// Git tells a hook which repository it works in. The tests make their own ones and must never touch this one.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

const run = (name, command) =>
  new Promise((done) => {
    let out = "";
    const child = spawn(command, { env, shell: true });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (out += data));
    child.on("close", (code) => {
      console.log(`${code ? "failed" : "ok"}: ${name}`);
      done(code ? `\n${name}\n${out.trimEnd().split("\n").slice(-60).join("\n")}` : "");
    });
  });

const jobs = [run("guard", "node scripts/guard.mjs"), run("typecheck", "pnpm typecheck"), run("tests", "pnpm test")];
const gitleaks = scannerPath("gitleaks");
if (gitleaks) jobs.push(run("secret scan", `"${gitleaks}" git --redact --verbose --no-color --no-banner --log-opts="${commits.join(" ")} --not --remotes" .`));
else console.log("skipped: secret scan, Gitleaks is not installed (Nightdog installs it under Security)");

console.log("Checking before the push, about a minute");
const failed = (await Promise.all(jobs)).filter(Boolean);
if (failed.length) {
  console.log(`${failed.join("\n")}\n\nNot pushed.`);
  process.exit(1);
}
