---
status: draft
step: design
branch: claude/clever-mccarthy-yk67ck
---

# Plan 0088: Any AI tool can use Nightdog's MCP server

## Goal

Somebody who works in opencode, Zed, Freebuff or another AI tool connects Nightdog as easily as somebody with Claude Code, Codex or Cursor. The server itself needs no change: it is plain MCP over stdio. What is missing is the last step, getting the right lines in the right file.

## What is there today

*Other AI tool* on *MCP and AI tools* shows one JSON block for every tool. It falls short in four ways:

1. **The wrong shape for some tools.** It is always `mcpServers`. Zed wants `context_servers`, opencode wants `mcp` with the command as one list, VS Code wants `servers`.
2. **It ties the tool to one project.** The block holds the folder of the open project. In a settings file that counts for all projects, the tool then keeps reading the first project, also when you work in another one.
3. **No proof that it works.** *Last call* only knows Claude, Codex and Cursor. Calls of other tools are already noted in `mcp-calls.json`, but not shown.
4. **Not in the onboarding.** Somebody without one of the three sees only *Not found* there.

## What the user sees

1. **opencode gets its own card** with *Connect*, next to Claude Code, Codex and Cursor. Also in the onboarding.
2. ***Other AI tool*** starts with a choice: Zed, Freebuff, VS Code, Claude Desktop, Other. Each shows where to put it and the block in that tool's shape, with *Copy*.
3. **A tool that called Nightdog shows up by itself**: a card with the name it gives and *Last call 2 min ago*. No list of names to maintain.
4. **The onboarding** gets the same *Other AI tool* button under the list.

## Per tool

| Tool | How | Shape | Folder in the block | Known from |
|---|---|---|---|---|
| opencode | *Connect*, its own CLI | `mcp.nightdog = { type: "local", command: [...] }` | no | tried, 1.19.6 |
| Zed | copy, *Settings › AI › MCP Servers* or `settings.json` | `context_servers.nightdog = { command, args }` | no, starts in the project | shape: Zed's docs; folder: issues in Zed's repository |
| Freebuff | copy, `~/.agents/mcp.json` | `mcpServers.nightdog = { command, args }` | to be tried | Codebuff's docs and guides by others |
| VS Code | copy, *MCP: Open User Configuration* | `servers.nightdog = { type: "stdio", command, args }` | `${workspaceFolder}` | VS Code's docs, through a search |
| Claude Desktop | copy, as today | `mcpServers.nightdog = { command, args }` | yes, it has no project of its own | as today |
| Other | copy | `mcpServers.nightdog = { command, args }` | yes, with a line that says so | - |

Why Zed and Freebuff have no *Connect*: they have no command for it that we know of, so Nightdog would have to change their settings files itself. Zed's file can hold comments, which our JSON writer would throw away. Decision 0012 says: the tool's own CLI where there is one. This plan follows that and becomes a decision of its own when it is approved.

## opencode, tried on 2026-12-30 (Linux, 1.19.6)

- `opencode mcp add nightdog -- <nightdog> mcp` asks nothing and writes `~/.config/opencode/opencode.jsonc`. It keeps comments and other settings, and adding again replaces the old entry.
- It starts the server in the folder where opencode itself was started, so one entry serves every project, as with Codex.
- `opencode mcp list` connected to the real Nightdog server from this repository.
- There is no `mcp get` or `mcp remove`. `opencode debug config` prints the settings as JSON in about a second and starts no server, so that gives *Connected* or not. `mcp list` starts every server and is not used.
- It calls itself `opencode`.
- Its docs describe a version 2 with another shape (`mcp.servers`), where `mcp add` writes to the project unless `--global` is given. That would put a path of this computer in Git. npm still gives 1.19.6. Until version 2 is tried, *Connect* refuses it and points to *Other AI tool*.

## Steps

1. `packages/protocol`: `McpClientId` gets `opencode`. `McpOverview.config` (one text) becomes `configs`: per tool an id, name, where it goes and the text. New: `others`, the names and last calls of tools without a card.
2. `packages/mcp/src/clients.ts`: opencode in `stateOf` and `connectClient`; one function that makes the block per tool; `others` from `readCalls()`.
3. `apps/desktop/sidecar/rpc.ts`: the check on known clients reads one shared list instead of its own copy.
4. `apps/desktop/src/Mcp.tsx`: the choice in the dialog, cards for `others`. `Onboarding.tsx`: opencode and the button, with the same dialog.
5. Tests: the shape per tool, no project folder where it does not belong, opencode with a fake CLI, `others`.
6. Docs: `docs/screens/mcp.md`, `onboarding.md`, `settings.md`, `docs/tasks.md`, `docs/install.md` (removing) and the README.

No new dependency. No change to what is stored.

## MCP

No new tool. The tools, profiles and slash commands stay the same; a tool that shows MCP prompts offers the slash commands by itself.

## Board

Koppelingen and Onboarding 3. The cards and the dialog keep their look; the choice in the dialog is new.

## Done when

- opencode connects with one click and shows *Connected* and *Last call*.
- The blocks for Zed and Freebuff are each tried once in the real tool, in two projects after each other. A tool that was not tried is called *not tested* in the docs.
- `pnpm guard`, typecheck and tests are green, and the docs are updated.

## What the maintainer does

Try Zed and Freebuff: paste the block, open two projects, and ask "which project is this in Nightdog?". Both need a window or a login, so they cannot be tried in the cloud.

## Out of scope

- A *Connect* button for Zed, Freebuff and VS Code. Worth it when people ask for it.
- An extension for Zed.
- Cloud versions of AI tools (Freebuff in the browser or on a phone): the server runs on your computer only (AGENTS.md, section 7).
- The panel in the chat for these tools; they get the text version.
