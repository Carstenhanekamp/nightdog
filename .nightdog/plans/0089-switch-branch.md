---
status: approved
step: check
branch: claude/switch-branch
---

# Plan 0089: Switch to another branch

## Goal

The user puts their folder on another branch from inside Nightdog, `main` included, without a terminal and without losing work.

## Why

Issues, Structure, Components, the previews and the dev server all read the user's folder, so they show the branch that folder is on. Nightdog can only make a *new* branch (decision 0033). Someone who wants to see or test `main` has to know that, and has to use a terminal. The *Branch* card on Issues does not help: it compares a branch with `main`, so `main` itself is not in its list.

## What the user sees

One dialog, **Switch branch**, that opens from two places:

- **Git and environments**, card *Your folder*: a button *Switch branch*.
- **Issues** and **Security**, card *Branch*: `main` joins the list. The branch chosen there has a button *Switch to branch*, next to *Scan branch*. For `main` there is only *Switch to branch*, since there is nothing to compare it with.

The dialog has the list of branches (the one the folder is on is marked, branches that are only on GitHub say so) and under it only the lines that apply:

| Situation | What the dialog says | What the user can do |
|---|---|---|
| Nothing special | nothing | *Switch* |
| Changes that are not committed | *3 changed files come along*, with their names | *Cancel* or *Switch and take them along* |
| The dev server runs, started by Nightdog | *The dev server stops. It starts again when you open a page* | *Switch*. It stops after the switch, so a refused switch leaves it alone |
| The dev server runs, started elsewhere | *Your dev server keeps running and will show the other branch* | *Switch* |
| A task is being worked on | *"Fix the sitemap" is being worked on. An AI tool in this folder continues on the other branch* | *Cancel* or *Switch* |
| Other packages on that branch | *This branch uses other packages. You install them after the switch* | *Switch*; then the window shows the command to copy |

## When it does not switch

Nightdog changes nothing and says why:

| Reason | Text |
|---|---|
| A changed, new or ignored file is in the way | *Files of your own are in the way: web/page.tsx. Nothing changed. Commit or move them first.* |
| The branch is open in another folder (a worktree) | *This branch is already open in …* with the path |
| A merge or rebase is half done | *Finish the merge in this folder first* |
| The folder has commits that are on no branch | *This folder has 1 commit that is on no branch. Keep it first, in a terminal: `git switch -c my-work`*. *New branch* starts from the default branch and would leave the commit behind too, so it refuses as well |
| The app's folder does not exist on that branch | *This branch does not have the folder web* |

The last two are not refused by Git: tried on 2026-12-29 with Git 2.50.1. Git leaves the loose commit behind with only a warning, and removes the app's folder while the project is open.

## How it switches

`switchBranch(root, name)` in `packages/adapters/src/git.ts`:

1. The name must be a branch that exists here or on GitHub, by its exact name, so nothing else reaches Git.
2. Only on GitHub: `git fetch origin <name>`, then `git switch -c <name> --track origin/<name>`. Without a connection: what was fetched last.
3. Otherwise `git switch <name>`, then the commits GitHub has more are added with the same fast-forward as *Update folder* (decision 0100). The branch has commits of its own, or a file is in the way: it stays as it is, and the page says so.
4. Always with `--no-overwrite-ignore`. **By default Git overwrites an ignored file such as `.env.local` without a word when the other branch has that file.** Tried: the user's keys were gone.

Never: `--force`, `--discard-changes`, `--merge`, a stash, a push.

**A bug in 0.1.0 that this fixes too.** *New branch* runs `git switch -c` without that option. Tried: it overwrites `.env.local` in the same way, when the default branch has that file and the current branch ignores it. Step 1 repairs it, and can go into 0.1.1 even when the rest waits.

## After the switch

- The file watcher sees the change and the index follows, as after *Update folder*. Git, Issues and Overview are read again.
- **Security scans.** The last result has no branch, so after a switch Security would show the findings of the old branch. Worse, the next scan would call everything that is not on the new branch *resolved*. Each run gets the branch and the commit it ran on. On another branch the page says *Scanned on claude/new-header, not on this branch*. A finding that is gone counts as *resolved* only when the new branch contains the commit scanned before: a fix on a branch made from `main` still resolves it, a switch to a branch beside it does not. A scan during which the folder moved is not used.

## Steps

1. `git.ts`: `--no-overwrite-ignore` in `createBranch`, with a test that keeps `.env.local`. The *files in the way* message of `updateFolder` becomes shared.
2. `git.ts`: `switchBranch` and `readSwitch(root, name)`, which gives the lines and the reasons above without changing anything. Tests in real temporary repositories for every row of both tables.
3. `apps/desktop/sidecar`: `git.switchCheck` and `git.switch`. The second one checks the reasons again, since time passes between the two. `activity.ts` gets *Switching branch*.
4. `packages/mcp/src/security.ts` and `packages/protocol`: `branch` on a scan run, and no *resolved* across branches. A run from before this has no branch and counts as unknown: it shows as today, until the next scan.
5. `apps/desktop/src/SwitchBranch.tsx`: the dialog. Buttons in `Git.tsx` and `BranchScan.tsx`.
6. Docs: `docs/screens/git.md` (also the line that says when Nightdog changes the folder), `issues.md` and `security.md`. Decision 0134.

## Data

Only `branch?: string` and `commit?: string` on a stored scan run, in the cache folder on this computer. Nothing in `.nightdog/`.

## MCP tool

None. An agent can switch a branch itself, and a tool that moves the user's folder goes against *only from a click*. `nightdog_git` already says which branches there are.

## Board

The Git board has no switch. The dialog follows *New branch*: same width, same buttons.

## Decision to record

0134: changes that are not committed come along, after a warning. Git does the same, and the user sees which files. **Alternatives.** Refuse until everything is committed: someone who does not know Git is stuck, and Nightdog itself writes files (*Ignore*, *Add to AGENTS.md*). Put them away in a stash: work seems to disappear.

## What Nightdog cannot see

It knows a task only when the AI tool reports it through Nightdog, and not in which folder that tool works. So the warning can be missing when an agent works without a task, and can appear when the agent works in a folder of its own.

## Done when

- [ ] From a feature branch to `main` and back from the Git page, and Issues shows the issues of the branch the folder is on
- [ ] A branch that is only on GitHub opens with its newest commits
- [ ] `.env.local` is unchanged after every switch and after *New branch*, or the switch is refused
- [ ] Every row of both tables has a test
- [ ] Security never shows findings of another branch without saying so
- [ ] Loading, empty (only one branch) and error states
- [ ] Tried by hand on macOS; paths and messages also right on Windows
- [ ] Guard, typecheck and tests pass

## Not in this plan

- Committing or putting away changes from this dialog.
- Looking at a branch without switching to it. *Scan branch* does that for the scanners only.
- Installing the packages by itself after the switch.
- Deleting branches.
