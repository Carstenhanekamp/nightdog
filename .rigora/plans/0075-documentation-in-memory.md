---
status: approved
step: build
branch: claude/funny-carson-5efsuq
---

# Plan 0075: Read and edit the documentation in Memory

## Goal

Memory shows AGENTS.md, decisions and plans, and lets you edit them. The README, CLAUDE.md and `docs/` are not there, although agents read those as the truth too. After this plan you read and correct them in the same place, and a documentation issue (plan 0074) opens the right file.

## Steps

1. **List.** Memory gets a third view next to *Memory* and *Plans*: *Documentation*, with `README.md`, `CLAUDE.md` and `docs/**/*.md` (and `.mdx`), grouped by folder. The same files as the check of plan 0074. AGENTS.md stays under *Always loaded*. A view of its own, because a long list of pages would push the inbox out of sight.
2. **Read and edit.** The existing *Read*, *Side by side*, *Edit*, *Save* and *Revert*. A save writes the file and does not commit (decision 0013), and refuses when the file changed in the meantime. A file with Windows line endings keeps them.
3. **Reader.** Documentation uses more Markdown than a decision: the reader gets tables, links, italics and hides HTML tags. A link to a page in the list opens it there; a web address opens in the browser.
4. **From an issue.** An opened documentation issue gets *Open in Memory*: the file, side by side, with the line selected.

## Files

- `packages/protocol/src/index.ts`: `MemoryKind` gets `doc`
- `packages/core/src/memory.ts`: `readDocs`, next to `readMemory`
- `apps/desktop/sidecar/rpc.ts`: `memory.*` knows the documentation too
- `apps/desktop/src/Memory.tsx`, `Issues.tsx`, `App.tsx`

## Safety

Only a file in the list can be read or written, so an id never reaches outside the project (as now). A symbolic link is not listed. HTML in a document is never put on the page.

## MCP

No change. `rigora_read_memory` keeps to AGENTS.md, decisions and plans: an agent reads documentation in its own folder.

## Board

Memory, as built. The third view uses the same list and document styles.

## Done when

- The README, CLAUDE.md and every page in `docs/` can be read, edited and saved in Memory.
- *Open in Memory* on a documentation issue opens that file at the line; after the save the issue leaves.
- Tables and links in this repo's own docs are readable.
- `pnpm guard`, `pnpm typecheck` and `pnpm test` are green, and `docs/screens/memory.md` matches.

## Out of scope

- Making, renaming or deleting a documentation file
- Showing images
- Rigora correcting documentation itself
