---
status: approved
step: test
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

1. **opencode and Freebuff get their own card** with *Connect*, next to Claude Code, Codex and Cursor. Also in the onboarding.
2. **One list instead of cards** (asked for by the maintainer, who could not find *Other AI tool* in the top bar), with *Another AI tool* and *Set up* as its last row. It starts with a choice: Zed, VS Code, Claude Desktop, Other, and opencode and Freebuff for when they are not found. Each shows where to put it and the block in that tool's shape, with *Copy*.
3. **A tool that called Nightdog shows up by itself**: a card with the name it gives and *Last call 2 min ago*. No list of names to maintain.
4. **The onboarding** shows the same list.

## Per tool

| Tool | How | Shape | Folder in the block | Known from |
|---|---|---|---|---|
| opencode | *Connect*, its own CLI | `mcp.nightdog = { type: "local", command: [...] }` | no | tried, 1.19.6 |
| Zed | copy, *Settings › AI › MCP Servers* or `settings.json` | `context_servers.nightdog = { command, args }` | no, starts in the project | shape: Zed's docs; folder: issues in Zed's repository |
| Freebuff | *Connect*, one entry in `~/.agents/mcp.json` | `mcpServers.nightdog = { command, args }` | no | its source code, and tried with that code |
| VS Code | copy, *MCP: Open User Configuration* | `servers.nightdog = { type: "stdio", command, args }` | `${workspaceFolder}` | VS Code's docs, through a search |
| Claude Desktop | copy, as today | `mcpServers.nightdog = { command, args }` | yes, it has no project of its own | as today |
| Other | copy | `mcpServers.nightdog = { command, args }` | yes, with a line that says so | - |

Why Zed has no *Connect*: it has no command for it that we know of, so Nightdog would have to change its settings file itself, and that file can hold comments, which our JSON writer would throw away. Freebuff has no command either, but its file is plain JSON with nothing else in it (Freebuff reads it with `JSON.parse`), so Nightdog adds one entry, the same as for Cursor (decision 0012). This becomes a decision of its own when the plan is approved.

## opencode, tried on 2026-12-30 (Linux, 1.19.6)

- `opencode mcp add nightdog -- <nightdog> mcp` asks nothing and writes `~/.config/opencode/opencode.jsonc`. It keeps comments and other settings, and adding again replaces the old entry.
- It starts the server in the folder where opencode itself was started, so one entry serves every project, as with Codex.
- `opencode mcp list` connected to the real Nightdog server from this repository.
- There is no `mcp get` or `mcp remove`. `opencode debug config` prints the settings as JSON in about a second and starts no server, so that gives *Connected* or not. `mcp list` starts every server and is not used.
- It calls itself `opencode`.
- Its docs describe a version 2 with another shape (`mcp.servers`), where `mcp add` writes to the project unless `--global` is given. That would put a path of this computer in Git. npm still gives 1.19.6. Until version 2 is tried, *Connect* refuses it and points to *Other AI tool*.

## Freebuff, looked up on 2026-12-30

From the public source (`CodebuffAI/freebuff`, 557551e). The desktop app itself is not in there, so what is known about it comes from the parts it shares with the CLI and the cloud, and from guides by others.

| Where | Nightdog's server | Why |
|---|---|---|
| CLI in the terminal | works | reads `~/.agents/mcp.json` and starts the server on this computer |
| Desktop app (macOS, Windows, Linux) | should work, not tried | owns the same file; the user switches a new server on once under *Integrations* |
| Cloud or phone, with Desktop open on the computer | should work, not tried | the cloud sends the call to Desktop, which runs it on this computer |
| Cloud or phone alone | does not work | it takes public HTTPS addresses only; ours is stdio or localhost (AGENTS.md, section 7) |

- **Tried with Freebuff's own code** for reading `mcp.json` and starting servers, against the server in this repository: connected in 0.7 seconds, 15 tools, right answers. Not tried: the finished CLI and Desktop, which need a download and a login.
- **An entry holds only `command`, `args`, `env` and `type`.** One other key, such as `cwd`, makes Freebuff skip the whole file, with the user's other servers.
- **The file in the home folder wins** from the one in a project, and needs no question about trust. So one entry there is enough, and nothing goes in the project.
- **It calls itself `codebuff`**, its old name, at least in the CLI. The card must know that name.
- **Installed?** The `freebuff` command is on the PATH, or the desktop app left the folder `~/.freebuff` (known from guides by others, to be checked). `~/.agents` alone says nothing: other tools use it too.
- **Importing from Cursor** in Freebuff would take over our `${workspaceFolder}`, which only Cursor fills in. Then `nightdog mcp` stops with *folder not found*. So *Connect* is the way, not the import.

### The desktop app does not say which project is open

The CLI starts the server in the project. Desktop has one server for all projects, and a guide by others says it starts in the home folder. Tried that way, two things happen:

1. A tool called without `path` **reads the whole home folder** as if it is a project. That is wrong, slow and none of Nightdog's business.
2. With the full path of the project in `path`, `nightdog_project_info` gives the right answer. The other project tools take the same `path`; that is checked while building.

So the server gets a rule: started in the home folder or the root of a disk, it reads nothing without `path`. The tool then answers *Which project? Give path, the full path of the project folder*, and the server's instructions say so at the start. This helps every tool that starts servers outside the project, Claude Desktop too. The profile is then the default, *Build*, and the slash commands ask for the project the same way.

## Steps

1. `packages/mcp/src/index.ts`: the rule above, first and with a test, because it also protects people who connect by hand today.
2. `packages/protocol`: `McpClientId` gets `opencode` and `freebuff`. `McpOverview.config` (one text) becomes `configs`: per tool an id, name, where it goes and the text. New: `others`, the names and last calls of tools without a card.
3. `packages/mcp/src/clients.ts`: opencode and Freebuff in `stateOf` and `connectClient`, with the writer that Cursor uses now; one function that makes the block per tool; `others` from `readCalls()`.
4. `apps/desktop/sidecar/rpc.ts`: the check on known clients reads one shared list instead of its own copy.
5. `apps/desktop/src/Mcp.tsx`: the choice in the dialog, cards for `others`. `Onboarding.tsx`: opencode, Freebuff and the button, with the same dialog.
6. Tests: the shape per tool, no project folder where it does not belong, opencode with a fake CLI, Freebuff's file with other servers in it and a broken one, `others`.
7. Docs: `docs/screens/mcp.md`, `onboarding.md`, `settings.md`, `docs/tasks.md`, `docs/install.md` (removing) and the README.

No new dependency. No change to what is stored.

## MCP

No new tool. The tools, profiles and slash commands stay the same; a tool that shows MCP prompts offers the slash commands by itself.

## Board

Koppelingen and Onboarding 3. The cards and the dialog keep their look; the choice in the dialog is new.

## Done when

- opencode and Freebuff connect with one click and show *Connected* and *Last call*.
- Zed, the Freebuff CLI and Freebuff Desktop are each tried once for real, in two projects after each other.
- Started in the home folder, no tool reads anything without `path`. A tool that was not tried is called *not tested* in the docs.
- `pnpm guard`, typecheck and tests are green, and the docs are updated.

## What the maintainer does

Try Zed, the Freebuff CLI and Freebuff Desktop: connect, open two projects, and ask "which project is this in Nightdog?". In Freebuff Desktop, switch Nightdog on first under *Integrations*. They need a window or a login, so they cannot be tried in the cloud.

## Out of scope

- A *Connect* button for Zed and VS Code. Worth it when people ask for it.
- An extension for Zed.
- AI tools that run in the cloud alone, such as Freebuff in the browser without its desktop app: the server runs on your computer only (AGENTS.md, section 7).
- The panel in the chat for these tools; they get the text version.
