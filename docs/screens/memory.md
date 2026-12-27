# Memory

The project's memory: the rules every AI session reads, the decisions made and why, the documentation, and the plans. Everything is Markdown in your repo, so the whole team and every AI tool share it.

## Memory

- **Always loaded**: `AGENTS.md`, with the budget: the size of everything every AI session loads (AGENTS.md and the items set to *Always*). Keep it under 8 KB; Codex cuts AGENTS.md off at 32 KiB.
- **Decisions**: one file per decision in `.nightdog/memory`, like an ADR. *Always* or *On request* per decision (`load: always` in its frontmatter). A decision that still has `[TO FILL IN]` in it (or the older `[NOG INVULLEN]`) gets *reason missing*, and is listed on Issues and Overview as *Decision without a reason*.
- **Inbox**: what Claude Code remembers about this project on this computer only (its auto memory). *Add to AGENTS.md* adds the note under `## Notes` in AGENTS.md, so the team has it, and opens AGENTS.md; *Ignore* hides it here.

## Documentation

`README.md`, `CLAUDE.md` and every `.md` and `.mdx` in `docs/`, by folder: the files Nightdog checks too (see [Issues](issues.md#documentation)). `AGENTS.md` is under *Memory*. They do not count for the budget. *Open in Memory* on a documentation issue opens the file here, side by side, with the line selected; after a save that solves it the issue leaves.

What `.gitignore` covers and changelogs are not in the list. Making, renaming or deleting a page you do in your editor.

## Plans

Plans in `.nightdog/plans`, *In progress* and *Finished* (`status: done`). A plan shows its step (Design, Build, Check, Test, Ship from `step:`), its branch, and the pull request and CI of that branch.

## New

*New* asks for *Decision* or *Plan* and a title, and writes the next numbered file (decision 0051):

- a decision in `.nightdog/memory/NNNN-<title>.md` with the date, `## Choice` and `## Options`, both `[TO FILL IN]`;
- a plan in `.nightdog/plans/NNNN-<title>.md` with `status: draft` and `step: design`, and `## Goal`, `## Steps` and `## Done when` to fill in.

The file opens in *Edit*. Like a save, it is not committed.

## Reading and editing

*Read*, *Side by side* or *Edit*. *Save* (or ⌘S) writes the file and shows *Saved · commit on <branch>*: the plan's branch, else the branch you are on. Nightdog does not commit it, so the change shows on Git and environments like any other (decision 0013).

*Read* shows tables, lists, code and links. A link to a page in the list opens it here and a web address opens in your browser; other links are plain text. Images show their description, and HTML is left out. A file with Windows line endings keeps them. A file that is not UTF-8 cannot be opened here, because a save would damage it; open it in your editor.

When a file you are editing is deleted or renamed outside Nightdog, your text stays, under *No longer there*: *Copy your text* or *Discard*. In a narrow window *Side by side* shows only the text to edit.

## For AI tools

- `nightdog_read_memory`: one line per item with its id; with an id, that item's Markdown. Not the documentation: an agent reads that in its own folder.
- `nightdog_log_decision`: records a new numbered decision in `.nightdog/memory`.
- `nightdog_list_issues` lists the decisions without a reason too.
- The items set to *Always* are sent along when a client starts the MCP server.
