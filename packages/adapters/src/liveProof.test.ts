import { describe, expect, it } from "vitest";
import { isInternal, MAX_REQUESTS, newProofCode, NoProof, PROOF_PATH, proofLine, proveSite, publicKeyOf, safePath, siteOrigin, Stopped, SUPABASE_PROOF, type LiveNet } from "./liveProof.ts";

const CODE = newProofCode();
const SITE = "https://shop.example.org";
const REF = "a".repeat(20);
const KEY = `sb_publishable_${"a1".repeat(12)}`;

// One answer for every address; `log` holds everything that left.
function net(answer: (url: string) => Response, more: LiveNet = {}) {
  const log: string[] = [];
  const o: LiveNet = { resolve: async () => ["93.184.216.34"], wait: async () => {}, fetch: async (url, init) => (log.push(`${init.method} ${url}`), expect(init.redirect).toBe("manual"), answer(url)), ...more };
  return { log, o };
}
const text = (body: string, type = "text/plain") => new Response(body, { headers: { "content-type": type } });
const proof = () => text(`nightdog-site-proof=${"0".repeat(64)}\r\n${proofLine(CODE, SITE)}\r\n`);

describe("the gate", () => {
  it("opens for this computer's line, also next to those of others", async () => {
    const { o, log } = net(proof);
    expect((await proveSite(SITE, CODE, o)).origin).toBe(SITE);
    expect(log).toEqual([`GET ${SITE}${PROOF_PATH}`]);
  });

  it.each<[string, () => Response]>([
    ["no file", () => new Response("Not found", { status: 404 })],
    ["the line of another computer", () => text(proofLine(newProofCode(), SITE))],
    ["our own line for another address, on a fork that someone else put online", () => text(`${proofLine(CODE, "https://www.shop.example.org")}\n${proofLine(CODE, "https://original.example")}`)],
    ["the code itself in place of its hash", () => text(CODE)],
    ["a page for every address", () => text(`<!doctype html>\n${proofLine(CODE, SITE)}\n`, "text/html")],
    ["html that says it is text", () => text(`<html>\n${proofLine(CODE, SITE)}\n</html>`)],
    ["the line inside another line", () => text(`see ${proofLine(CODE, SITE)}`)],
    ["the line on an error page", () => new Response(proofLine(CODE, SITE), { status: 500 })],
    ["the line after the part that is read", () => text(`${"a\n".repeat(40_000)}${proofLine(CODE, SITE)}`)],
  ])("stays shut for %s, after one request", async (_name, answer) => {
    const { o, log } = net(answer);
    await expect(proveSite(SITE, CODE, o)).rejects.toThrow(/does not show this computer's proof/);
    expect(log).toHaveLength(1);
  });

  it("does not follow a redirect, and names the domain to add", async () => {
    const { o, log } = net(() => new Response(null, { status: 308, headers: { location: `https://www.shop.example.org${PROOF_PATH}` } }));
    await expect(proveSite(SITE, CODE, o)).rejects.toThrow("Add www.shop.example.org to Domains");
    expect(log).toHaveLength(1);
  });

  it.each(["http://shop.example.org", "https://shop.example.org:8443", "https://shop.example.org/x", "https://a:b@shop.example.org", "https://93.184.216.34", "https://0x7f.1", "https://[::1]", "https://localhost", "https://localhost.", "https://nas.local", "https://intranet", "file:///etc/passwd", "shop.example.org"])("sends nothing to %s", async (site) => {
    const { o, log } = net(proof);
    await expect(proveSite(site, CODE, o)).rejects.toThrow();
    expect(log).toEqual([]);
  });

  it.each([[["10.0.0.5"]], [["93.184.216.34", "127.0.0.1"]], [["::ffff:127.0.0.1"]], [["::ffff:7f00:1"]], [["fd00::1"]], [["169.254.169.254"]], [[]]])("sends nothing when the name points to %j", async (ips) => {
    const { o, log } = net(proof, { resolve: async () => ips });
    await expect(proveSite(SITE, CODE, o)).rejects.toThrow(/internal address|cannot be found/);
    expect(log).toEqual([]);
  });

  it("does not start without a real code: the hash of an empty one is known to everyone", async () => {
    const { o, log } = net(() => text(proofLine("", SITE)));
    await expect(proveSite(SITE, "", o)).rejects.toThrow("no proof code");
    expect(log).toEqual([]);
  });
});

it("knows internal addresses in every notation", () => {
  for (const ip of ["0.0.0.0", "100.64.0.1", "172.31.0.1", "192.0.0.8", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::7f00:1", "fe80::1%eth0", "64:ff9b::a00:1", "2002:7f00:1::", "::ffff:c0a8:101", "nonsense"]) expect([ip, isInternal(ip)]).toEqual([ip, true]);
  for (const ip of ["93.184.216.34", "172.32.0.1", "2606:4700::1111", "::ffff:93.184.216.34"]) expect([ip, isInternal(ip)]).toEqual([ip, false]);
});

it("takes only plain paths", () => {
  for (const p of ["//evil.test/x", "/\\evil.test", "https://evil.test/", "x", "", "/a/../b", "/a/%2e%2e/b", "/%2F/evil.test", "/a\nb", "/a%0d%0ab", "/%5cevil.test", "/%zz", "/a b", null]) expect([p, safePath(p)]).toEqual([p, false]);
  for (const p of ["/", "/api/orders", "/a.b/c?x=1", "/.env", "/caf%C3%A9"]) expect([p, safePath(p)]).toEqual([p, true]);
  expect(siteOrigin("https://Shop.example.org:443/")).toBe(SITE);
});

describe("the client after the proof", () => {
  const open = (o: LiveNet, logins?: string[]) => proveSite(SITE, CODE, o, logins);
  const answer = (url: string) => (url.endsWith(PROOF_PATH) ? proof() : text("ok"));

  it("stays on the origin and posts only to a sign-in address", async () => {
    const { o, log } = net(answer);
    const site = await open(o, ["/api/login", "//evil.test/x"]);
    for (const p of ["//evil.test/x", "https://evil.test/", "/../x"]) await expect(site.get(p)).rejects.toThrow("not on the site");
    for (const p of ["//evil.test/x", "/api/orders"]) await expect(site.signIn(p, {})).rejects.toThrow("not a sign-in address");
    await expect(site.supabase("evil.test/", "k")).rejects.toThrow();
    expect(log).toHaveLength(1);
    await site.signIn("/api/login", { a: "b" });
    expect(log[1]).toBe(`POST ${SITE}/api/login`);
  });

  it("refuses a Supabase project on an internal address", async () => {
    const { o, log } = net(answer, { resolve: async (h) => [h.endsWith("supabase.co") ? "10.0.0.1" : "93.184.216.34"] });
    await expect((await open(o)).supabase(REF, KEY)).rejects.toThrow("internal address");
    expect(log).toHaveLength(1);
  });

  it("asks a Supabase project for its own proof first, without a key, and nothing more without it", async () => {
    for (const bad of [() => text(proofLine(newProofCode(), SITE)), () => text(proofLine(CODE, SITE), "text/html"), () => new Response(null, { status: 302, headers: { location: SITE + PROOF_PATH } }), () => new Response("{}", { status: 400 })]) {
      const { o, log } = net((u) => (u === `https://${REF}.supabase.co${SUPABASE_PROOF}` ? bad() : answer(u)));
      await expect((await open(o)).supabase(REF, KEY)).rejects.toThrow(NoProof);
      expect(log).toHaveLength(2);
    }
    const { o, log } = net((u) => (u.endsWith(SUPABASE_PROOF) ? proof() : answer(u)));
    await (await (await open(o)).supabase(REF, KEY)).head("/rest/v1/a");
    expect(log.slice(1)).toEqual([`GET https://${REF}.supabase.co${SUPABASE_PROOF}`, `HEAD https://${REF}.supabase.co/rest/v1/a`]);
  });

  it("takes an old key only when it is the public one of this project", async () => {
    const jwt = (c: object) => `eyJhIjoxfQ.${Buffer.from(JSON.stringify(c)).toString("base64url")}.sig`;
    expect([KEY, jwt({ role: "anon", ref: REF }), jwt({ role: "anon", ref: "b".repeat(20) }), jwt({ role: "service_role", ref: REF }), "eyJ.x.y", "x"].map((k) => publicKeyOf(REF, k))).toEqual([true, true, false, false, false, false]);
  });

  it("sees when the site no longer shows the proof, also with the last requests kept back", async () => {
    let gone = false;
    const { o } = net((u) => (u.endsWith(PROOF_PATH) && !gone ? proof() : new Response("", { status: 403 })));
    const site = await open(o);
    site.reserve(MAX_REQUESTS);
    await expect(site.get("/")).rejects.toThrow("200 requests");
    expect(await site.still()).toBe(true);
    gone = true;
    expect(await site.still()).toBe(false);
  });

  it("sends at most 200 requests, four at a time", async () => {
    let [now, most] = [0, 0];
    const { o, log } = net(answer);
    const { fetch } = o;
    o.fetch = async (url, init) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      return fetch!(url, init);
    };
    const site = await open(o);
    const all = await Promise.allSettled(Array.from({ length: 300 }, (_, i) => site.get(`/${i}`)));
    expect(log).toHaveLength(MAX_REQUESTS);
    expect(most).toBe(4);
    expect(all.filter((r) => r.status === "rejected" && r.reason instanceof Stopped)).toHaveLength(101);
  });

  it("stops after three minutes, when the site asks for rest, and when it keeps failing", async () => {
    let t = 0;
    const late = await open(net(answer, { now: () => t }).o);
    t = 181_000;
    await expect(late.get("/")).rejects.toThrow("three minutes");

    const waits: number[] = [];
    const busy = net((u) => (u.endsWith(PROOF_PATH) ? proof() : new Response("", { status: 429, headers: { "retry-after": "2" } })), { wait: async (ms) => void waits.push(ms) });
    const site = await open(busy.o);
    await Promise.allSettled(Array.from({ length: 50 }, (_, i) => site.get(`/${i}`)));
    expect(busy.log.length).toBeLessThanOrEqual(1 + 6);
    expect(waits).toContain(2000);

    const down = net((u) => (u.endsWith(PROOF_PATH) ? proof() : new Response("", { status: 503 })));
    const broken = await open(down.o);
    await Promise.allSettled(Array.from({ length: 50 }, (_, i) => broken.get(`/${i}`)));
    expect(down.log.length).toBeLessThanOrEqual(1 + 11);
  });

  it("ends at once when the user stops it", async () => {
    const stop = new AbortController();
    const { o, log } = net(answer, { signal: stop.signal });
    const site = await open(o);
    stop.abort(new Error("Stopped by you"));
    await expect(site.get("/")).rejects.toThrow("Stopped by you");
    expect(log).toHaveLength(1);
  });
});
