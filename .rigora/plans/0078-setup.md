---
status: approved
step: build
branch: feat/setup
---

# Plan 0078: Setup replaces Workflows and Packages

Approved by the maintainer in chat on 2026-12-27, with one change to the proposal: Rigora does not ask for features, because the building happens in the user's agent.

## Goal

One screen for what a project has once and rarely changes. Work in progress stays on Overview (Tasks), where it already shows.

## Steps

1. **Fault first.** Packages read while the index is still loading misses files that exist as a route (`src/app/llms.txt/route.ts`), and offers to install them again. The sidecar waits for the index before it judges or installs a recipe.
2. **Setup screen** in place of Workflows, under *Build and ship*:
   - *Agent instructions*: the skills in `.claude/skills/` with *Edit* (the editor of plan 0013), and `AGENTS.md` (in sync, outdated, missing).
   - *CI file*: in sync, outdated, missing, with the dialog of plan 0047.
   - *Parts*: every recipe as present or missing, with *Install* (shows every change first) and *Add custom recipe*.
3. **Recipes where the problem is.** *No llms.txt* and *No sitemap.xml* on Findability get *Install*, with the same dialog. Only a missing robots.txt does not: the recipe makes both files and counts as present once there is a sitemap.
4. **Remove** the Packages and Workflows screens, *New feature* (dialog, menu item, Cmd+N), running a plan's checks by hand, and the code only they use. `rigora_packages`, `/feature` in the agent's chat and existing feature tasks keep working.
5. Docs: `docs/screens/setup.md` replaces `workflows.md` and `packages.md`; `docs/menu.md`.

## Done when

- A test opens the packages before the index is ready and gets *installed* for a route-based llms.txt.
- No link in the app, the menu or the docs leads to a removed screen.
- Loading, empty and error states; checked in light, dark and a narrow window.

## Out of scope

- An *outdated* state for recipes: a recipe has no version to compare with. AGENTS.md and the CI file do have it.
