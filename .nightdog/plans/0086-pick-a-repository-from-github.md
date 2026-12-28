---
status: approved
step: test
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

- **Already signed in to `gh`**: Nightdog looks before it shows anything, and goes straight to the list.
- **More than one account**: one list with the repositories of all of them. Nobody has to know which account a repository belongs to.
- **Already on this computer**: the row says so and has *Open* instead of *Clone*, so nobody gets a second copy.
- **A folder without a question**: the projects folder from Settings, otherwise `~/Nightdog`. It is shown under the list with *Change…*, which also saves it in Settings.
- **Two repositories with the same name**: the second one goes in `<repository>-<owner>`, for example `website` and `website-harbour-studio`. *Open* is only offered when the folder really is that repository.
- **An error stays where it happens**: in the row or in the panel, with the one button that solves it.

## Steps

1. **Look first** (`packages/adapters/src/github.ts`). `gh auth status --json hosts` gives every account on `github.com`, which one is active, and whether its token still works. An older `gh` without `--json`: read its text. While it looks the panel shows a skeleton, not the sign-in button. No answer from GitHub is *not reachable*, not *signed out*. A sign-in in the browser, GitHub Desktop or an editor does not count: `gh` cannot use those. With the browser signed in, approving takes a paste and a click.
2. **Sign in** (`packages/adapters/src/github.ts`). `gh auth login --hostname github.com --web` without a terminal prints a code and an address, then waits. `--git-protocol` is left out: `gh` would change that setting for every account. Nightdog reads the code, and accepts only `https://github.com/login/device` as the address to open. *Cancel*, *Skip* and closing the app stop the process. `gh` keeps the token. A new sign-in becomes the active account of `gh`; when there was one already, Nightdog puts that one back, so the user's terminal does not change. On a computer without a keychain `gh` writes the token to its own file: then the panel says so.
3. **Install `gh` when it is missing**, in the same click, the way the scanners are installed (decision 0034): from GitHub's own release, a fixed version, checked against a SHA-256 in the code, into Nightdog's tools folder. The archive holds `gh` in a subfolder, which `installScanner` did not handle yet. `findBin("gh")` also looks in the tools folder.
4. **The list**. `gh api user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100`. The first page shows at once, further pages follow, 1,000 at most. Archived repositories are left out. *On this computer* compares the `origin` of the recent projects and of the folders directly in the projects folder, with `remoteName`.
5. **The right account per project.** `gh` itself knows one active account at a time, and its own credential helper refuses another one. So Nightdog chooses:
   - The list is read once per account and merged. A repository that several can open uses the account that owns it, then the one with the most rights, then the active one. With two accounts a row says *via …* when the owner is not one of them. A menu narrows the list to one account and has *Add account…*.
   - The clone remembers its account in its own `.git/config` (`nightdog.githubAccount`): on this computer, not in Git, so not shared with a team.
   - `ghRun` is the only place that starts `gh`. It reads that account and gives the call its token (`gh auth token --user`) as `GH_TOKEN`: in memory, for that one call, never stored or logged. Pull requests, checks, deployments and merges then work for every project, also from the MCP server.
   - A project opened as a folder has no account noted. Then the active one is tried first and the others after it; the one that works is kept in memory.
   - An account whose token no longer works gets a row *… is signed out* with *Sign in again*; the others keep working.
6. **Clone** (`cloneRepo`). For a repository from the list, `git clone --config` puts a credential helper for `https://github.com` in that clone only: a line that asks `gh` for the token of its account each time. The token itself is not in the file. The account name goes into a shell line, so only letters, digits, `-` and `_` are accepted. So a private repository clones, *Update folder* and a push from an agent work later, and the user's own Git settings stay as they are. `--progress` gives the percentage; *Cancel* stops Git and removes the half-made folder, but only a folder this clone made itself.
7. **Screen** (`Onboarding.tsx`): the source switch, the states of the board, and the projects folder. *URL* keeps today's clone, now with the projects folder filled in, progress and *Cancel*.
   **The folder** is `<projects folder>/<repository>`. Taken by something else: `<repository>-<owner>`, the owner in lower case. Taken by the same repository (its `origin`): that folder opens. Both names taken: the message that is there today, and nothing is touched.
   **A private repository by URL.** A host answers the same for a private repository and a wrong address, so the screen names both. Today all three cases below give one line, "No access to this repository".
   - `github.com`, not signed in: *Continue with GitHub*; after signing in the clone starts by itself. Access the computer already has (an SSH key, another credential helper) is tried first, so it keeps working without `gh`.
   - `github.com`, signed in, still no with any of the accounts: the account name (or *your accounts*), and that the owner can add it.
   - Another host: Nightdog has no sign-in for it and never asks for a password (decision 0062). It shows one command to run in a terminal, `git ls-remote <url>`, where Git itself asks and, with a credential helper, remembers. Then *Try again*.
8. **Elsewhere**: where the app now says `gh auth login` (`Fix.tsx`, the MCP page), a button that opens this sign-in. Separate pull request.

## Files

- `packages/adapters/src`: `gh.ts` (starting `gh` as the right account), `accounts.ts` (sign in, the list), `clone.ts`, `tools.ts` (download, shared with `scanners.ts`)
- `packages/protocol`: `GitHubStatus`, `SignInStep`, `SignInResult`, `Repo`, `RepoPage`, `CloneResult`
- `apps/desktop/sidecar/rpc.ts`: `github.status`, `github.signIn` (also the event with the code), `github.cancel`, `github.repos`, `projects.dir`; `project.clone` takes an account, `project.cancelClone`; event `clone.progress`
- `apps/desktop/src`: `AddProject.tsx`, `repos.ts`, `Onboarding.tsx`, `Settings.tsx`
- `docs/screens/onboarding.md`, `docs/screens/settings.md`
- No new dependency

## MCP

No new tool. Signing in and choosing what comes on the computer are the user's clicks, not an agent's.

## Board

Design canvas "Nightdog: project kiezen van GitHub": the clickable flow, boards 1 to 5, the five states when something is wrong, dark, and *URL* with its three private cases, and four boards for looking first and more than one account. It replaces board Onboarding 2. Different from board B4: a folder that is the same repository opens by itself, so the row has no *Open*. When the system has no way to copy for us, the code panel has one button *Copy code and open GitHub*.

## To try first

Tried on 2026-12-28 with `gh` 2.89.0 and two made-up accounts, on Linux: a token per account works, `gh`'s own helper refuses the account that is not active, and the helper of step 6 gives the right one while the active account stays the same. Tried with 2.108.0, the version Nightdog installs: the same, and the answers for no connection. The helper with a space and a quote in its path is a test, and runs on Windows in CI. Still to try:

- The sign-in without a terminal, for real, on macOS and Windows. Only read in the source of `gh` 2.108.0 so far: from the development container GitHub refused the request (HTTP 415).
- That a sign-in for GitLab in the terminal is remembered, so *Try again* works: macOS and Git for Windows usually come with a credential helper, Linux often does not.

## Done when

- [ ] On a computer without `gh` and without a Git sign-in: from first start to an indexed private repository without a terminal
- [x] Tests with recorded answers: code and address read, another address refused, code expired, cancelled, no connection, list with two pages, empty list, already on this computer
- [x] Tests for the clone: helper only in that clone, progress, cancel leaves an existing folder alone
- [x] Tests for accounts: none, one, two, one signed out, the same repository through both, the active account changed after the clone, and the active account unchanged after *Add account…*
- [x] Tests for a private repository by URL: not signed in, no access with this account, another host, and an SSH key that still works without `gh`
- [ ] Matches the board in light and dark, works with the keyboard, on the three systems
- [x] Docs updated; guard, typecheck and tests green

## Out of scope

- Working without a local copy: that is the planned server
- GitHub Enterprise, a list for GitLab or Bitbucket
- Making a new repository
- The name and email on commits: Git takes those from its own settings, not from the account. With two accounts that can be the wrong one. Worth its own plan.
- What an agent does with `gh` in its own terminal: that is the active account. `git push` does use the account of the project.
- Env files: they are rightly not in Git, so Preview of a fresh clone may ask for them. Worth its own plan.
