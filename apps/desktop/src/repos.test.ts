import type { GitHubAccount, Repo } from "@nightdog/protocol";
import { describe, expect, it } from "vitest";
import { mergeRepos, repoLine, searchRepos, shortPath } from "./repos.ts";

const repo = (owner: string, name: string, account: string, more: Partial<Repo> = {}): Repo => ({ owner, name, account, private: true, rights: 1, pushedAt: 1, ...more });
const accounts: GitHubAccount[] = [{ login: "noor-dev", active: true, ok: true }, { login: "noor-work", active: false, ok: true }];

describe("the list of repositories", () => {
  it("has one row for a repository both accounts open: the owner, then the most rights, then the active one", () => {
    const pick = (...r: Repo[]) => mergeRepos(r, accounts).map((x) => x.account);
    expect(pick(repo("noor-work", "a", "noor-dev", { rights: 2 }), repo("noor-work", "a", "noor-work"))).toEqual(["noor-work"]);
    expect(pick(repo("river-club", "a", "noor-dev", { rights: 0 }), repo("river-club", "a", "noor-work", { rights: 1 }))).toEqual(["noor-work"]);
    expect(pick(repo("river-club", "a", "noor-work"), repo("River-Club", "A", "noor-dev"))).toEqual(["noor-dev"]);
  });

  it("puts the newest work first, and narrows to one account", () => {
    const all = [repo("noor-dev", "old", "noor-dev"), repo("river-club", "new", "noor-work", { pushedAt: 9 }), repo("noor-dev", "empty", "noor-dev", { pushedAt: undefined })];
    expect(mergeRepos(all, accounts).map((r) => r.name)).toEqual(["new", "old", "empty"]);
    expect(mergeRepos(all, accounts, "noor-dev").map((r) => r.name)).toEqual(["old", "empty"]);
    expect(searchRepos(all, " CLUB ne").map((r) => r.name)).toEqual(["new"]);
    expect(searchRepos(all, "")).toHaveLength(3);
  });

  it("names the account only when the owner does not", () => {
    const r = repo("river-club", "a", "noor-work", { language: "TypeScript" });
    expect(repoLine(r, 2, "2 days ago")).toBe("river-club · via noor-work · TypeScript · 2 days ago");
    expect(repoLine(r, 1, "2 days ago")).toBe("river-club · TypeScript · 2 days ago");
    expect(repoLine({ ...r, owner: "noor-work", path: "/x" }, 2, "2 days ago")).toBe("noor-work · TypeScript · on this computer");
    expect(repoLine({ ...r, pushedAt: undefined }, 1, "just now")).toBe("river-club · TypeScript");
  });

  it("shortens a path in the home folder", () => {
    expect(shortPath("/home/noor/Nightdog", "/home/noor")).toBe("~/Nightdog");
    expect(shortPath("C:\\Users\\noor\\Nightdog", "C:\\Users\\noor")).toBe("~\\Nightdog");
    expect(shortPath("/home/noortje/x", "/home/noor")).toBe("/home/noortje/x");
    expect(shortPath("/x")).toBe("/x");
  });
});
