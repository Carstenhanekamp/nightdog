import { expect, it } from "vitest";
import { fileValue, writePrompt } from "./ContentFiles.tsx";

it("turns what the form gives back into the file's own kind of value", () => {
  const date = (value: string) => ({ name: "date", type: "date" as const, value });
  expect(fileValue(date("2026-01-02"), new Date(2026, 4, 6, 12).toISOString())).toBe("2026-05-06");
  expect(fileValue(date("2026-01-02T08:00:00Z"), new Date(2026, 4, 6, 12).toISOString())).toBe("2026-05-06T08:00:00Z");
  expect(fileValue(date("2026-01-02"), null)).toBe("2026-01-02");
  const order = { name: "order", type: "number" as const, value: 1 };
  expect([fileValue(order, "2,5"), fileValue(order, "x"), fileValue(order, null)]).toEqual([2.5, "x", ""]);
});

it("sends the agent to the open pull request, else to a new one", () => {
  const file = { path: "content/blog/a.mdx", from: "base" as const, branch: "main" };
  expect(writePrompt("shop", file)).toContain("Make a pull request.");
  expect(writePrompt("shop", { ...file, from: "pull", branch: "nightdog/content-a-1", pull: { number: 7, url: "" } })).toContain('branch "nightdog/content-a-1" of pull request 7: commit there');
});
