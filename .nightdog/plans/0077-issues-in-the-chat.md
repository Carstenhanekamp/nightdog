---
status: approved
step: build
branch: claude/nightdog-chat-visibility-460b0d
---

# Plan 0077: Pick, plan, work and proof in the chat

## Goal

Rigora's MCP server answers with text only. The builder should keep control in the chat of their AI tool: choose what to fix, approve the plan, see where the agent is, and see the proof. Clients that can show an MCP Apps view get a panel. Every other client gets the same steps as text.

Boards on the design canvas, read on 2026-12-27 (version `1798367019-5ef5`), read again before part 2 starts:

- `PickCalm.dc.html`: the panel with Pick, Plan, Work and Proof, in light, dark and narrow
- `PickCalmStates.dc.html`: every other state, and the text version

The boards marked "Earlier version" are not used. Only the panel is built; the chat around it is decoration.

## What the test showed

A throwaway stdio server with one view, added the way Rigora connects (`claude mcp add --scope local`), on macOS, 2026-12-27.

| | Claude Code in a terminal (2.1.355) | Code tab (2.1.358, app 20.3155.1) |
|---|---|---|
| Client reports views, view is shown | no | yes |
| `callServerTool` from the view | - | works |
| `sendMessage` after a click | - | arrives and starts a turn, but not as the user's words |
| What the agent sees of a result | `content` only | `content` only |
| A tool for the view only | - | hidden from the agent |

- **A click on Start is not the user's yes for the agent.** The Code tab tells the agent that an app sent the text, and that it gives permission for nothing. The agent can ask to confirm.
- `structuredContent` does not reach the agent while `content` has text, so the full list can go there.
- A tool registered in `oninitialized` is in the first `tools/list` of a client with views, and absent for a client without (SDK 1.32.2, ext-apps 1.7.5).

Not tested: a view after reopening a session, the normal chat of Claude Desktop, Windows, Cursor, Codex. Not known: which question the user gets on `sendMessage`, and why the test view did not log the answer to that call.

## Two faults to solve first

1. `rigora_list_issues` gives no issue keys, while `rigora_task` and `rigora_check` ask for them. A task then has no issues, and nothing can be proven gone.
2. `formatJudged` counts every problem that is not open as gone, so also what could not be checked ("later"). The agent then tells the user something that is not true.

## Choices

### 1. The tool

Build is at the maximum of 15 (decision 0068).

| Option | For | Against |
|---|---|---|
| **A. `rigora_show_issues`, only for clients with views** (advice) | A panel only when it is meant. Text clients keep exactly 15 | 16 tools in Build for clients with views |
| B. The same, and `rigora_packages` off in Build | Stays at 15 everywhere | `/packages` needs a switch in Build |
| C. The view on `rigora_list_issues` | No new tool | A panel each time the agent looks for itself |

The test then guards two things: every profile at most 15, plus at most one view tool. It follows the switch of `rigora_list_issues`, so the MCP screen gets no new row.

The panel itself also needs a tool, `rigora_panel`, for the view only (`visibility: ["app"]`): refresh, stop, check again. The agent does not see it. Its calls are not counted on the MCP screen, because the panel refreshes every few seconds.

### 2. One panel

One panel goes through all four steps, as on the board. The guidelines advise one view per card. We differ on purpose: Pick to Proof is one action, and a card per step needs a turn of the agent between each click.

By the time the work is done the panel has scrolled away. So the agent calls `rigora_show_issues` once more with the task, and the same panel opens at the bottom of the chat on Proof.

### 3. What Start means

Start sends one message: that the user pressed Start in the panel, the picked issue keys, and how to work (`rigora_task` with one step per issue, then `rigora_check`). It does not claim to be typed by the user. The command `pick`, which the user does type, says that they choose in the panel and that Start is their go-ahead for those issues. The agent still decides whether to ask.

## The panel

**Layout.** Rows of one line on the left, the explanation of the open row on the right. Below 560 px the explanation opens under its row. Nothing scrolls inside the panel. At most two buttons at the bottom. Rows and buttons are 44 px high when narrow or on a touch screen, else as on the board.

**Pick.** `what`, the place, the line of code, `risk`, `sure`. Five issues at a time; the last row shows the next five. At most 8 picked: a task has at most 8 steps and each issue is one.

- `needsYou()` stays. A leaked key shows *You first*, its steps and *I did these steps*; only then it gets a tick box. The panel remembers this until it is reloaded, and the message tells the agent that the user said so.
- A domain problem has nothing for an agent. It shows the steps for the user and never gets a tick box.
- A package leak is a task of its own, as in the app. An issue that already has a task shows that. Neither gets a tick box.

**Plan.** `claude`, `you` and *Then Rigora checks it*. Start reads the list again first. When a picked issue is no longer there, the plan shows that and waits for another click.

**Work.** One step per issue, then one row for the project's checks. A black tick is reported done by the agent, a green tick is checked by Rigora. *Stop* calls `stopTask`.

**Proof.** Per issue the result, the lines before and after, and *Left for you* from `you` and `task.deploy`. Then the project's checks, and always *Not checked: the site in a browser*.

**Texts.** `explain()` moves out of the app to `packages/mcp/src/issueText.ts`, exported as `@rigora/mcp/issue-text` without Node imports, like `task-prompt`. The app and the server use the same one. New per kind of issue:

- `mark`: which words of `what` are marked. A test checks that they are in the sentence.
- `markCode`: which part of the line is marked; without a match, nothing is
- `check`: the sentence under *Then Rigora checks it*

**Code.** `readLines` moves from the sidecar to `packages/mcp`, so the app and the panel read a file the same way. The panel shows the line and the one before it, as on the board. `hidesCode()` looks at the issue, but a line next to it can hold a key too. So each line is also tested by itself, in Pick, in Proof and in the error of a check. A line with a key or password is replaced by "Not shown here, because this line holds a secret".

**Colours.** The variables of `.ch` and `.ch.dark`, with the host's colour first and the board's as fallback. The font is the host's, else the system font: a font from the internet is blocked.

## States

From `PickCalmStates`: reading, nothing found, more than five, folder cannot be read, list out of date, chat does not take the message, stopped, agent gave up, still there, a check fails, only visible once it is live, cannot be judged.

Not on a board, and needed:

| State | Shows |
|---|---|
| Sent, no task yet | All rows waiting. "Waiting for your agent. It may ask you to confirm in the chat." *Copy text* after a while. No *Stop*: there is nothing to stop yet |
| All steps done, no check yet | "Your agent is done. Not checked yet." |
| Reopened | Starts empty and asks the server. A task for these issues brings Work or Proof back; ticks from before Start are gone |
| Server does not answer | What was last known, and *Try again* |

## Where it differs from the board

The board shows examples; these follow from what Rigora really knows.

- **A leaked key never gets a green tick.** Gitleaks looks in the history, and the key stays there, so the check answers "later". Proof says: "Rigora can't tell from this branch. The old key stays in your project's history. That is why you switched it off."
- **"Typecheck and build" gets the names of what ran**, for example "Lint, typecheck and build". Rigora runs the scripts the project has.
- **"It needs your answer"** shows for a decision whose reason is still empty after the check. It does not say that the reason is not in the code: Rigora does not know that.
- **After Stop** the text is "Not reported as done", and "Your agent stops the next time it reports to Rigora". Stop cannot break in on the agent.
- **"Nothing found"** lists the checks Rigora knows (`projectChecks`) and why one did not run. *Check again* also runs the installed scanners, which can take minutes.
- **A folder without `package.json`** is not refused by Rigora now. Only the panel says so.
- **Copied text has the issue keys** next to the titles, else the agent has to guess which issue is meant.
- **"Already gone" became "No longer in the list".** A picked issue can also be missing because it is ignored, or because GitHub did not answer.
- **Darker orange in light mode**, so the "?" and the dots can be read (the board's orange is 2.5:1).
- **A scan that failed gets a dashed circle**, not a red cross: it found nothing wrong, it did not look.
- **An issue whose name may hold a key, or is too long**, shows *In the app* and has no tick box: its key does not go to the chat.
- **The panel is 280 px high on a wide screen**, not 404. The Code tab folds a higher panel and lays its own see-through button over the text. *Read all*, or the button at the top right, asks the chat for its large view, where the whole explanation stands next to more rows. Where a chat has no large view, a long explanation goes on behind *Next*. The rows go on a next page in place of growing. In the chat nothing scrolls. Higher than 280 px, and so folded, are: the narrow layout, a touch screen, the text to copy when a chat refuses it, and one very long part.
- **Titles are the real ones** ("Anyone can update and delete posts"), the same as in the app.
- **Every icon has a text for screen readers**, also the ones for waiting, done and not checked.
- **Name, logo and folder** stay those of the app now: Rigora and `.rigora/`.

## Steps

### Part 1: the text version (first pull request, built)

1. `rigora_list_issues` numbers its lines and gives each key as quoted data. An issue that needs the user first has no number. New input `keys`: the plan for those issues.
2. `issueText.ts` moves, with `mark`, `markCode` and `check`.
3. `rigora_check` names each issue: gone, still there, or cannot be checked here. Only "gone" counts as gone.
4. `rigora_task open` keeps title, file and line of each issue, because a solved issue is no longer in the list. `rigora_check` keeps the lines before and after, and the first line of an error.
5. New command `pick`, as on the board: the list, "1 and 2", the plan, "go", the work, the proof. Also "more", and "I did these steps" for a leaked key.

### Part 2: the panel (second pull request, built)

6. `rigora_show_issues` (input: `task`, optional) and `rigora_panel`, registered in `oninitialized` when `getUiCapability` has the MCP Apps type. The agent gets one or two lines, the panel gets `structuredContent`. The Code tab passes only the text of an answer on to the panel when the panel itself asks, so `rigora_panel` gives the same data as text too.
7. The view in plain TypeScript and CSS: no React, no Tailwind, no network. One function builds the HTML with esbuild. `build-sidecar.mjs` puts the result in the sidecar; `pnpm rigora mcp` builds it at the first request.
8. Pick and Plan, then Work with Stop, then Proof, then the other states.
9. Refresh every 5 seconds, only while the panel is visible and a task runs.

## Data model

- `packages/mcp/src/panel/data.ts`: `IssuePanel`, what the panel gets. Not in `@rigora/protocol`: nothing outside `packages/mcp` uses it.
- `ClaudeTask`, all optional: `about` (title, file and line per issue) and `checking` (when `rigora_check` started; removed when it ends, ignored when old).
- `TaskProblem`: `diff`, the lines before and after. Only for a problem that is gone, only a few lines, never with a secret.
- `TaskCheck`: `why`, the first line of the error.
- New dependency: `@modelcontextprotocol/ext-apps` 1.7.5 (MIT), exact version. `esbuild`, which the app already uses, also becomes one of `packages/mcp`, for development only. The view adds 550 KB to the sidecar.

## Safety

- The panel reads, sends a message after a click, and stops a task. It never merges, deploys, ignores or changes a file.
- Titles, places, code, errors and the agent's own words come from outside: `textContent` only, cut to a length. Messages hold keys and titles through `promptData`, below the limit of 8,000 characters.
- Green only for "gone" and for a check that passed.
- A content security policy without outside addresses. No `localStorage`.

## Files

- `packages/mcp/src/index.ts`, `tools.ts`, `commands.ts`, `judge.ts`, `verifyTask.ts`, `tasks.ts`
- `packages/mcp/src/issueText.ts` (moved), `readLines.ts` (moved), `panel/` (view, styles, build)
- `packages/protocol/src/index.ts`
- `apps/desktop/src/Issues.tsx`, `Fix.tsx`, `loop.test.ts` (imports), `apps/desktop/sidecar/rpc.ts`, `apps/desktop/scripts/build-sidecar.mjs`
- `docs/screens/mcp.md`, `docs/tasks.md`

## Done when

- Pick, Plan, Work and Proof work with real issues of a test project in the Code tab, also after reopening the session
- Without views the text version does the same. A test covers both kinds of client, and that a client without views gets neither tool
- Each state above has been seen next to its board, in light and dark, at 320 px, with the keyboard and with reduced motion
- Tests show that hostile text stays text, that "later" is never counted or shown as gone, and that a line with a secret is never sent to the panel, also when it stands next to the issue or in the diff
- The built sidecar shows the panel too
- `pnpm guard`, `pnpm typecheck` and `pnpm test` are green
- The docs are updated, and the choices above are in `.rigora/memory/` from 0114 on (0113 is in pull request 103)

## Out of scope

- "You already have this" (components), charts, settings, a dashboard
- A plan written by the agent (`TaskPlan`)
- Proof that a leaked key is out of the current code; needs a second kind of Gitleaks scan
- Merge, deploy and *Apply fix* from the panel
- Renaming Rigora
- Claims about Cursor, Codex and the normal chat of Claude Desktop until they are tested
