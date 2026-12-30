import { expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { format } from "./licenses.mjs";

it("puts packages with the same licence text together and names the ones without a text", () => {
  const text = format([
    { name: "b 1", license: "MIT", texts: ["MIT text", "Notice of b"] },
    { name: "a 1", license: "MIT", texts: ["MIT text"] },
    { name: "c 1", license: "ISC", home: "https://c.example", texts: [] },
  ]);
  expect(text.match(/MIT text/g)).toHaveLength(1);
  expect(text).toContain("a 1\nb 1\n\nMIT text");
  expect(text).toContain("b 1\n\nNotice of b");
  expect(text).toContain("c 1\n\nNo licence text in the package. It says: ISC. https://c.example");
});
