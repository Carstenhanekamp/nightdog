import type { WatchAlert, WatchChange, WatchFact, WatchLook } from "@nightdog/protocol";
import { describe, expect, it } from "vitest";
import { accept, combine, compare, levelOf, overdue } from "./watch.ts";

type Account = Extract<WatchFact, { kind: "account" }>;
type Plugin = Extract<WatchFact, { kind: "plugin" }>;

const account = (id: string, more: Partial<Account> = {}): Account => ({ kind: "account", id, admin: true, roles: ["administrator"], domain: "example.com", address: `hash-${id}`, keys: [], ...more });
const plugin = (id: string, more: Partial<Plugin> = {}): Plugin => ({ kind: "plugin", id, name: id, version: "1.0", active: true, ...more });
const signIn = (who: string, network: string, at: number): WatchFact => ({ kind: "sign-in", id: `${who}@${network}`, account: who, network, at });
const page = (id: string, more: Partial<Extract<WatchFact, { kind: "page" }>> = {}): WatchFact => ({ kind: "page", id, title: id, words: [], ...more });
const seen = (kind: "script" | "language" | "verification", id: string): WatchFact => ({ kind, id, page: "/" });

const look = (approved: WatchFact[], facts: WatchFact[], at = 1000) => compare(approved, { site: "a.test", source: "test", at, facts });
const levels = (approved: WatchFact[], facts: WatchFact[]) => look(approved, facts).map((c) => [c.what, levelOf(c)]);

describe("compare and levelOf", () => {
  it("says nothing when nothing changed, whatever the order", () => {
    const a = account("1", { roles: ["administrator", "shop"], keys: ["x", "y"] });
    expect(look([a, plugin("seo")], [plugin("seo"), account("1", { roles: ["shop", "administrator"], keys: ["y", "x"] })])).toEqual([]);
  });

  it("approves nothing at the first look", () => {
    expect(levels([], [account("1"), plugin("seo")])).toEqual([["new", "critical"], ["new", "warning"]]);
  });

  it.each<[string, WatchFact[], WatchFact[], string]>([
    ["new administrator", [], [account("2")], "critical"],
    ["raised to administrator", [account("2", { admin: false, roles: ["editor"] })], [account("2")], "critical"],
    ["other address on an administrator", [account("1")], [account("1", { address: "other" })], "critical"],
    ["new key on an administrator", [account("1", { keys: ["old"] })], [account("1", { keys: ["new"] })], "critical"],
    ["key taken away", [account("1", { keys: ["old"] })], [account("1")], "quiet"],
    ["account hidden from the site's own list", [account("2", { admin: false })], [account("2", { admin: false, hidden: true })], "critical"],
    ["new editor", [], [account("2", { admin: false, roles: ["editor"] })], "warning"],
    ["administrator gone", [account("1")], [], "warning"],
    ["new plugin", [], [plugin("x")], "warning"],
    ["plugin updated", [plugin("x")], [plugin("x", { version: "1.1" })], "quiet"],
    ["plugin off", [plugin("x")], [plugin("x", { active: false })], "quiet"],
    ["plugin on", [plugin("x", { active: false })], [plugin("x")], "warning"],
    ["security plugin off", [plugin("x", { security: true })], [plugin("x", { security: true, active: false })], "critical"],
    ["security plugin gone", [plugin("x", { security: true })], [], "critical"],
    ["gambling page", [], [page("/slot", { words: ["slot"] })], "critical"],
    ["fewer words on a known page", [page("/", { words: ["casino", "slot"] })], [page("/", { words: ["casino"] })], "quiet"],
    ["page that shows search engines something else", [page("/")], [page("/", { cloaked: true })], "critical"],
    ["home page that sends visitors away", [page("/")], [page("/", { away: "x.test" })], "critical"],
    ["other page that sends visitors away", [], [page("/go", { away: "x.test" })], "warning"],
    ["script from another address", [], [seen("script", "x.test")], "warning"],
    ["new proof for Google", [], [seen("verification", "tag:x")], "warning"],
    ["known page with new words", [page("/")], [page("/", { words: ["casino"] })], "critical"],
    ["pages in a new language", [seen("language", "nl")], [seen("language", "nl"), seen("language", "id")], "warning"],
    ["ordinary new page", [], [page("/news")], "quiet"],
  ])("%s", (_, approved, facts, level) => {
    expect(look(approved, facts).map(levelOf)).toEqual([level]);
  });

  it("has no news about what the pages no longer use, or a page with a decision that left", () => {
    expect(look([seen("script", "x.test"), page("/casino", { words: ["casino"] })], [])).toEqual([]);
    expect(levels([page("/old")], [])).toEqual([["gone", "quiet"]]);
  });

  it("lets a session end without news", () => {
    expect(look([signIn("1", "192.0.2.0/24", 5)], [])).toEqual([]);
  });

  it("does not believe a date in the future", () => {
    expect(look([], [account("2", { createdAt: 9_999_999 })])[0]!.at).toBe(1000);
  });

  it("approves one change and nothing else", () => {
    const facts = [account("1"), account("2")];
    const approved = accept([], look([], facts)[0]!);
    expect(look(approved, facts).map((c) => c.fact.id)).toEqual(["2"]);
    // What was approved is what the user saw: another address after that is a new change.
    expect(look(approved, [account("1", { address: "other" })]).map(levelOf)).toEqual(["critical"]);
    expect(accept(approved, look(approved, [])[0]!)).toEqual([]);
  });
});

describe("combine", () => {
  const change = (fact: WatchFact, at: number, site = "a.test"): WatchChange => ({ site, source: "test", at, what: "new", fact });
  const min = 60_000;

  it("makes two warnings critical when they belong together", () => {
    const s = change(signIn("1", "192.0.2.0/24", 0), 0);
    expect(combine([s]).map((a) => a.level)).toEqual(["warning"]);
    expect(combine([change(plugin("x"), 5 * min, "b.test"), s])).toMatchObject([{ level: "critical", sites: ["a.test", "b.test"] }]);
    expect(combine([s, change(plugin("x"), 61 * min)]).map((a) => a.level)).toEqual(["warning", "warning"]);
  });

  it("gives no alert for quiet changes", () => {
    expect(combine([change(page("/news"), 0)])).toEqual([]);
  });
});

it("calls two missed checks overdue, and a broken time too", () => {
  expect([overdue(0, 60, 119), overdue(0, 60, 120), overdue(NaN, 60, 1)]).toEqual([false, true, true]);
});

// The case behind plan 0096 with made-up names: one check an hour, on the hour, on three sites.
describe("replay", () => {
  const t = (iso: string) => Date.parse(`2026-${iso}:00Z`);
  const HOUR = 3_600_000;
  const OWNER = "198.51.100.0/24";
  const SERVICE = "203.0.113.0/24";
  const STRANGER = "192.0.2.0/24";
  const sites = ["a.test", "b.test", "c.test"];
  const night = (at: number) => Math.floor((at - 2 * HOUR) / (24 * HOUR)); // plugins update every night at 02:00

  // What the sites really held at a moment.
  const world = (site: string, at: number, attack: boolean): WatchFact[] => {
    const from = (iso: string, ...facts: WatchFact[]) => (attack && at >= t(iso) ? facts : []);
    return [
      account("owner"),
      account("service"),
      signIn("owner", OWNER, at - HOUR),
      signIn("service", SERVICE, night(at) * 24 * HOUR), // signs in anew every night
      plugin("forms", { version: `1.${night(at)}` }),
      plugin("guard", { security: true, version: `7.${night(at)}` }),
      page("/"),
      ...(site === "a.test" ? from("08-07T09:42", account("90", { domain: "mail.invalid", createdAt: t("08-07T09:42") })) : []),
      ...(site === "a.test" ? from("12-31T03:14", signIn("90", STRANGER, t("12-31T03:14"))) : from("12-31T03:15", account("91", { domain: "mail.invalid", createdAt: t("12-31T03:15") }))),
      ...from("12-31T03:22", { kind: "detection", id: "d1", path: "wp-content/x.php", name: "made.up", open: true, at: t("12-31T03:22") }),
      ...from("12-31T07:41", page("/bonus-slot", { words: ["slot"] }), seen("language", "id")),
    ];
  };

  // Runs the checks. Quiet changes are taken over, loud ones only when `mine` says so. Each change is reported once.
  function run(start: string, end: string, { attack = true, mine = (_: WatchChange): boolean => false, approved = Object.fromEntries(sites.map((s) => [s, world(s, t(start), false)])) } = {}) {
    const alerts: (WatchAlert & { seen: number })[] = [];
    const told = new Set<string>();
    for (let at = t(start); at <= t(end); at += HOUR) {
      const fresh: WatchChange[] = [];
      for (const site of sites) {
        for (const c of compare(approved[site]!, { site, source: "test", at, facts: world(site, at, attack) })) {
          if (levelOf(c) === "quiet" || mine(c)) approved[site] = accept(approved[site]!, c);
          const key = JSON.stringify([site, c.what, c.fact.kind, c.fact.id]);
          if (!told.has(key)) fresh.push(c);
          told.add(key);
        }
      }
      alerts.push(...combine(fresh).map((a) => ({ ...a, seen: at })));
    }
    return { alerts, approved };
  }

  it("finds the unknown administrator of 7 August within one check", () => {
    const { alerts } = run("08-07T00:00", "08-08T00:00");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ level: "critical", sites: ["a.test"], at: t("08-07T09:42"), changes: [{ what: "new", fact: { id: "90" } }] });
    expect(alerts[0]!.seen - t("08-07T09:42")).toBeLessThanOrEqual(HOUR);
  });

  // Even when the owner had approved the unknown administrator in August.
  it("makes one critical alert of the three sites on 31 December, with the detection in it", () => {
    const { alerts } = run("12-31T00:00", "12-31T07:00", { approved: Object.fromEntries(sites.map((s) => [s, world(s, t("12-31T00:00"), true)])) });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ level: "critical", sites, at: t("12-31T03:14") });
    expect(alerts[0]!.changes.map((c) => c.fact.kind)).toEqual(["sign-in", "account", "account", "detection", "detection", "detection"]);
    expect(alerts[0]!.seen).toBe(t("12-31T04:00")); // 3 hours and 41 minutes before the first strange page
  });

  it("finds the strange pages at the next look from outside", () => {
    const { alerts } = run("12-31T05:00", "12-31T09:00", { approved: Object.fromEntries(sites.map((s) => [s, world(s, t("12-31T05:00"), true)])) });
    expect(alerts).toMatchObject([{ level: "critical", sites, seen: t("12-31T08:00") }]);
  });

  it("stays silent on nightly updates and on a management service that was approved once", () => {
    const first = Object.fromEntries(sites.map((s) => [s, world(s, t("08-01T00:00"), false).filter((f) => !f.id.startsWith("service"))]));
    const { alerts, approved } = run("08-01T00:00", "08-01T05:00", { attack: false, approved: first, mine: (c) => c.fact.id.startsWith("service") });
    expect(alerts.flatMap((a) => a.changes.map((c) => `${c.site} ${c.fact.id}`)).sort()).toEqual(sites.flatMap((x) => [`${x} service`, `${x} service@${SERVICE}`]));
    expect(run("08-01T06:00", "08-15T00:00", { attack: false, approved }).alerts).toEqual([]);
  });

  it("does not approve an administrator who was there before the first look", () => {
    const now = t("12-01T00:00");
    const changes = compare([], { site: "a.test", source: "test", at: now, facts: world("a.test", now, true) });
    expect(changes.filter((c) => c.fact.kind === "account").map((c) => [c.fact.id, levelOf(c)])).toEqual([["owner", "critical"], ["service", "critical"], ["90", "critical"]]);
  });

  it("calls a silent sensor overdue after two missed checks, and never clean", () => {
    let lastGood = 0;
    const late: number[] = [];
    for (let at = t("12-31T00:00"); at <= t("12-31T06:00"); at += HOUR) {
      const seen: WatchLook = at < t("12-31T03:00") ? { site: "a.test", source: "test", at, facts: world("a.test", at, false) } : { site: "a.test", source: "test", at, error: "No answer" };
      if ("facts" in seen) lastGood = seen.at;
      // @ts-expect-error a failed look has no facts, so it cannot be compared
      const compared = () => compare([], seen);
      if (!("facts" in seen)) expect(compared).toThrow();
      if (overdue(lastGood, HOUR, at)) late.push(at);
    }
    expect(late[0]).toBe(t("12-31T04:00"));
  });
});
