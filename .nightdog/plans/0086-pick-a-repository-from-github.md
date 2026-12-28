---
status: draft
step: design
branch: claude/relaxed-clarke-utinfq
---

# Plan 0086: Pick a repository from GitHub

## Goal

Someone whose web app is on GitHub starts without a terminal: sign in once, click a repository, and it is open. No URL to look up, no folder to choose first. This is step *Project* of the onboarding, and the same step behind *Add project…*.

## What the user sees

1. *Add project* has three sources: **GitHub** (first), **Folder**, **URL**.
2. Not signed in: one button, *Continue with GitHub*. Nightdog copies a one-time code and opens the browser on GitHub. The user pastes the code and approves; the app continues by itself.
3. The list: newest work first, a search field, a lock on private ones, repositories of organisations too. One click on *Clone*.
4. The row shows the progress. Then the box that is there today says what was found, and *Next* works.

What keeps it easy:

- **Already signed in to `gh`**: step 2 is skipped.
- **Already on this computer**: the row says so and has *Open* instead of *Clone*, so nobody gets a second copy.
- **A folder without a question**: the projects folder from Settings, otherwise `~/Nightdog`. It is shown under the list with *Change…*, which also saves it in Settings.
- **An error stays where it happens**: in the row or in the panel, with the one button that solves it.

## Steps

1. **Sign in** (`packages/adapters/src/github.ts`). `gh auth login --hostname github.com --web --git-protocol https` without a terminal prints a code and an address, then waits. Nightdog reads the code, and accepts only `https://github.com/login/device` as the address to open. *Cancel*, *Skip* and closing the app stop the process. `gh` keeps the token; Nightdog never reads it. On a computer without a keychain `gh` writes the token to its own file: then the panel says so.
2. **Install `gh` when it is missing**, in the same click, the way the scanners are installed (decision 0034): from GitHub's own release, a fixed version, checked against a SHA-256 in the code, into Nightdog's tools folder. The archive holds `gh` in a subfolder, which `installScanner` does not handle yet. `findBin("gh")` also looks in the tools folder.
3. **The list**. `gh api user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100`. The first page shows at once, further pages follow, 1,000 at most. Archived repositories are left out. *On this computer* compares the `origin` of the recent projects and of the folders directly in the projects folder, with `remoteName`.
4. **Clone** (`cloneRepo`). For a repository from the list, `git clone --config` puts `gh` in as the credential helper for `https://github.com`, in that clone only. So a private repository clones, *Update folder* and a push from an agent work later, and the user's own Git settings stay as they are. `--progress` gives the percentage; *Cancel* stops Git and removes the half-made folder, but only a folder this clone made itself.
5. **Screen** (`Onboarding.tsx`): the source switch, the states of the board, and the projects folder. *URL* keeps today's clone, now with the projects folder filled in, progress and *Cancel*.
   **A private repository by URL.** A host answers the same for a private repository and a wrong address, so the screen names both. Today all three cases below give one line, "No access to this repository".
   - `github.com`, not signed in: *Continue with GitHub*; after signing in the clone starts by itself. Access the computer already has (an SSH key, another credential helper) is tried first, so it keeps working without `gh`.
   - `github.com`, signed in, still no: the account name, and that the owner can add it.
   - Another host: Nightdog has no sign-in for it and never asks for a password (decision 0062). It shows one command to run in a terminal, `git ls-remote <url>`, where Git itself asks and, with a credential helper, remembers. Then *Try again*.
6. **Elsewhere**: where the app now says `gh auth login` (`Fix.tsx`, the MCP page), a button that opens this sign-in. Separate pull request.

## Files

- `packages/adapters/src`: `github.ts`, `git.ts`, `scanners.ts` (shared download)
- `packages/protocol`: `Repo` { name, owner, private, language?, pushedAt, path? } and the sign-in state (`missing`, `signedOut`, `signedIn` with the account name)
- `apps/desktop/sidecar/rpc.ts`: `github.status`, `github.signIn`, `github.cancel`, `github.repos`; `project.clone` takes a repository too; events `github.changed`, `clone.progress`
- `apps/desktop/src`: `Onboarding.tsx`, `appSettings.ts`
- `docs/screens/onboarding.md`, `docs/screens/settings.md`
- No new dependency

## MCP

No new tool. Signing in and choosing what comes on the computer are the user's clicks, not an agent's.

## Board

Design canvas "Nightdog: project kiezen van GitHub": the clickable flow, boards 1 to 5, the five states when something is wrong, dark, and *URL* with its three private cases. It replaces board Onboarding 2.

## To try first

- The sign-in without a terminal, for real, on macOS and Windows. Only read in the source of `gh` 2.89.0 so far: from the development container GitHub refused the request (HTTP 415).
- The credential helper with a path that has a space (`C:\Program Files\GitHub CLI`).
- That a sign-in for GitLab in the terminal is remembered, so *Try again* works: macOS and Git for Windows usually come with a credential helper, Linux often does not.

## Done when

- [ ] On a computer without `gh` and without a Git sign-in: from first start to an indexed private repository without a terminal
- [ ] Tests with recorded answers: code and address read, another address refused, code expired, cancelled, no connection, list with two pages, empty list, already on this computer
- [ ] Tests for the clone: helper only in that clone, progress, cancel leaves an existing folder alone
- [ ] Tests for a private repository by URL: not signed in, no access with this account, another host, and an SSH key that still works without `gh`
- [ ] Matches the board in light and dark, works with the keyboard, on the three systems
- [ ] Docs updated; guard, typecheck and tests green

## Out of scope

- Working without a local copy: that is the planned server
- More than one GitHub account at a time, GitHub Enterprise, a list for GitLab or Bitbucket
- Making a new repository
- Env files: they are rightly not in Git, so Preview of a fresh clone may ask for them. Worth its own plan.
