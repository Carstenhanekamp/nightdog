import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { connectVisitors, disconnectVisitors, formatVisitors, readVisitorDetails, readVisitors, readVisitorsSite } from "./visitors.ts";

const fixtures = fileURLToPath(new URL("../../../fixtures/rybbit/", import.meta.url));
const answer = (name: string) => JSON.parse(readFileSync(join(fixtures, `${name}.json`), "utf8"));
const recorded = async (url: string) => {
  const u = new URL(url);
  return answer(u.pathname.endsWith("/overview") ? "overview" : u.pathname.endsWith("/time-series") ? "time-series" : `metric-${u.searchParams.get("parameter")}`);
};

it("connects only when Rybbit accepts the key, then reads with the key per call", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-visit-"));
  expect(formatVisitors(await readVisitors(root, []))).toMatch(/^Visitor stats not connected\. No analytics script/);
  await expect(connectVisitors(root, [], { url: "http://stats.example.com", site: "3", key: "k" }, 7, recorded)).rejects.toThrow(/https/);
  await expect(connectVisitors(root, [], { url: `https://stats.example.com/${"a".repeat(200)}`, site: "3", key: "k" }, 7, recorded)).rejects.toThrow(/too long/);
  await expect(connectVisitors(root, [], { url: "https://stats.example.com", site: "3", key: "bad" }, 7, () => Promise.reject(new Error("Rybbit refused the API key")))).rejects.toThrow(/refused/);
  expect((await readVisitors(root, [])).config).toBeUndefined(); // nothing saved after a refusal

  const o = await connectVisitors(root, [], { url: "https://stats.example.com/", site: "3", key: "k" }, 30, recorded);
  expect(o.config).toEqual({ url: "https://stats.example.com", site: "3" });
  expect(o.stats?.days).toBe(30);
  expect(readFileSync(join(root, ".nightdog", "config.json"), "utf8")).not.toContain("\"k\""); // the key is never written

  expect((await readVisitors(root, [])).stats).toBeUndefined(); // no key, no numbers
  const text = formatVisitors(await readVisitors(root, [], "k", 7, recorded));
  expect(text.split("\n")[0]).toBe("Rybbit stats.example.com, site 3, last 7 days");
  expect(text).toContain("1,290 visitors · 4,870 pageviews · 1,620 sessions · bounce 42% · avg visit 2m 34s");
  expect(text).toContain("Top sources: google.com 640 · (direct) 410");
  expect(formatVisitors(await readVisitors(root, [], "k", 7, () => Promise.reject(new Error("Rybbit could not be reached"))))).toBe("Rybbit stats.example.com, site 3: Rybbit could not be reached.");
  expect(formatVisitors(await readVisitors(root, [], "k", 7, () => Promise.reject(new Error("Rybbit answered with HTTP 502"))))).toContain("Rybbit answered with HTTP 502");
  expect(formatVisitors(await readVisitors(root, []), true)).toContain("not readable here");

  await disconnectVisitors(root);
  expect((await readVisitors(root, [])).config).toBeUndefined();
});

it("connects GoatCounter without a site ID and answers in visits", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-visit-"));
  const goat = async (url: string) => JSON.parse(readFileSync(join(fixtures, "..", "goatcounter", `${new URL(url).pathname.split("/").at(-1)}.json`), "utf8"));
  const input = { provider: "goatcounter", url: "https://shop.goatcounter.com/", key: "k" };
  await expect(connectVisitors(root, [], input, 7, () => Promise.reject(new Error("GoatCounter refused the API key")))).rejects.toThrow(/refused/);
  expect((await readVisitors(root, [])).config).toBeUndefined();
  expect((await connectVisitors(root, [], input, 7, goat)).config).toEqual({ provider: "goatcounter", url: "https://shop.goatcounter.com" });
  const text = formatVisitors(await readVisitors(root, [], "k", 7, goat), false, await readVisitorDetails(root, "k", 7, goat));
  expect(text.split("\n")).toEqual([
    "GoatCounter shop.goatcounter.com, last 7 days",
    "400 visits (a person counts once per page), 0% against the 7 days before",
    "Top pages: / 210 · /pricing 96",
    "Top sources: Google 120 · (direct) 88",
    "Countries: Netherlands 240 · Belgium 100 · (unknown) 60",
    "Devices: Computers 260 · Phones 130 · (unknown) 10",
    "Browsers: Chrome 250 · Safari 150",
    "Systems: macOS 220 · iOS 100 · Windows 80",
  ]);
});

it("looks for the script on the production site", async () => {
  const root = mkdtempSync(join(tmpdir(), "nightdog-visit-"));
  const config = (extra: object) => (mkdirSync(join(root, ".nightdog"), { recursive: true }), writeFileSync(join(root, ".nightdog", "config.json"), JSON.stringify({ visitors: { provider: "goatcounter", url: "https://shop.goatcounter.com" }, ...extra })));
  const web = (status: number, body: string) => ({ get: async (url: string) => ({ status, url, hops: 0, headers: {}, body }) });
  config({});
  expect(await readVisitorsSite(root, web(200, ""))).toEqual({ script: false });
  config({ domains: ["shop.example"] });
  expect(await readVisitorsSite(root, web(200, '<meta name="goatcounter" content="https://shop.goatcounter.com"/>'))).toEqual({ site: "https://shop.example", script: true });
  expect(await readVisitorsSite(root, web(200, '<meta name="goatcounter" content="https://other.goatcounter.com"/>'))).toEqual({ site: "https://shop.example", script: false });
  expect(await readVisitorsSite(root, web(503, ""))).toMatchObject({ script: false, error: "HTTP 503" });
  expect(await readVisitorsSite(root, { get: () => Promise.reject(new Error("fetch failed")) })).toMatchObject({ script: false, error: "fetch failed" });
});
