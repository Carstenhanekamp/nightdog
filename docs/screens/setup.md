# Setup

What a project sets once: the instructions for your agent, the CI file, and common parts such as a sitemap. What your agent is working on now is on [Overview](overview.md), under Tasks. Nightdog does not ask for features: you start those in your agent (decision 0119).

## Agent instructions

- **Skills**: the skills in `.claude/skills/`, in step order, which Claude Code loads. A skill that is turned off shows *Off*.
- **Set up steps**: shows when the project has none of the five steps yet; other skills do not count as steps. It opens the editor, where *Add the default steps* puts them before the skills that are already there.
- **AGENTS.md**: Codex and other tools read the same steps from a block in `AGENTS.md` between `<!-- nightdog:workflow:start -->` and `<!-- nightdog:workflow:end -->`. *Update* writes that block from the skills; the rest of the file stays as it is. Nightdog does not commit it.

## CI file

GitHub runs the same checks on every pull request and every push to the default branch through `.github/workflows/nightdog.yml` (plan 0047). *Create* (or *Update* when the file differs) shows the exact file and its path; **Save** writes it, and nothing else, without a commit. The file holds one job on `ubuntu-latest`: checkout, Node (from `.nvmrc`, else `engines.node` in `package.json` when it is a plain version range, else 22), the install of the project's package manager with a frozen lockfile (`pnpm install --frozen-lockfile`, `npm ci`, `yarn install --frozen-lockfile` or `--immutable`, `bun install --frozen-lockfile`; an npm project without `package-lock.json` gets `npm install`, which is not frozen), then one step per script check of the active Check and Test steps (`<pm> run <script>`). Only scripts that `package.json` has, with a plain name; `build` only when it is one of those checks. No secrets or env values, nothing that deploys or merges. Nightdog only overwrites a file whose first line is `# Made by Nightdog`; another `nightdog.yml` shows *Not from Nightdog* and stays as it is. A project in a subfolder of its repository (`site`) gets a file of its own in the top folder, the only place GitHub reads: `.github/workflows/nightdog-site.yml`. Its checks run in that subfolder (decision 0079). Without saved steps, or when Check and Test have no script from `package.json`, there is no file to make and the row says which of the two it is.

## Parts

One row per recipe: *Present*, with the package, file or route that showed it, or *Missing*. *View* shows the whole recipe.

- **Install** reads the project again and shows every change first, with the full text of new files. Nothing changes before *Install* in that window. Then it shows how each step went, with *Try again* for a tool step that failed.
- **Add custom recipe** writes a starter recipe in the project and opens it in your editor.
- **Custom recipes not loaded** lists a project recipe that Nightdog refuses, with the reason.

*Install* also shows on [Findability](findability.md) next to *No llms.txt* and *No sitemap.xml*. When the project already has the file, the window says where: the site gets it with the next deploy.

What a recipe can and cannot do, and how to write one: [Recipes](../recipes.md).

## Editing the steps

*Edit steps* (or *Set up steps*) on *Agent instructions* opens the editor (plan 0013). Steps are on the left: pick one, move it up or down, or add one. In the middle you edit the selected step:

- **Name** and **When**: the title of the skill and its `description`, which tells Claude Code when to load it.
- **Active**: a step that is off keeps its folder, gets `disable-model-invocation: true` so Claude Code no longer loads it by itself (you can still start it with `/<name>`), and is left out of `AGENTS.md`.
- **What Claude does**: the rules for the agent, as a numbered list.
- **Checks**: the project's own scripts (with its package manager), Semgrep, Gitleaks, OSV-Scanner, Claude `/security-review` and review by you.
- **When a check fails**: repair it and run the checks again (at most 1 to 3 times), block, or warn. This rule is written in the skill itself, so the AI follows it without Nightdog.
- **Needs approval**: the agent waits for you before the next step.

The right side shows the `SKILL.md` that comes out. Text in a skill that the editor does not know (other sections or frontmatter keys) is kept. A skill whose text is more than a title and a numbered list (paragraphs, sub-bullets, code) keeps that text as it is; its rules are then not shown as separate lines.

**Save** writes the changed `SKILL.md` files, the order (`workflow.order` in `.nightdog/config.json`) and the block in `AGENTS.md`. It does not commit: the files show up as changes on Git and go in with your next commit, through a branch and a pull request. If a skill changed outside the app since you opened it, saving refuses and asks you to reload. Unsaved changes stay when you switch pages; **Revert** throws them away.

A project without skills starts with *Start with the default workflow*: the five steps Design, Build, Check, Test and Ship, with the project's own scripts as checks, from the template that fits the project.

### Template

Under the steps, **Template** picks the checks per kind of project (plan 0045). A template only uses scripts that the project's `package.json` has:

| Template | Checks |
|---|---|
| Next.js + Payload | `generate:types` and typecheck in Build; typecheck, lint and `build` in Check (then a failing check warns: a build often fails on a missing env variable, and the agent must not change code for that); `test` and `e2e` in Test |
| Frontend only | the same without `generate:types` |
| API service | typecheck and lint in Check, `test` in Test; no `build`, no e2e |

The scans in Check and *Review by you* in Ship are in every template. The default comes from the project index: Payload gives Next.js + Payload, Next.js without Payload gives Frontend only, anything else API service.

A template only changes the checks of the five known steps (Design to Ship, or design to ship); names, rules, *When*, *Active*, the fail rule, approval and other steps stay. Only a step that gets `build` also gets *Warn* and the rule about a missing env variable. A workflow without `build` still counts as its frontend template. It changes the editor, not the files: **Save** writes it, **Revert** undoes it. When your steps have their own checks (they match no template, shown as *Custom checks*), picking a template asks first.

## Not yet

- Env values or secrets in the CI file: a `build` that needs them fails there.
- Deleting a step: turn it off, or delete its folder by hand.
- *Outdated* for a part: a recipe has no version to compare with.

## MCP

- `nightdog_workflow` gives one line per running plan in `.nightdog/plans/`, after a summary that names the template the skills follow (or *none, own checks*) and whether the CI file is there and matches the checks (`ci: in sync`, `ci: missing`, `ci: differs`); with `feature` (branch, plan or part of the title) its steps and checklist.
- `nightdog_packages` lists the recipes; see [Recipes](../recipes.md#mcp).
