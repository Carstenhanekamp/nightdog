import type { WatchAlert, WatchChange, WatchFact, WatchLevel, WatchSnapshot } from "@nightdog/protocol";

// What changed on a live site since the user approved it (plan 0096). No network and no clock: the caller gives the times.

const HOUR = 3_600_000;

// The values that count as a change. The rest (a title, a date) is only shown.
const COMPARED: Record<WatchFact["kind"], string[]> = {
  account: ["admin", "roles", "rights", "address", "keys", "hidden"],
  plugin: ["name", "version", "active"],
  "sign-in": [],
  page: ["words", "away", "cloaked"],
  script: [],
  language: [],
  verification: [],
  detection: ["open"],
};

const keyOf = (f: WatchFact) => `${f.kind} ${f.id}`;
const flat = (value: unknown) => JSON.stringify(Array.isArray(value) ? [...value].sort() : (value ?? false));
const differs = (a: WatchFact, b: WatchFact) => COMPARED[a.kind].some((f) => flat(a[f as keyof WatchFact]) !== flat(b[f as keyof WatchFact]));

// Also when a new one has the number of an old one.
export const newKeys = (old: string[], now: string[]) => Math.max(now.filter((k) => !old.includes(k)).length, now.length - old.length);

const timeOf = (f: WatchFact, seen: number) => {
  const at = f.kind === "account" ? f.createdAt : f.kind === "sign-in" || f.kind === "detection" ? f.at : undefined;
  return Math.min(at || seen, seen);
};

// Leaving is no news for these. They stay approved, so they are not new again when they come back.
const stays = (f: WatchFact) => !["account", "plugin", "page"].includes(f.kind) || (f.kind === "page" && (f.words.length > 0 || !!f.away));

// Compares with what was approved, not with last time: an unknown administrator stays open until someone looks at it.
export function compare(approved: WatchFact[], now: WatchSnapshot): WatchChange[] {
  const from = { site: now.site, source: now.source };
  const changes: WatchChange[] = [];
  const known = new Map(approved.map((f) => [keyOf(f), f]));
  const seen = new Set(now.facts.map(keyOf));
  for (const fact of now.facts) {
    const before = known.get(keyOf(fact));
    if (!before) changes.push({ ...from, at: timeOf(fact, now.at), what: "new", fact });
    else if (differs(before, fact)) changes.push({ ...from, at: now.at, what: "changed", fact, before });
  }
  for (const before of approved)
    if (!stays(before) && !seen.has(keyOf(before))) changes.push({ ...from, at: now.at, what: "gone", fact: before, before });
  return changes;
}

export function levelOf({ what, fact, before }: WatchChange): WatchLevel {
  switch (fact.kind) {
    case "account": {
      if (what === "gone") return fact.admin ? "warning" : "quiet";
      const old = before?.kind === "account" ? before : undefined;
      if (fact.hidden && !old?.hidden) return "critical";
      if (fact.admin && (!old?.admin || old.address !== fact.address || newKeys(old.keys, fact.keys) > 0)) return "critical";
      return !old || old.admin !== fact.admin || flat(old.roles) !== flat(fact.roles) || old.rights !== fact.rights ? "warning" : "quiet";
    }
    case "plugin": {
      const wasActive = before?.kind === "plugin" && before.active;
      if (fact.security && wasActive && (what === "gone" || !fact.active)) return "critical";
      // Another name in the same file: it can be another plugin that was put in its place.
      const renamed = before?.kind === "plugin" && before.name !== fact.name;
      return what === "new" || (what === "changed" && ((fact.active && !wasActive) || renamed)) ? "warning" : "quiet";
    }
    case "sign-in":
      return "warning";
    case "script":
    case "language":
    case "verification":
      return "warning";
    case "page": {
      if (what === "gone") return "quiet";
      const old = before?.kind === "page" ? before : undefined;
      const moved = !!fact.away && fact.away !== old?.away;
      if (fact.words.some((w) => !old?.words.includes(w)) || (fact.cloaked && !old?.cloaked) || (moved && fact.id === "/")) return "critical";
      return moved ? "warning" : "quiet";
    }
    case "detection":
      return what === "new" || fact.open ? "critical" : "quiet";
  }
}

// *This was me*, for this one change. Quiet changes go the same way without a click, so a plugin update is not compared with a version from last year.
export function accept(approved: WatchFact[], change: WatchChange): WatchFact[] {
  const rest = approved.filter((a) => keyOf(a) !== keyOf(change.fact));
  return change.what === "gone" ? rest : [...rest, change.fact];
}

// What happens within an hour, on all sites that are watched together, is one alert.
export function combine(changes: WatchChange[]): WatchAlert[] {
  const alerts: WatchAlert[] = [];
  const loud = changes.filter((c) => levelOf(c) !== "quiet").sort((a, b) => a.at - b.at);
  for (const c of loud) {
    const last = alerts.at(-1);
    if (last && c.at - last.at <= HOUR) last.changes.push(c);
    else alerts.push({ level: "warning", at: c.at, sites: [], changes: [c] });
  }
  for (const a of alerts) {
    a.sites = [...new Set(a.changes.map((c) => c.site))];
    // Someone from a new network who also adds an account or a plugin: two warnings that together are a break-in.
    const added = a.changes.some((c) => c.what !== "gone" && (c.fact.kind === "account" || c.fact.kind === "plugin"));
    if (a.changes.some((c) => levelOf(c) === "critical") || (added && a.changes.some((c) => c.fact.kind === "sign-in"))) a.level = "critical";
  }
  return alerts;
}

// No sign of life is an alert. Written as "not within", so a time that is missing or broken is overdue too.
export const overdue = (lastGood: number, interval: number, now: number) => !(now - lastGood < 2 * interval);
