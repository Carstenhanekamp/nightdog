import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scannerPath } from "./scanners.ts";
import { SEMGREP_RULES } from "./semgrepRules.ts";

const fixtures = join(import.meta.dirname, "..", "..", "..", "fixtures", "semgrep-rules");
const rules = SEMGREP_RULES.rules as Record<string, any>[];
const names = (kind: "bad" | "ok") => readdirSync(join(fixtures, kind)).sort();
const semgrep = scannerPath("semgrep"); // not in CI: there only the shape of the rules is checked

/** `rule file:line` for each line that ends in `// finds`; `// finds: rule` when the file has another name than the rule. */
const expected = () =>
  names("bad").flatMap((file) =>
    readFileSync(join(fixtures, "bad", file), "utf8").split("\n").flatMap((line, i) => {
      const found = line.match(/\/\/ finds(?:: (\S+))?$/);
      return found ? [`${found[1] ?? file.replace(/\.tsx?$/, "")} bad/${file}:${i + 1}`] : [];
    }),
  );

/** Every text in a rule, however deep. */
const strings = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);

describe("Nightdog's Semgrep rules", () => {
  it("have unique plain ids and every field Semgrep needs", () => {
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of rules) {
      expect(r.id).toMatch(/^[a-z]+(-[a-z]+)+$/);
      expect(["ERROR", "WARNING", "INFO"]).toContain(r.severity);
      expect(r.languages).toEqual(["javascript", "typescript"]);
      if (r.mode === "taint") {
        expect(r["pattern-sources"].length, r.id).toBeGreaterThan(0);
        expect(r["pattern-sinks"].length, r.id).toBeGreaterThan(0);
        for (const sink of r["pattern-sinks"]) expect(strings(sink).join("\n"), r.id).toContain("$X");
      } else expect(r.patterns.length, r.id).toBeGreaterThan(0);
    }
  });

  it("say what is wrong in one short sentence, and then how to fix it", () => {
    for (const r of rules) {
      const [title, ...rest] = String(r.message).split(/(?<=\.)\s/); // the split that makes the title of an issue
      expect(title.length, r.id).toBeLessThanOrEqual(100);
      expect(title, r.id).toMatch(/^[A-Z].*\.$/);
      expect(rest.length, r.id).toBeGreaterThanOrEqual(1);
      expect(r.message.length, r.id).toBeLessThanOrEqual(300);
    }
  });

  it("each have a file that must be found and one that must stay quiet", () => {
    for (const { id } of rules) {
      expect(expected().some((e) => e.startsWith(`${id} `)), id).toBe(true);
      expect(names("ok").some((f) => f.replace(/\.tsx?$/, "") === id), id).toBe(true);
    }
  });

  it.skipIf(!semgrep)("find every planted mistake and nothing else", () => {
    const dir = mkdtempSync(join(tmpdir(), "nightdog-rules-"));
    try {
      const config = join(dir, "nightdog.json");
      writeFileSync(config, JSON.stringify(SEMGREP_RULES));
      const out = execFileSync(semgrep!, ["scan", "--config", config, "--json", "--metrics=off", "--disable-version-check", "--no-git-ignore", "--quiet", "."], { cwd: fixtures, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const report = JSON.parse(out);
      expect(report.errors).toEqual([]);
      // Semgrep fills in $NAMES in a message; a $1 in ours once came out as the visitor's code.
      for (const x of report.results) expect(x.extra.message).toBe(rules.find((r) => x.check_id.endsWith(`.${r.id}`))?.message);
      const found = report.results.map((r: any) => `${r.check_id.split(".").pop()} ${r.path.replaceAll("\\", "/")}:${r.start.line}`);
      expect([...new Set(found)].sort()).toEqual(expected().sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
