---
status: accepted
date: 2026-12-28
---

# 0129 Sign in to GitHub through GitHub's own CLI

**Decision.** *Continue with GitHub* starts `gh auth login --web` in the background and shows its one-time code in the app (plan 0086). There is no GitHub app of Nightdog and no sign-in service. This replaces the line "GitHub-account via an app" in decision 0062.

**Why.** Nightdog already reads pull requests, checks and deployments through `gh`, so one sign-in covers everything. The token stays with `gh`, in the keychain of the computer where there is one. Nightdog asks for it per call, for the account of the project, and does not store or log it. It is not an account with Nightdog.

**Alternatives.** A GitHub app of our own: access per repository instead of all of them, and our own name on GitHub's page, but it needs a registration that someone maintains, and Nightdog would have to keep tokens. A token the user pastes: needs no tool, but making one is the hard part for the people this is for.

**Consequence.** GitHub's page says *GitHub CLI*, not Nightdog, and asks for access to all repositories, gists and the list of organisations. The screen says beforehand which name to expect. An organisation can block GitHub CLI; its repositories are then missing from the list.

**More than one account.** The project decides which account is used, not the active account of `gh`. Nightdog notes the account in the `.git/config` of the clone and leaves the active account alone. Switching the active account with `gh auth switch` was the other way: simpler, but it would change what the user's own terminal does, and two projects open at the same time would get in each other's way.
