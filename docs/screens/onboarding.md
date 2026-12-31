# Onboarding

The first start of Nightdog, when there is no recent project yet. Four steps; *Skip* in the top bar skips the rest and goes to the Overview. Finished or skipped, it does not come back (stored in the app's own storage, not in a project). *Add project…* in the project switcher opens it again at step 2.

## Steps

1. **Start**: *Local*, everything stays on this computer. *Self-hosted* and *Cloud* are shown as *Soon*: the server is planned and not built yet (decision 0061); *Cloud* only names the coming hosted option and has no link or sign-in (decision 0113).
2. **Project**: pick the web app you want to work on. The project opens right away; a box shows what was found (name and number of files, Next.js, Payload), and *Next* works.
   - *GitHub*: sign in once and choose a repository from the list. See [Picking from GitHub](#picking-from-github).
   - *Folder*: a folder that is already on this computer. When the folder itself is no app but has one in a subfolder (`site`, `apps/web`, at most two folders deep), Nightdog opens that subfolder; with more than one it asks which. This goes for every way to open a project. A monorepo (`workspaces` or `pnpm-workspace.yaml`) opens at its root.
   - *URL*: the address of a repository on GitHub or another host (`https://…`, `git@host:owner/repo.git`, `ssh://…`, or short `github.com/owner/repo`).
   - *Live site*: the address of a site that is online, when you do not have its code here. Nightdog makes a folder with only that address in it.
3. **AI tools**: *Connect* puts Nightdog's MCP server into Claude Code, Codex, Cursor, opencode or Freebuff, the same as on the MCP page. *Another AI tool* gives the lines for any other tool. They get every tool Nightdog has, except the two that write drafts; you switch tools on and off on the MCP page.
4. **Index**: Nightdog reads the project once; the steps fill in with the number of routes, components and collections when it is done. Then *Install and scan* looks for leaked keys, unsafe code and packages with known leaks: it installs the free scanners that are missing and runs them, and nothing happens without that click. *Go to overview* works at any time; both go on in the background.

## Picking from GitHub

Nightdog uses `gh`, GitHub's own command line tool (decision 0129). It first looks whether you are signed in there already; then the list shows at once. A sign-in in your browser or in GitHub Desktop does not count, `gh` cannot use those.

*Continue with GitHub* copies a one-time code and opens GitHub in your browser. Paste the code and approve; the app continues by itself. GitHub's page says *GitHub CLI*, not Nightdog. When `gh` is not on your computer, the same click installs it in Nightdog's own tools folder. `gh` keeps the sign-in in the keychain of your computer, or in a file of its own when there is no keychain; Nightdog does not store it.

The list has every repository you can open, also those of organisations, with the newest work first. Archived ones are left out, and it stops at 1,000 per account. A repository that is on this computer already has *Open* instead of *Clone*. Is one missing? An owner of the organisation may have to approve GitHub CLI there; or use *URL*.

### More than one account

Accounts you added with `gh auth login` are all there, in one list; *Add account…* in the account menu adds another. Behind the owner it says *via …* when the owner is not one of your accounts.

Each clone remembers which account it came from, in its own `.git/config`. Nightdog uses that account for the pull requests, checks and merges of the project, and `git pull` and `git push` in that folder use it too. The active account of `gh` in your terminal does not change. A project you opened as a folder has no account noted: then Nightdog tries the active one first, and another one when that has no access.

## Where a clone goes

In the projects folder from Settings, or `~/Nightdog` when none is chosen. *Change…* chooses another one and saves it in Settings. The subfolder has the name of the repository. When another repository with the same name is there already, the owner goes behind it: `website` and `website-harbour-studio`. When the same repository is there already, it opens instead of being cloned again.

*Cancel* stops the clone and removes what it had made.

## Private repositories by URL

Nightdog first uses the Git access already on this computer: your SSH key or credential helper. On github.com it then tries the accounts in `gh`. It never asks for a password and never accepts an unknown SSH host on its own (decision 0062). A host gives the same answer for a private repository and for a wrong address, so the screen names both.

| Message | What to do |
|---|---|
| Is this repository private? | *Continue with GitHub*; the clone starts by itself after signing in. |
| … cannot open this repository | Check the address, or ask the owner to add your account. |
| Git on this computer cannot open this repository | Another host than GitHub: run the command that is shown once in your terminal and sign in when it asks. Then *Try again*. |
| This server is not yet known on this computer | Clone once in your terminal and accept the host key. |
| The server is not reachable | Check the URL and your connection. |
| The folder … already exists and is not empty | Choose another folder with *Change…*, or open the existing one with *Folder*. |

Deploy keys, access tokens and starting from a recipe are not built yet.
