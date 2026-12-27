import type { VisitorsOverview, VisitorStats } from "@nightdog/protocol";
import { expect, it } from "vitest";
import { addressOf, setupStep, siteText } from "./visitorsSetup.ts";

it("makes the address from an account name or a pasted address, and from nothing else", () => {
  for (const ok of ["my-shop", " My-Shop ", "my-shop.goatcounter.com", "https://my-shop.goatcounter.com/user/api"]) expect(addressOf(ok)).toBe("https://my-shop.goatcounter.com");
  for (const bad of ["", "my shop", "-shop", "www", "https://evil.example", "shop.goatcounter.com.evil.example", "a@b", "shop/../x"]) expect(addressOf(bad)).toBeUndefined();
});

it("starts at the first step that is not done", () => {
  const config = { provider: "goatcounter" as const, url: "https://shop.goatcounter.com" };
  const stats = (visitors: number): VisitorStats => ({ days: 7, visitors, perDay: [], pages: [], sources: [] });
  const placed: VisitorsOverview["scripts"] = [{ provider: "goatcounter", file: "app/layout.tsx" }];
  expect(setupStep({ scripts: [] }, false)).toBe("account");
  expect(setupStep({ scripts: placed }, false, config.url)).toBe("key");
  expect(setupStep({ config: { url: "https://app.rybbit.io", site: "1" }, scripts: [], stats: stats(9) }, false)).toBe("account"); // Rybbit's numbers say nothing here
  expect(setupStep({ config, scripts: placed }, true)).toBe("key");
  expect(setupStep({ config, scripts: [], stats: stats(0) }, false)).toBe("script");
  expect(setupStep({ config, scripts: placed, stats: stats(0) }, false)).toBe("visit");
  expect(setupStep({ config, scripts: [], stats: stats(3) }, false)).toBe("done");
});

it("says what is missing on the site", () => {
  expect(siteText({ script: false })).toContain("Hosting");
  expect(siteText({ site: "https://shop.example", script: false, error: "HTTP 503" })).toBe("shop.example could not be read: HTTP 503");
  expect(siteText({ site: "https://shop.example", script: false })).toContain("not on shop.example yet");
  expect(siteText({ site: "https://shop.example", script: true })).toContain("no visit has been counted");
});
