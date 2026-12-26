---
status: draft
step: design
branch: claude/funny-carson-5efsuq
---

# Plan 0074: Documentation that no longer matches the code

## Goal

Rigora says when the documentation of a project names something that is not there. Agents read AGENTS.md, the README and `docs/` as the truth, so a wrong line there leads to more wrong work. The check is fixed code: no AI, no network, no change to the user's files.

Source: on 2026-12-26 this repo needed corrections in 15 documentation files and a decision (pull request 120, merged). AGENTS.md named `apps/server` and `skills/`, which do not exist.

## What we measured first

A throwaway prototype (not in this repo) ran over real versions of this repo and over 54 public packages from PyPI and npm.

| Measured on | Result |
|---|---|
| This repo before the corrections (`3ea274b`) | 2 findings: `apps/server` and `skills/` in AGENTS.md |
| This repo after them (`main`) | **0 findings, so 0 false ones** |
| The same version, when every path or command that does not exist counts | 129 findings, none of them an error (read one by one) |
| All 116 states of `main` so far | 4 different findings, all true at that moment |
| Taking away one thing the docs name, on purpose | 33 of 35 files and folders found; the misses are `.gitignore` and `.gitattributes`. All 3 headings with a link to them found. 3 of 5 scripts found; the other two also exist in another `package.json`, so the check stays quiet |
| Part 2 on those 116 merges | it would never have spoken |
| 54 public packages, first version of the rules | 184 findings in 6 projects whose docs folder is the source of a docs site, nearly all false; 0 there with the rules below |
| All 54 packages, with the rules below | 32 findings, all in the other packages: 6 look right, 26 name files the published package probably leaves out, so they cannot be judged |

What this changed in the proposal:

1. **"It does not exist" is not enough.** This repo's docs name `vercel.json`, `src/app` and `pnpm dev` all the time: they are about the *user's* project. A path is only reported with evidence that it should be here (decision 0112).
2. **Part 2 is cheap insurance, not the largest win.** It works when something named goes away, but in this repo that never reached `main`. It is worth building because it reuses part 1.
3. **Neither part finds the largest group**, texts about behaviour. `rigora_security_report` is not found either: that name was never in the code, only in the docs. Both need part 3.
4. The rules were adjusted on the same packages they were measured on, so another project can still show a new kind of false finding. *Ignore* covers that until the rule is fixed.

## Part 1: the check

Reads `README.md`, `AGENTS.md` and `CLAUDE.md` in the project folder and `docs/**/*.md` (and `.mdx`). Not `.rigora/`, not changelogs. A decision or plan describes a moment, so it is never checked as documentation.

| Rule | Reported when | Where |
|---|---|---|
| `link` | A relative link or image leads to no file or folder | all files; in the folder of a docs site only when the target was deleted |
| `anchor` | The file is there, the heading is not | all files; not in the folder of a docs site |
| `layout` | A folder list in a code block names a path that is not there, while at least two thirds of that list is | README, AGENTS.md, CLAUDE.md |
| `removed` | A path in backticks or a code block is not there, and Git knows it was deleted | all files |
| `command` | `pnpm x`, `npm run x`, `yarn x` or `bun run x` is in no `package.json` of the repository, is no command of the package manager and no installed tool | README, AGENTS.md, CLAUDE.md |

Never reported:

- A path that never existed, outside a folder list: `apps/web` in `docs/screens/onboarding.md`.
- Placeholders (`<name>`, `NNNN`, `[slug]` as an example), globs, web addresses, routes (`/api/orders`), package names, and what `.gitignore` covers (`.env.local`, `dist/`).
- A line that says so itself: *planned*, *not built yet*, *later*, *removed*, *no longer*, in English or Dutch. This does not count for links.
- Footnotes (`[^1]:`) and links inside code.

How it decides:

- **What exists** comes from `git ls-files` (with new files, without deleted ones), not from the disk. macOS and Windows ignore capitals and Linux does not; this gives one answer on all three.
- **What was deleted** comes from one `git log --diff-filter=D`, kept per commit in Rigora's cache folder and stopped after 10 seconds.
- **A shallow clone, or a log that was stopped**: `removed` knows less. The other rules work as always, and *Checks* says *Partly checked: older deleted files are not known*.
- **No Git**: the folder is walked, without `removed`.
- **A docs site** is recognised by its config file (MkDocs, Sphinx, MyST, Docusaurus, Mintlify, VitePress, Starlight and the like). Such a tool makes its own pages and headings.

## Part 2: in `rigora_check`

`rigora_check` runs the same check on the agent's commit and on the commit the branch started from. What is only in the first is new on this branch: the branch removed or renamed something the docs still name, or it wrote a wrong line itself. What the branch deleted comes from the comparison, so a shallow clone does not matter here.

The answer gets one extra part, and *ready* stays *ready*:

```
Rigora checked feature/x at 1a2b3c4, compared with main: ready.
- typecheck passes
- Documentation (a warning): "AGENTS.md:37" names "apps/server", which this branch removed
Correct the documentation in this pull request.
```

It runs before the install, so it costs little: well under a second in this repo. At most 5 lines, then a count. The task page shows nothing extra: when the agent leaves it, part 1 lists it on Issues after the merge.

## Part 3: later, in its own plan

Rigora points at documentation that may be out of date because the code it names changed since, and the user's own agent judges it. Rigora starts no AI (decision 0108). This is where the largest group of errors is. It first needs a measurement like the one above: which signal would have pointed at the pages that were corrected, without pointing at every page.

## Data model

- `Issue.source` gets `docs`; `CheckId` gets `docs`, with the label *Documentation*. *Checks* then has nine rows.
- `IssueArea` stays as it is. The area is `memory`: that screen already shows AGENTS.md, and there is no new screen.
- Always severity `warning`.
- Key: `docs:<rule>:<file>:<target>`, without the line number, so an ignore survives an edit higher up. The same target twice in one file is one issue, at its first line.
- Title: `AGENTS.md names apps/server, which does not exist`. `fix` is fixed text per rule, with nothing from the document in it.

## Is it solved?

- **On Issues**: the file watcher already sees a change in any file and Issues is built again, so a solved finding leaves by itself.
- **In `rigora_check` and after the merge**: `look()` in `detect.ts` gets `docs` as a source and `isIssueKey` knows the key. Without this Rigora would say *checked after the merge* for ever.

## Safety

Text from a document is outside text (decision 0066). A title goes through `promptData` in the copied line, as now, and so does every documentation line in the answer of `rigora_check`. A link that leaves the repository is not followed. Nothing is written in the user's project except an ignore, on a click.

## MCP

No new tool. `rigora_list_issues` lists the findings and names the check when it did not run in full; `rigora_check` gives the warning. Both descriptions get a few words.

## Board

None. The rows use the existing Issues and Checks screens, with *Copy for your agent* and *Ignore* as they are. No new loading, empty or error state.

## Steps

Two pull requests.

1. **Part 1.**
   - `packages/checks/src/docs.ts`: the rules, as one function without file access: files, a way to read one, and what was deleted go in; issues come out.
   - `packages/mcp/src/docs.ts`: collects those three from Git or the folder.
   - `buildIssues` takes the issues, as it does for Payload. Callers: `rpc.ts`, `index.ts` and `detect.ts`.
   - `taskPrompt.ts` (`isIssueKey`, `checkOf`, `CHECK_LABEL`), `detect.ts`, `projectChecks.ts`, `Checks.tsx` (*Check again*), `issueText.ts`.
   - Fixture, tests and docs.
2. **Part 2.** `judge.ts` (`Judged` gets `docs`, `formatJudged` shows it), tests and `docs/tasks.md`.

No new dependency.

## Tests

- `fixtures/docs-check/`: a small project with one of each rule, and next to it everything that must stay silent (an example path, a placeholder, a glob, `.env.local`, *planned*, a footnote, a route).
- The rules on that fixture; the deleted files in a temporary Git repository, as `loop.test.ts` does.
- The folder list of AGENTS.md from before the corrections gives exactly `apps/server` and `skills`.
- This repo's own docs give no finding. When that test fails, the docs need the fix.
- A docs site, a shallow clone, a folder without Git, CRLF, and a file name that differs only in capitals.
- `detectProblems`: *gone* after the fix, *open* without it.
- `judge`: a branch that deletes a named file stays *ready* and gets the warning; a finding that was already on the base is not repeated.

## Documentation

`docs/screens/issues.md` (the rules, the source, nine checks), `docs/screens/overview.md` (nine checks), `docs/screens/mcp.md`, `docs/tasks.md`, `fixtures/README.md`.

## Done when

- On `3ea274b` the check finds `apps/server` and `skills/` in AGENTS.md, and on `main` it finds nothing.
- A corrected line leaves Issues by itself, and `rigora_check` says the problem is gone.
- A branch that deletes a file the docs name gets the warning from `rigora_check` and still says *ready*.
- `pnpm guard`, `pnpm typecheck` and `pnpm test` are green, on Windows and Linux too, and the pages above match.

## Out of scope

- Button texts: about 50 reports for 9 real ones.
- Names of functions and tools in the docs that left the code. Measured on 272 commits: no useful finding.
- Links to other websites: that needs the network.
- `CONTRIBUTING.md`, the README of a package, and docs outside the project folder.
- Old decisions and plans.
- Rigora correcting documentation itself.

## Questions for the maintainer

1. **Part 1 and 2 together, or part 1 first?** Advice: approve both now, as two pull requests, part 1 first. Part 2 is small once part 1 is there.
2. **Does a documentation error hold a task back?** Advice: no, only a warning, as you prefer. One exception follows from how tasks work: a task that was opened *for* a documentation issue is not ready while that issue is still found, as for every other issue.
