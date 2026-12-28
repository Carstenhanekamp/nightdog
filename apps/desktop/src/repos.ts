import type { GitHubAccount, Repo } from "@nightdog/protocol";

// The list of repositories in *Add project* (plan 0086).

export const repoKey = (r: Pick<Repo, "owner" | "name">) => `${r.owner}/${r.name}`.toLowerCase();

// One row per repository, newest work first. One that several accounts can open goes with the account that owns it, then the one with the
// most rights, then the active one. only: the account chosen in the menu.
export function mergeRepos(repos: Repo[], accounts: GitHubAccount[], only?: string): Repo[] {
  const active = accounts.find((a) => a.active)?.login;
  const weight = (r: Repo) => (r.account.toLowerCase() === r.owner.toLowerCase() ? 100 : 0) + r.rights * 10 + (r.account === active ? 1 : 0);
  const best = new Map<string, Repo>();
  for (const r of repos) {
    if (only && r.account !== only) continue;
    const other = best.get(repoKey(r));
    if (!other || weight(r) > weight(other)) best.set(repoKey(r), r);
  }
  return [...best.values()].sort((a, b) => (b.pushedAt ?? 0) - (a.pushedAt ?? 0));
}

export const searchRepos = (repos: Repo[], query: string): Repo[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return repos.filter((r) => words.every((w) => repoKey(r).includes(w)));
};

// The account is only named when the owner does not say it already, and there is more than one.
export const repoLine = (r: Repo, accounts: number, when: string): string =>
  [r.owner, accounts > 1 && r.account.toLowerCase() !== r.owner.toLowerCase() && `via ${r.account}`, r.language, r.path ? "on this computer" : r.pushedAt && when].filter(Boolean).join(" · ");

// ~/Nightdog instead of the full path.
export const shortPath = (path: string, home?: string): string => (home && (path === home || /^[\\/]/.test(path.slice(home.length))) && path.startsWith(home) ? `~${path.slice(home.length)}` : path);
