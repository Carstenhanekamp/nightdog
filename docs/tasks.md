# Tasks

Your own agent (Claude Code, Codex, Cursor, opencode, Freebuff or another AI tool) does the work; Nightdog shows it and judges it (plan 0070). Nightdog never starts an AI that writes code. It shows what the agent does only from what the agent reports itself through its MCP server (decision 0032).

## How a task moves

1. **Copy for your agent**: on an issue, a security finding, a findability problem and other screens, *Copy for your agent* copies a line: Nightdog's prompt, plus how to work with Nightdog's MCP server. You paste it into your agent. Nightdog makes no task yet.
2. **Running** (also in [the panel in the chat](screens/mcp.md#the-panel-in-the-chat)): the agent calls `nightdog_task` with `open` (or picks up a task by id) and its steps. Each finished step moves the progress bar.
3. **Checked**: before it says it is done, the agent calls `nightdog_check` (below). What is still open shows on the task.
4. **Ready for review**: the agent reported `done` with its pull request, and the last check found nothing open. Without a PR the task is *Done*.
5. **Your turn**: `done` while the check still found something, or a check that stopped. The task's page starts with *Next step*: a line to copy for your agent, such as *Solve what nightdog_check found on task …, then call nightdog_check again*. *Dismiss* takes the task off the list and leaves the branch and the PR.
6. **Merged**: you merged, in Nightdog for a pull request Nightdog checked itself, or on GitHub. On a screen that shows tasks, Nightdog asks GitHub once a minute about their open pull requests. After a merge it runs `git fetch` and looks for the problem again on a copy of what was merged. Issues come from your folder, so until the merge is in it, the task says *not in your folder yet* and its issues show *Merged*; *Update folder* brings it in. After that Nightdog runs the security scanners you use again, and what is left shows as open; Findability and Domains follow at their own next check. The task then moves to the *Merged* tab of Issues, unless it has points under *Before the deploy*: those stay in view until *Dismiss*, which leaves the task on the *Merged* tab. A pull request you close without merging clears the task.
7. **Failed**: the agent calls `nightdog_task` with `failed` and the reason. *Try again* copies a line that asks the agent to try again.

Every state that needs you has one next step on the task, and a click on the task opens its page.

## Before you copy

For two or more issues a window shows what goes along: at most 20 at once, the errors ticked. You can untick and write what the agent must leave alone (decision 0102).

## The page of a fix

A click on a task opens it, from Issues, Overview, Security, the menu bar or search:

- **The strip**: sent, built, checked, merged, live. *Live* is filled only when your host told GitHub that the merged version is on the production site; otherwise Nightdog does not know.
- **What changed**: in plain words from the agent, or the code per file. The code is cut when it is long.
- **How we know it works**: whether the problem is still found when Nightdog looks again the same way it was found, then the project's own checks. A live site, a domain, a build or the Git history cannot be checked on a branch, so for those it says that it is checked after the merge. The same goes for a problem that is only in files you did not push: the branch never had it, so Nightdog does not call it solved.
- **Remember for next time**: adds a short rule about this kind of problem to `AGENTS.md` in your folder, after a click.
- **Merge** (decision 0099): opens a window that says what goes in, what happens at your host, and what to do first. Nightdog merges with the method your repository uses, and only the commit it checked. It stops, and says why, when the pull request has newer commits, a check on GitHub failed or still runs, there is a conflict, or you have not ticked the points of *Before the deploy*. With a merge queue GitHub merges a little later. Agents and the MCP tools can never merge. Tasks from earlier versions, which Nightdog ran itself, can still be merged here; a pull request your agent opened is merged on GitHub.
- **What is left**: after the merge, the open steps: update your folder, what you do yourself, and whether it is live.

*Update folder* (decision 0100) only adds the commits from GitHub to your default branch. Your own changes stay as they are. When you are on another branch, have commits that are not on GitHub, or the update touches a file you changed or made yourself (also one that Git ignores, such as `.env.local`), it changes nothing and says which.

## What Nightdog checks

`nightdog_check` runs the checks on the agent's last commit, in a clean folder of their own that is removed afterwards. So they never touch the agent's folder, and what passes is exactly that commit (plan 0048, decision 0072). One after another:

1. everything is committed, and an open pull request has the same commit
2. installing from the lockfile works
3. the scripts in `package.json` that exist: `lint`, `typecheck` (also `type-check`, `check-types`, `tsc`), `test`, `test:unit` and `build`. No end-to-end tests. Ten minutes per script at most.

A script that fails runs once more on the commit the branch started from. When it failed there too it shows as *already failed* and does not hold the PR back. That happens for example when the build needs a `.env`: the folder has none, because Nightdog does not copy secrets. When the branch gets a new commit during the checks, the agent is asked to check again. In a monorepo the scripts of the opened project run. A project without any of these scripts is never ready.

### Documentation

When the branch takes something away that your documentation still names, or adds a line that names something that is not there, `nightdog_check` says so with the file and line, and asks the agent to correct it in the same pull request (plan 0074). It is a warning: the work is still ready. What was wrong before the branch is not repeated there, also when the branch renamed the page; that is on Issues. A task for a documentation issue itself is only ready when that issue is no longer found.

### Before the deploy

What a person must do before the change goes live, such as a database migration, rights on a folder or a new environment variable. The agent reports it with `done`, and it shows under the task.


## Package updates

Known leaks in packages (OSV-Scanner) are not mixed with code issues. *Update packages* on Issues copies them as one task for your agent.

**Apply fix** (plan 0070, step 5) updates one package without an AI, when its fixed version is in the same major version (on `0.x`: the same minor). The window shows the change, such as `next 16.2.6 → 16.2.9`. On the click Nightdog makes branch `nightdog/<id>` from your base branch in its own folder, raises the version in `package.json` (keeping `^`, `~` or an exact version), installs with your package manager, and checks that the lockfile has the fixed version or newer and no longer the old one. Then it commits, pushes, opens a draft pull request and runs the checks of `nightdog_check`; when they pass the pull request is marked ready. It is a task of Nightdog's own, so you can merge it in Nightdog. A new major version, a package with no fixed version, a version range that is not plain, or an old version that another package keeps in the lockfile has no button or ends as *Failed* with the reason: copy those for your agent. Its prompt asks to keep packages that belong together on one version, to avoid a new major version, and to say whether a database migration is needed.

## Stop and dismiss

*Stop* marks a running task as stopped. The agent learns it at its next `nightdog_task` call and stops. A task stays as it is until the agent reports, so an agent without Nightdog's MCP server never moves it: stop it yourself.

A failed task leaves the list when all its issues went along in a pull request that was merged later. Finished tasks leave this computer after a week and merged ones after 90 days; one that waits for you never does. *Your turn* stays until you clear it. Tasks are kept on this computer only, in the cache folder, not in your repo.

## For AI tools

`nightdog_task` (in every profile):

- `open` with a short title, `issues` and `steps`: the agent opens a task of its own for what you asked (plan 0070). It runs at once and shows on Tasks; only real issue keys are kept, with the title and place of each issue, so the proof can still name one that is solved
- without `task`: the open tasks, one line each, and which one is next
- with `task` only: its full prompt
- `changed` with `done`: what changed, in plain words, for the page of the fix
- `deploy` with `done`: what a person must do before this goes live
- `start` with `steps` (a few words each), `step` (how many are finished), `done` with `pr` and `branch`, or `failed` with the reason: one line back, or "stopped by the user"

`nightdog_check` (Build and Ship, plan 0070): the agent calls it before it says it is done. Nightdog runs the checks above on the agent's last commit, in a clean copy in Nightdog's cache folder, compared with the branch its pull request goes into, or the [default branch](screens/git.md) without one. With `issues`, or a `task`, it also looks for those problems again, and says per issue: *gone*, *still there*, or *cannot be checked here* (a live site, a domain, the Git history, a missing scanner, or a problem that was only in files you did not push). Only *gone* counts as gone. For a small change it shows the lines before and after, never a line that may hold a key or password. With `task` the result shows on the task: *Your turn* with what is open, or ready. It works from a worktree of the project too.

A problem that moved is not gone. With the file or the collection under another name, or with a rule that no longer lets everyone change data but still lets everyone create it, it is *still there*. When you are fine with that last one, as for a public form, ignore that issue on *Issues*.

The lines before and after a fix, and the error of a check, are shown without keys and passwords. Nightdog hides a line that may hold one, and a few lines below it, so it sometimes hides an ordinary line too. It works from names and patterns, so it can miss a password that stands in the middle of ordinary text.

It stops, and checks nothing, when:

- GitHub does not answer the question whether the branch has a pull request (a login problem or offline): the base is then unknown
- the folder is not on a branch, or is on the base branch itself
- something is not committed
- the pull request on GitHub has another commit than the folder
- a commit copies all files of the base instead of starting from it (decision 0107)
- the change touches more than 300 files compared with the base, unless `large` says the user wants that

A running task stays running after a check, so the agent can still report steps; `done` while the check found something open makes it *Your turn*, and the page of the fix then gives a line to give the agent. Only a commit that passed is recorded as checked, so only that one can be merged. Tasks that earlier versions of Nightdog ran itself are not changed by `nightdog_check`. A task opened in a worktree belongs to the project's main folder, for both tools. The scripts come from the agent's commit, so a changed `test` script passes too: read the change before you merge it.

### The agent's workflow

Nightdog's MCP server tells every client how to work with it, in its instructions, so no skill needs installing (plan 0070): look at what Nightdog found, open a task, work on a new branch from the base, `nightdog_check` until it says ready, open a draft pull request into the branch it compared with, then `done`. It never merges or deploys: you do that in Nightdog.
