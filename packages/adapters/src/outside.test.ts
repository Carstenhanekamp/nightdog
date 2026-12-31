import type { WatchFact } from "@nightdog/protocol";
import { describe, expect, it } from "vitest";
import { proofLine } from "./index.ts";
import { lookAt, readOutside, spamIn, type OutsideNet } from "./outside.ts";

const site = "https://a.example.com";
const code = "c".repeat(64);
const html = (body: string, head = "", lang = "nl") => `<!doctype html><html lang="${lang}"><head><title>Titel</title>${head}</head><body>${body}</body></html>`;
const urls = (...paths: string[]) => `<urlset>${paths.map((p) => `<url><loc>${site}${p}</loc></url>`).join("")}</urlset>`;

type Reply = string | { status: number; to?: string; body?: string } | ((asGoogle: boolean) => string);
function net(pages: Record<string, Reply>, more: OutsideNet = {}) {
  const asked: string[] = [];
  const it: OutsideNet = {
    now: () => 1000,
    wait: async () => {},
    resolve: async () => ["93.184.216.34"],
    txt: async () => [],
    fetch: async (url, init) => {
      const path = url.slice(site.length);
      const google = /Googlebot/.test(init.headers["user-agent"]!);
      asked.push((google ? "G " : "") + path);
      const reply = pages[path];
      if (reply === undefined) return new Response("no", { status: 404 });
      const r = typeof reply === "function" ? reply(google) : reply;
      if (typeof r !== "string") return new Response(r.body ?? "", { status: r.status, headers: { "content-type": "text/html", ...(r.to ? { location: r.to } : {}) } });
      return new Response(r, { headers: { "content-type": r.startsWith("<!doctype") ? "text/html" : r.startsWith("<") ? "application/xml" : "text/plain" } });
    },
    ...more,
  };
  return { net: it, asked };
}
const of = (facts: WatchFact[], kind: WatchFact["kind"]) => facts.filter((f) => f.kind === kind).map((f) => f.id);
const page = (facts: WatchFact[], id: string) => facts.find((f) => f.kind === "page" && f.id === id);

describe("lookAt", () => {
  const look = (body: string, url = `${site}/x`, headers: Record<string, string> = { "content-type": "text/html" }, status = 200) => lookAt({ status, headers: new Headers(headers), body, cut: false }, url, 5);

  it("finds spam where a visitor does not see it, and not in ordinary words", () => {
    expect(look(html(`<div style="display:none"><a href="https://x.test/slot-gacor">hier</a></div>`)).page).toMatchObject({ words: ["slot gacor", "gacor"], read: 5 });
    expect(look(html("ok"), `${site}/situs%20slot/`).page).toMatchObject({ words: ["situs slot"] });
    expect(spamIn("Onze specialist zet elk slot online. Bezoek het slot, met bonus.")).toEqual([]);
    expect(spamIn("OnlineCasino en オンラインカジノの")).toEqual(["online casino", "オンラインカジノ", "カジノ"]);
    expect(look("gone, viagra", `${site}/viagra`, { "content-type": "text/html" }, 404).page.words).toEqual([]);
  });

  it.each([
    ["what the page says", html("Gewone tekst", "", "nl-NL"), "nl"],
    ["the script over what the page says", html("これは日本語のページです。安い時計の通販サイトへようこそ、送料無料。"), "ja"],
    ["one of the languages of a script", html("Це звичайна українська сторінка про місто", "", "uk"), "uk"],
    ["nothing when nothing says it", "<!doctype html><html><body>Plain</body></html>", undefined],
  ])("reads the language: %s", (_, body, language) => expect(look(body).language).toBe(language));

  it("sees who gives code to the page and where it sends visitors", () => {
    const l = look(html(`<!-- <script src="https://old.test/a.js"></script> --><script src="//cdn.test/a.js"></script><script src="/own.js"></script><iframe src='https://frame.test/'></iframe><script>"<iframe src=https://no.test>"</script><a href="/b?c=1">b</a>`, `<meta http-equiv="refresh" content="0; url=https://else.test/x"><meta name="google-site-verification" content="abcdefghijkl">`));
    expect(l).toMatchObject({ hosts: ["cdn.test", "frame.test"], google: ["abcdefghijkl"], links: ["/b?c=1"], page: { away: "else.test" } });
    expect(look("", `${site}/x`, { location: "https://www.a.example.com/x" }, 301).page.away).toBeUndefined();
  });

  it("does not hang on HTML that was made for it", () => {
    const start = performance.now();
    for (const bad of ["<!--", "<title>", "<a '", "<script>", "<", '<a href="', "&#", "</"]) look(html(bad.repeat(1_900_000 / bad.length)));
    look(html(`slot${" ".repeat(1_900_000)}x`));
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("readOutside", () => {
  it("keeps every address, and reads the new ones before the old", async () => {
    const all = Array.from({ length: 300 }, (_, i) => `/p${i}`);
    const pages = Object.fromEntries(all.map((p) => [p, html("ok")]));
    const first = await readOutside(site, {}, net({ "/": html("home"), "/sitemap.xml": urls(...all), ...pages }).net);
    expect(of(first.facts, "page")).toHaveLength(301);
    const unread = first.facts.filter((f) => f.kind === "page" && !f.read).length;
    expect([unread, first.partly, first.notes[0]]).toEqual([180, true, "180 of 301 addresses are not read yet. Check again to read more."]);
    const again = net({ "/": html("home"), "/sitemap.xml": urls(...all, "/new-gacor"), ...pages, "/new-gacor": html("x") });
    const next = await readOutside(site, { before: first.facts, open: ["/p3"] }, again.net);
    expect(again.asked.slice(3, 5)).toEqual(["/p3", "/new-gacor"]);
    expect(page(next.facts, "/new-gacor")).toMatchObject({ words: ["gacor"], read: 1000 });
    expect(next.facts.filter((f) => f.kind === "page" && !f.read)).toHaveLength(62);
  });

  it("follows the sitemaps that robots.txt names, and only on this site", async () => {
    const n = net({ "/": html("home"), "/robots.txt": `Sitemap: ${site}/map.xml\nsitemap: https://else.test/s.xml`, "/map.xml": `<sitemapindex><sitemap><loc><![CDATA[${site}/m1.xml]]></loc></sitemap></sitemapindex>`, "/m1.xml": urls("/a?f[0]=1", "/../x"), "/a?f[0]=1": html("a") });
    const r = await readOutside(site, {}, n.net);
    expect(of(r.facts, "page")).toEqual(["/", "/a?f[0]=1", "/x"]);
    expect(n.asked).not.toContain("/sitemap.xml");
  });

  it("takes nothing for gone when the sitemap does not answer", async () => {
    const before: WatchFact[] = [{ kind: "page", id: "/a", title: "A", words: [], read: 1 }, { kind: "script", id: "cdn.test", page: "/a" }];
    const r = await readOutside(site, { before }, net({ "/": html("home"), "/sitemap.xml": { status: 500 }, "/a": { status: 503 } }).net);
    expect([of(r.facts, "page"), of(r.facts, "script")]).toEqual([["/", "/a"], ["cdn.test"]]);
    expect(r.notes).toEqual(expect.arrayContaining(["Not every sitemap could be read.", "1 page gave no usable answer."]));
    // The sitemap answers again without the page: then it is gone, unless something was on it.
    const loud: WatchFact = { kind: "page", id: "/b", title: "B", words: ["gacor"], read: 1 };
    const later = await readOutside(site, { before: [...before, loud] }, net({ "/": html("home"), "/sitemap.xml": urls("/c"), "/b": html("slot gacor") }).net);
    expect([of(later.facts, "page"), of(later.facts, "script")]).toEqual([["/", "/c", "/b"], []]);
  });

  it("sees what only a search engine gets, and only asks that with the proof", async () => {
    const pages = { "/": html("home"), "/sitemap.xml": urls("/a"), "/a": (g: boolean) => html(g ? "slot gacor" : "Nieuws") };
    const without = net(pages);
    const r = await readOutside(site, { code }, without.net);
    expect(without.asked.some((a) => a.startsWith("G "))).toBe(false);
    expect(r.notes.join()).toContain("Not looked at as a search engine. a.example.com does not show this computer's proof");
    const proven = await readOutside(site, { code }, net({ ...pages, "/.well-known/nightdog.txt": proofLine(code, site) }).net);
    expect(page(proven.facts, "/a")).toMatchObject({ words: ["slot gacor", "gacor"], cloaked: true });
    expect(page(proven.facts, "/")).not.toHaveProperty("cloaked");
    // A later look as a visitor alone does not make it go away.
    const later = await readOutside(site, { before: proven.facts }, net(pages).net);
    expect(page(later.facts, "/a")).toMatchObject({ words: ["slot gacor", "gacor"], cloaked: true });
  });

  it("reads the proofs for Google, and keeps them when DNS does not answer", async () => {
    const pages = { "/": html("home", `<meta name="google-site-verification" content="tagtagtagtag">`) };
    const r = await readOutside(site, {}, net(pages, { txt: async () => [["v=spf1"], ["google-site-verification=", "dnsdnsdnsdns"]] }).net);
    expect(of(r.facts, "verification")).toEqual(["tag:tagtagtagtag", "dns:dnsdnsdnsdns"]);
    const none = { txt: async () => Promise.reject(Object.assign(new Error(), { code: "ENODATA" })) };
    const broken = { txt: async () => Promise.reject(Object.assign(new Error(), { code: "ETIMEOUT" })) };
    expect(of((await readOutside(site, { before: r.facts }, net(pages, none).net)).facts, "verification")).toHaveLength(1);
    expect(of((await readOutside(site, { before: r.facts }, net(pages, broken).net)).facts, "verification")).toHaveLength(2);
  });

  it.each<[string, Record<string, Reply>, string]>([
    ["an error", { "/": { status: 503 } }, "The home page of a.example.com gave an error (503)"],
    ["a firewall", { "/": { status: 403, body: "<html>Access denied</html>" } }, "A firewall of a.example.com stopped the question"],
    ["another address of its own", { "/": { status: 301, to: "https://www.a.example.com/" } }, "Add www.a.example.com to Domains"],
  ])("does not call a site with %s fine", (_, pages, message) => expect(readOutside(site, {}, net(pages).net)).rejects.toThrow(message));

  it("tells when the home page sends visitors to another site", async () => {
    const r = await readOutside(site, {}, net({ "/": { status: 302, to: "https://casino.test/" } }).net);
    expect(page(r.facts, "/")).toMatchObject({ away: "casino.test" });
  });

  it("never asks an internal address", () => expect(readOutside(site, {}, { ...net({}).net, resolve: async () => ["10.0.0.1"] })).rejects.toThrow("internal address"));
});
