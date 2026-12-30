---
status: approved
step: check
branch: claude/ready-for-0-1-1
---

# Plan 0095: Ready for 0.1.1

## Goal

What the release of 0.1.0 showed is put right before the next one.

## Steps

1. **Connect AI tools does not wait for GitHub.** The overview asked `gh auth status` as well, which asks GitHub and took 8 seconds on a Mac. Only the *Services* card needs that, so it gets its own call (`mcp.services`).
2. **A release text we write ourselves**, in `docs/releases/<version>.md`. The release stops at the start when the file is missing. GitHub's own list of pull requests goes away: for 0.1.0 it was long and full of the old name.
3. **Licence texts in the app** (decision 0141).
4. **The release workflow.** A signature names the version it is for. A second run fills the draft that is there instead of making another one, and stops when that version is published. The actions in the job with the update key are pinned to a commit.
5. **Removing Nightdog.** The guide also names the folders of the app itself.

## Done when

- [x] *Connect AI tools* shows the list while GitHub does not answer
- [ ] *Settings › About › Open licenses* opens the file in a built app
- [ ] The Mac, Windows and Linux builds carry `licenses.txt`
- [x] Guard, typecheck and tests pass

## Not in it

The signature check on the version in the updater itself (`requireSignedVersion`): 0.1.0 was signed without one, so it can only come later. The version number goes up in the release itself.
