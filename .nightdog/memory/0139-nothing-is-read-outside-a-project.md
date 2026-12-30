---
status: accepted
date: 2026-12-30
---

# 0139 The MCP server reads nothing outside a project

**Decision.** Started in the home folder or the root of a disk, every `nightdog_` tool answers that it needs `path`, and reads nothing. The server's instructions and the slash commands say the same. A `path` that points there is refused too.

**Why.** Some AI tools start the server outside the project; Freebuff's desktop app does so in the home folder, according to a guide by others. Nightdog then read the whole home folder as if it was a project.

**Alternatives.** The one app it finds in the home folder: quietly the wrong project as soon as there are two. The project that is open in the Nightdog app: the user can have another one open in the AI tool.
