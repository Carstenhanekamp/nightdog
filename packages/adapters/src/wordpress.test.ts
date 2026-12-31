import { describe, expect, it } from "vitest";
import { factsOf, SiteSilent, readWordPress } from "./index.ts";

const KEY = "k".repeat(64);
const RIGHTS: Record<string, string[]> = { administrator: ["manage_options", "read"], editor: ["edit_posts", "read"], helper: ["read", "install_plugins"], manage_options: ["manage_options"], shop_manager: ["edit_users"], staff: ["edit_users"], "helper\u200b": ["install_plugins"] };
const NOW = Date.now();
const account = (id: number, can: string[], more = {}) => ({ id, can, sets: can, domain: "example.com", address: "a".repeat(64), registered: "2026-08-07 09:42:00", keys: [], signIns: [], hidden: false, ...more });
const answer = (more = {}) => ({
  version: "1.0.0",
  time: Math.round(NOW / 1000),
  rights: RIGHTS,
  accounts: [account(1, ["administrator"], { signIns: [{ at: 100, network: "192.0.2.0" }, { at: 200, network: "192.0.2.0" }, { at: 50, network: "<b>" }] })],
  plugins: [{ file: "wordfence/wordfence.php", name: "Wordfence", version: "8", active: true }, { file: "nightdog/nightdog.php", name: "Nightdog", version: "1.0.0", active: true }],
  ...more,
});

function site(body: unknown, init: ResponseInit = {}) {
  const asked: { url: string; headers: Record<string, string>; redirect: string }[] = [];
  const net = {
    resolve: async () => ["93.184.216.34"],
    fetch: async (url: string, o: any) => (asked.push({ url, headers: o.headers, redirect: o.redirect }), new Response(typeof body === "string" ? body : JSON.stringify(body), init)),
  };
  return { asked, read: (at = "https://example.com") => readWordPress(at, KEY, net) };
}

describe("readWordPress", () => {
  it("gives facts, and sends the key to one address only", async () => {
    const s = site(answer());
    expect(await s.read()).toEqual({
      version: "1.0.0",
      facts: [
        { kind: "account", id: "1", admin: true, roles: ["administrator"], domain: "example.com", address: "a".repeat(64), keys: [], createdAt: Date.parse("2026-08-07T09:42:00Z") },
        { kind: "sign-in", id: "1@192.0.2.0", account: "1", network: "192.0.2.0", at: 200_000 },
        { kind: "sign-in", id: "1@unknown", account: "1", network: "unknown", at: 50_000 },
        { kind: "plugin", id: "wordfence/wordfence.php", name: "Wordfence", version: "8", active: true, security: true },
      ],
    });
    await s.read();
    expect(s.asked.map((a) => [new URL(a.url).origin, a.redirect, a.headers["x-nightdog-key"]])).toEqual(Array(2).fill(["https://example.com", "manual", KEY]));
    expect(s.asked[0]!.url).not.toBe(s.asked[1]!.url); // no cache can answer
  });

  it("sees who is administrator by what they can do, not by the name of the role", () => {
    const facts = factsOf(answer({ accounts: [account(1, ["helper"]), account(2, ["manage_options"]), account(3, ["editor"]), account(4, ["shop_manager"]), account(5, ["staff"]), account(6, ["helper\u200b"])], plugins: [] }));
    expect(facts.flatMap((f) => (f.kind === "account" ? [[f.id, f.admin]] : []))).toEqual([["1", true], ["2", true], ["3", false], ["4", false], ["5", true], ["6", true]]);
    expect(facts[5]).not.toMatchObject({ roles: ["helper"] }); // an invisible character makes another name
  });

  it.each<[string, unknown, ResponseInit, RegExp, boolean]>([
    ["plugin off", { code: "rest_no_route" }, { status: 404 }, /switched off/, true],
    ["other key", { code: "rest_forbidden" }, { status: 401 }, /does not accept/, true],
    ["REST API closed", { code: "rest_not_logged_in" }, { status: 401 }, /blocks the REST API/, true],
    ["firewall", "<html>Just a moment", { status: 403, headers: { "content-type": "text/html" } }, /firewall/, true],
    ["another page", "", { status: 301, headers: { location: "https://www.example.com/" } }, /www\.example\.com/, true],
    ["no WordPress", "<html>Hello", {}, /cannot read/, true],
    ["error", "{}", { status: 500 }, /500/, true],
    ["no accounts", { version: "1.0.0", problem: "no-accounts" }, {}, /says nothing/, true],
    ["an empty list", answer({ accounts: [] }), {}, /cannot read/, true],
    ["rights that are not there", answer({ accounts: [account(4, ["nobody"])] }), {}, /cannot read/, true],
    ["an old answer", answer({ time: 1000 }), {}, /old answer/, true],
    ["a mail address instead of a hash", answer({ accounts: [account(1, ["administrator"], { address: "me@example.com" })] }), {}, /cannot read/, true],
    ["no list of plugins", answer({ plugins: null }), {}, /cannot read/, true],
  ])("%s is not a clean site", async (_, body, init, message, silent) => {
    const error = await site(body, init).read().catch((e) => e);
    expect(error.message).toMatch(message);
    expect(error instanceof SiteSilent).toBe(silent);
  });

  it("does not call a site that cannot be reached silent", async () => {
    const error = await readWordPress("https://example.com", KEY, { resolve: async () => ["93.184.216.34"], fetch: async () => Promise.reject(new Error("no")) }).catch((e) => e);
    expect([error.message, error instanceof SiteSilent]).toEqual(["example.com is not reachable", false]);
  });

  it("asks nothing over http, of an internal address or of a port", async () => {
    for (const at of ["http://example.com", "https://localhost", "https://10.0.0.1", "https://example.com:8443"]) {
      const s = site(answer());
      await expect(s.read(at)).rejects.toThrow();
      expect(s.asked).toEqual([]);
    }
  });
});
