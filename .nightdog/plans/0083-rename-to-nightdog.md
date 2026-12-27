---
status: approved
step: check
branch: claude/rigora-nightdog-migration-c69e47
---

# Plan 0083: Rigora becomes Nightdog

Decision 0126. One pull request, because the names depend on each other.

## Steps

1. Code: visible texts, app id `dev.nightdog.desktop`, crate and binaries, `@nightdog/*`, `NIGHTDOG_*`, storage keys, cache and tools folders, keychain service.
2. MCP: server name, 24 tools, 22 slash commands, the panel's address, the texts an agent reads.
3. What the app writes in a project: `.nightdog/`, `nightdog.yml`, `nightdog/<task>` branches, the workflow markers.
4. Docs, skills, templates, licence line of `packages/protocol`, wordmarks and app icon (the watchdog of the website), screenshots.
5. The guard blocks the old and the new name of the private repository.
6. After the merge: rename the repository on GitHub and check the CLA webhook and the required checks.

## Out of scope

Reading the old names, and rewriting older plans and decisions.
