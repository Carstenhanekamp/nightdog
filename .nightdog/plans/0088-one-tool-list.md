---
status: approved
step: check
branch: claude/one-tool-list
---

# Plan 0088: One list of tools, no profiles

## Goal

An AI tool that is connected to Nightdog can use everything Nightdog knows, without the user choosing a profile first. *Design*, *Build* and *Ship* disappear. What stays is one list with a switch per tool.

## Why

The profiles (plan 0007, decision 0068) kept the list at 15 tools or fewer, because an agent chooses worse from a long list. In use they cost more than they give:

- The words do not say what they do. In the onboarding the user has to choose before they have seen a tool.
- The default, *Build*, leaves out hosting, domains, visitors, blog and content. A question about hosting then gets no answer from Nightdog, and five slash commands only say which tool to turn on.
- The difference is small. Measured on 2026-12-29, as the tool list an AI tool receives:

| List | Tools | Characters |
|---|---|---|
| Design | 13 | 13,957 |
| Build (default today) | 15 | 16,065 |
| Ship | 12 | 11,835 |
| **One list, as proposed** | 20 | 20,739 |

One list is 4,674 characters more than *Build*, roughly 1,200 tokens per session.

## What the user sees

- **Onboarding, step AI tools**: the *Profile* row goes. The line with the number of connected tools stays.
- **MCP and AI tools**: the *Tools* table without the profile switch, a switch per tool. The *Context budget* card goes: its maximum of 15 no longer holds.
- **Overview**: the MCP card says *20 of 22 tools on*, without a maximum and a profile. The ring fills to all tools and is never red.
- **Settings › AI tools**: *Default profile* goes.

## Which tools are on

Everything is on, except `nightdog_blog_draft` and `nightdog_content_draft`. Those two write drafts in the user's CMS and stay off until the user switches them on (decision 0025).

## Data

`.nightdog/config.json` keeps only the switches that differ from the default:

```json
{ "mcp": { "tools": { "nightdog_git": false } } }
```

- **A project that has a profile now**: the switches of its chosen profile are read as the new switches. A tool the user turned off stays off, and a draft tool they turned on stays on. Reading changes nothing in the file; the first click on a switch writes the new form and removes `profile` and `overrides`.
- Switches set in the two profiles that were not chosen are dropped.
- **Someone in the team still on 0.1.0** reads the new form as *Build* without switches: a tool that was turned off is on again for them until they update.
- `NIGHTDOG_PROFILE` no longer does anything. This goes in the release text.

## Steps

1. `packages/mcp/src/tools.ts`: `profiles` per tool becomes `off: true` on the two draft tools. `PROFILES`, `ADVISED_MAX` and `setDefaultProfile` go. `readMcpConfig` reads the old form too.
2. `packages/mcp/src/clients.ts`, `index.ts`, `commands.ts` and `packages/protocol`: `profile` and `advisedMax` go from the overview, `McpProfile` goes. A command whose tool is off says *off in this project*.
3. `apps/desktop/sidecar/rpc.ts`: `mcp.set` takes only `{ tool, on }`; `mcp.connect` no longer writes a profile.
4. `apps/desktop/src`: `Mcp.tsx`, `Onboarding.tsx`, `Overview.tsx`, `Settings.tsx`, `appSettings.ts`. A saved `profile` in the app settings is ignored.
5. Tests: `tools.test.ts`, `panel.test.ts`, `commands.test.ts` and `appSettings.test.ts` move to one list. New: the old form is read with its switches, and the first change writes the new form and leaves other keys in `config.json` alone.
6. Texts: `docs/screens/mcp.md`, `onboarding.md` and `settings.md`, `README.md`, and AGENTS.md: section 4 and section 7 (*10 to 15 broad tools* and *Tool profiles per workflow phase*).
7. Decision 0133, which replaces 0068.

## MCP tool

No new tool. The names and answers of the existing ones do not change.

## Boards

*Koppelingen* and *Onboarding 3* on the canvas still show the profile switch. This plan goes before them there.

## Done when

- [x] A new project gives an AI tool 20 tools; the two draft tools are off
- [x] A project with an old config keeps the tools the user turned off, and the file only changes on a click
- [x] `/mcp__nightdog__hosting`, `domains`, `visitors`, `blog` and `content` work without turning anything on
- [x] The word *profile* is gone from the four screens; the docs only name it to say what happened to it
- [ ] (four of five, see below) In a real Claude Code session, five questions (structure, an issue to fix, hosting, visitors, content) each go to the right tool. This is the risk of a longer list: when it chooses wrong, the descriptions are improved, the profiles do not come back
- [x] Guard, typecheck and tests pass

Tested on 2026-12-29 with Claude Code 2.1.355 (Sonnet) on a copy of `fixtures/example-shop`:

- Issues, hosting, visitors and content went to the right Nightdog tool. Before, the last three had no tool on *Build*.
- The question about pages was answered from the files, without a Nightdog tool. The same question three times with the 15 tools of *Build* and three times with all 20 gave that result every time, so the length of the list is not the cause. The example has only a few files; not tried on a large app.
- Claude Code first looked several tools up by name, so it does not read every description at the start. The 1,200 tokens are then an upper limit.

## Not in this plan

- Hiding tools that a project cannot use, such as content without a CMS. Worth a look when the test above shows wrong choices.
- Merging tools into fewer, broader ones.
