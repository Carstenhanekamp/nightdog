---
status: accepted
date: 2026-12-30
---

# 0133 Freebuff gets one entry in its own file

**Decision.** *Connect* for Freebuff merges one `nightdog` entry into `~/.agents/mcp.json`, as for Cursor. opencode connects through its own command (decision 0012), version 1 only. Zed, VS Code and Claude Desktop get lines to copy (plan 0088).

**Why.** Freebuff has no command to add a server. Its file is plain JSON that only holds servers, and it is the same file for its CLI and its desktop app, so nothing of the user can get lost. Zed's settings file can hold comments, which our JSON writer would throw away.

**Consequences.** The entry holds only `command` and `args`: with a key it does not know, Freebuff skips the whole file. opencode 2 keeps servers in another shape and may write them into the project, so *Connect* refuses it until it is tried.
