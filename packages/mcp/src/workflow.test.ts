import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitBranch, GitOverview } from "@nightdog/protocol";
import { placeOf } from "@nightdog/adapters";
import { expect, it } from "vitest";
import { formatWorkflow, readWorkflow, syncAgents } from "./workflow.ts";

const branch = (name: string, over: Partial<GitBranch> = {}): GitBranch => ({ name, head: "aaa", subject: "", author: "", who: "you", date: 0, current: false, ahead: 0, behind: 0, ...over });
const plan = (n: string, step: string, branchName?: string, status = "approved") => `---\nstatus: ${status}\nstep: ${step}\n${branchName ? `branch: ${branchName}\n` : ""}---\n\n# Plan ${n}: Feature ${n}\n`;

it("finds running features with their step and checklist, and keeps AGENTS.md in sync", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-wf-"));
  mkdirSync(join(root, ".nightdog", "plans"), { recursive: true });
  writeFileSync(join(root, ".nightdog", "plans", "0001-blog.md"), plan("0001", "check", "feat/blog"));
  writeFileSync(join(root, ".nightdog", "plans", "0002-done.md"), plan("0002", "ship", "feat/done")); // merged: no commits ahead
  writeFileSync(join(root, ".nightdog", "plans", "0003-idea.md"), plan("0003", "design", undefined, "draft"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { lint: "eslint .", typecheck: "tsc", "bad;rm": "x" } }));
  for (const [name, desc] of [["test", "Tests last"], ["design", "Plan first"], ["build", "Own branch"]]) {
    mkdirSync(join(root, ".claude", "skills", name), { recursive: true });
    writeFileSync(join(root, ".claude", "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${desc}\n---\n`);
  }
  const git: GitOverview = { defaultBranch: "main", branches: [branch("main"), branch("feat/blog", { ahead: 12, current: true, head: "c1", ci: "failed" }), branch("feat/done")] } as unknown as GitOverview;

  const o = await readWorkflow(root, git);
  expect(o.features.map((f) => f.title)).toEqual(["Feature 0001", "Feature 0003"]);
  const blog = o.features[0];
  expect(blog.steps.map((s) => `${s.id}:${s.state}:${s.note ?? ""}`)).toEqual(["design:done:approved", "build:done:12 commits", "check:current:2 open", "test:todo:", "ship:todo:"]);
  expect(blog.checks.map((c) => `${c.label}:${c.state}`)).toEqual(["CI:error", "Review of the diff:none"]);
  expect(o.skills.map((s) => s.name)).toEqual(["design", "build", "test"]);
  expect(o.agents).toBe("missing");

  // AGENTS.md: written at the end, then in place; other text stays.
  writeFileSync(join(root, "AGENTS.md"), "# Rules\r\n\r\nBe kind.\r\n");
  await syncAgents(root);
  expect((await readWorkflow(root, git)).agents).toBe("synced");
  const text = readFileSync(join(root, "AGENTS.md"), "utf8");
  expect(text.startsWith("# Rules\r\n\r\nBe kind.\r\n\r\n<!-- nightdog:workflow:start -->")).toBe(true);
  expect(text).toContain("1. **design**: Plan first\r\n2. **build**: Own branch");
  const dutch = text.replace("## Workflow", "## Werkwijze").replace("Follow these steps, in this order, for every change. Claude Code loads them as skills from `.claude/skills/`.", "Volg bij elke wijziging deze stappen, in deze volgorde. Claude Code laadt ze als skills uit `.claude/skills/`.");
  writeFileSync(join(root, "AGENTS.md"), dutch);
  expect((await readWorkflow(root, git)).agents).toBe("synced"); // the Dutch block from before plan 0064
  writeFileSync(join(root, "AGENTS.md"), text);
  writeFileSync(join(root, ".claude", "skills", "test", "SKILL.md"), "---\nname: test\ndescription: Changed\n---\n");
  expect((await readWorkflow(root, git)).agents).toBe("outdated");
  await syncAgents(root);
  expect(readFileSync(join(root, "AGENTS.md"), "utf8").match(/nightdog:workflow:start/g)).toHaveLength(1);

  expect(formatWorkflow(o).split("\n")[0]).toBe("2 running features. Skills: design, build, test; AGENTS.md block missing; ci: missing.");
  expect(formatWorkflow(o, undefined, "Frontend only").split("\n")[0]).toContain("Skills: design, build, test (template: Frontend only);");
  expect(formatWorkflow(o, "blog")).toContain("FAIL CI  failed");
  expect(formatWorkflow(o, "nope")).toContain("No running feature matches nope");
});

it("finds file and line in common outputs", () => {
  expect(placeOf("src/a.ts:12:5 - error TS1")).toBe("src/a.ts:12");
  expect(placeOf("  ./components/Nav.tsx:3:1  Error: x")).toBe("components/Nav.tsx:3");
  expect(placeOf(" FAIL  tests/x.test.ts > y\n ❯ tests/x.test.ts:8:20")).toBe("tests/x.test.ts:8");
  expect(placeOf("all good")).toBeUndefined();
});
