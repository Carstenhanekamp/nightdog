---
status: approved
step: test
branch: claude/nightdog-dev-mcp
---

# Plan 0089: The development version connects by its own name

## Goal

Someone who works on Nightdog tests the MCP server of their branch without losing the connection of the installed app.

## How

- `pnpm tauri dev` builds the sidecar with `--dev`. That puts the path of node and of `sidecar/main.ts` in it; any other build has an empty value there. Nothing to set, and no variable on a user's computer changes it.
- With that value the name is `nightdog-dev` and the command is node with the source. *Connect*, the state on the card and *Other AI tool* all use it. Without it everything stays as it was.

Not chosen: `import.meta.env.DEV` in the screen. Then every call about a connection has to pass it on, and the sidecar would still not know where its source is.

## Files

`packages/mcp/src/clients.ts`, `apps/desktop/scripts/build-sidecar.mjs`, `apps/desktop/package.json`, `docs/screens/mcp.md`. No new tool, data or screen.

## Done when

- [x] A test connects both versions side by side, and each only sees and replaces its own entry
- [x] A build with `--dev` and one without were made and asked for their entry
- [x] Docs, guard, typecheck and tests

## Out of scope

Turning the other connection off: that is a choice in the AI tool.
