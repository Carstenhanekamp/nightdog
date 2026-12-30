# Issues

One place for everything in the project that needs attention. Other screens show no banners; they mark the spot, and the finding is listed here.

## The screen

- **Top bar**: the number of open errors and warnings, how many of the checks ran, a switch between *Open*, *Ignored*, *Merged* and *Checks*, *Update packages* and *Copy … errors for your agent* (*issues* when there are no errors). A button that is off says why when you point at it.
- **Errors** and **Warnings**: per issue its title, where it is (file or branch) and how long ago, when known, and the screen it belongs to. What is dangerous comes first: leaked keys and other security problems, then a site or build that is down, then the data, then findability. A click opens the issue in place.
- **An opened issue**: what is wrong, what can happen, how sure Nightdog is (and what it did not check), what your agent will do and what only you can do, the lines of code (never when a key or password can be in them), and the pages. *Copy for your agent* and *Ignore* are there too. A mail problem shows the exact DNS record to add, with *Copy*; Nightdog never changes DNS.
- **Ignored**: ignored issues with when and why, each with *Restore*.
- **Merged** (decision 0101): every fix that was merged in the last 90 days: what it solved, whether the problem is still found, and whether it is live. *No longer detected* shows only after Nightdog looked again; before that it says *Not checked again*.
- **Checks**: the ten things Nightdog can look at (your code, packages, builds on GitHub, leaked keys, unsafe code, your live site, pages, domain and mail, documentation, a second look by your agent), when each ran, what it found, and why one failed or did not run. *Install and scan* installs the free scanners and runs them; *Run missing checks* does the rest, except the check of your live site, which starts on [Security](security.md#your-live-site). As long as something was not checked, an empty list says so.

Known leaks of one package are one row: `undici 7.24.5 · 29 vulnerabilities`, with the version it needs at least (or that not every leak has a fix). A leak fixed in several release lines can ask for a newer one. *Vulnerabilities* shows them. The row has no *Copy for your agent* of its own, because packages share a lockfile; *Update packages* copies them together. *Ignore* ignores the leaks of that moment, so a new leak in the same package shows again. Security lists every leak by itself, so its number is higher.

A leaked key that is in several commits is one row too. It is two tasks: you make a new key and stop the old one at the service, your agent takes the key out of the code. *I replaced the key* puts the issue under *Ignored* with that reason, because the old key stays readable in the Git history.

The sidebar shows the number of open issues, red when one of them is an error.

## One issue model

Every finding has the same shape, so this page, the sidebar counts and the MCP server show it the same way.

| Field | Values |
|---|---|
| Source | `git`, `index`, `domain`, `scanner`, `findability`, `memory` (a decision that still says `[TO FILL IN]`), `payload`, `access` (a door that stands open), `docs` |
| Severity | error or warning |
| Place | a file and line, a branch, a URL |
| Area | the screen it belongs to |
| Key | source + rule + place, so the same finding is never listed twice and an ignore survives a new scan. A failed build has its commit in the key, so ignoring one never hides the next |

## Rules so far

| Rule | Severity |
|---|---|
| CI failed on a branch (Git and environments) | error |
| A component is a probable copy of one that is used more (Components) | warning |

## Payload

Nightdog reads the Payload config and every collection or global typed as `CollectionConfig` or `GlobalConfig` (the same ones the Database screen shows) on every refresh of this page. Only the code: no network, no login. Each issue links to Database, and *Copy for your agent* copies the fix with it.

| Rule | Severity |
|---|---|
| `access.update` or `access.delete` (of a global: `update`) is a function that always returns `true`: `() => true`, `({ req }) => true`, `function () { return true }`, or a name for one in the same file or in the file it is imported from (`anyone` of the Payload templates). Anyone can change or remove data through the API | error |
| Only `access.create` always returns `true`. Sometimes meant (a form for visitors); otherwise anyone can add records. Its own key, so ignoring it never hides a later open `update` or `delete` | warning |
| `secret` in `buildConfig` is a fixed text, or falls back to one (`process.env.PAYLOAD_SECRET \|\| "dev"`). An empty fallback, as in Payload's templates, is fine | error |
| An upload collection has no `alt` field (also with no fields at all), or one without `required: true`. Not when its `mimeTypes` hold no images, or when `fields` comes from a spread or a constant | warning |
| A collection with an open `read`, a `slug` field (or `slugField()`) and rich text, but no `versions.drafts`: every save is live at once | warning |

The fixes for alt text and drafts change the schema of a table that has rows, so they tell your agent to write a migration for the existing rows first (an alt text; `_status: 'published'`), to try it on a local database, and never to accept a push or migration that empties a table. The secret's fix says that a new secret logs everyone out and voids stored API keys.

`read: () => true` alone is normal for public content and is not an issue. An import through a barrel (`index.ts` that only passes it on) is not followed. Not checked: `db` push mode (Payload pushes only outside production) and `cors` / `csrf` (whether they are a risk depends on serverURL and cookies, which the code alone does not tell).

## Supabase

Nightdog adds up the migrations in `supabase/migrations` (as the Database screen does) and looks who may change a table in `public` through the API. The key for that API is in the site, so anyone can use it. Only the code: no network, no login. The place is the migration that made the table or the rule.

| Rule | Severity |
|---|---|
| Row level security is off, and visitors may insert, update or delete | error |
| The same, but only signed-in users may | warning |
| A policy for update, delete or all has `using (true)` and holds for `public` or `anon`. Not for update when its `with check` asks who it is | error |
| The same for `authenticated`. Can be right when only people you trust get an account | warning |
| Only insert is open to visitors. Sometimes meant (a form). Its own key, so ignoring it never hides a later open update or delete | warning |

Who may reach a table comes from `grant`, `revoke` and `alter default privileges`. Without those, a table from a migration dated before 30 October 2026 counts as open to the API and a later one as closed: on that day Supabase stopped opening new tables by itself (for new projects on 30 May 2026, so a project whose first migration is later starts closed). A migration without a date in its name counts as old. Changing or deleting a row through the API also needs a policy that lets someone read it, such as `true` or `status = 'published'`, so without one there is no issue. Reading alone is no issue either, because that is how public content works. Nothing is said about what a restrictive policy narrows, a table whose access is set in a `do` block, views, storage, and what was changed in Supabase itself. Not read either: `revoke usage on schema`, which closes every table at once.

## Routes, server actions and keys

Nightdog reads every API route of the app router (`route.ts`) and every exported server action, with the functions they use up to two files further. Only the code: nothing is called. When it is not clear, it says nothing: a false alarm costs more than a missed one.

| Rule | Severity |
|---|---|
| An environment variable that starts with `NEXT_PUBLIC_` or `VITE_` and whose name ends like a secret (`SECRET`, `SERVICE_ROLE_KEY`, `PRIVATE_KEY`, `PASSWORD`, or the key of a service such as `OPENAI_API_KEY`). The build writes its value into the code of the browser wherever a page uses it. Only the name is read, never `.env`. A `TOKEN` or `API_KEY` alone is no issue: keys for maps and statistics are meant to be public | error |
| No sign-in check on a route or action that changes or deletes a row the request chooses, or that stands under an `admin` folder and reads the database | warning |
| No sign-in check and no limit on a route or action that calls an AI provider | warning |
| No limit on a route or action that compares a password itself (`bcrypt`, `argon2`) | warning |

What counts as a check: asking for a user, session, token or role, a function that does so, a signature or secret from the request headers, a comparison with a secret of the server, a cookie read by name, or an answer 401 or 403. For routes, a check in `middleware.ts` or `proxy.ts` counts for the paths its `matcher` runs on, less those in a list it calls public (or only those in a list it calls protected); not for a server action, which can be called from every page that uses it. A function of the project that Nightdog cannot find, or one from a package for signing in, counts as a check too. What counts as a limit: a rate limiter, Turnstile or a captcha.

No issue: a form that only adds a row, a list of e-mail addresses, a counter, a link with a one-time token, a visitor's own AI key, a change through the visitor's own Supabase session (there the policies decide, see [Supabase](#supabase)), and signing in through Supabase, Clerk or Payload. Not seen: a check or limit at the host or inside a package, API routes under `pages/`, a server action inside a component, methods of a class, a change written as `upsert`, and costs at services that are not AI. In a very large function Nightdog stops looking and says nothing. Whether a row belongs to the person who asks is not something a rule can tell. The security review by your agent asks that question for every route and action that takes an id.

## Documentation

An AI tool reads your documentation as the truth. Nightdog looks whether what it names is in the project, on every refresh of this page: `README.md`, `AGENTS.md`, `CLAUDE.md` and every `.md` and `.mdx` in `docs/`. Only reading: no network, no AI, and Nightdog never corrects the text itself. Always a warning.

| Rule | Where |
|---|---|
| A link or image leads to a file that is not there, or an `@page.md` in `CLAUDE.md` does | all |
| A link leads to a heading that is not on that page | all |
| A folder list in a code block names something that is not there, while at least two thirds of the list is | `README.md`, `AGENTS.md`, `CLAUDE.md` |
| A path in code is not there, and Git knows it was deleted | all |
| A command such as `pnpm lint:all` is no script in any `package.json` of the repository, and no installed tool | `README.md`, `AGENTS.md`, `CLAUDE.md` |

It is better to miss something than to cry wolf (decision 0112), so Nightdog says nothing about:

- a path that never existed and is in no folder list: that is often an example or a file of the reader;
- a path that is right in another folder, such as `src/index.ts` in a text about every package;
- what `.gitignore` covers, placeholders, wildcards, routes, package names and web addresses;
- a bare file name in `docs/`, such as `server.js`: that is nearly always a file of the reader;
- a text, a heading or a line right above the list, that says it is planned, renamed, removed, or not there (in English or Dutch), except for links;
- commands after a `cd` to a folder that is not in the repository or after making a new project, up to the next heading: those are about another project;
- deleted files in pages about a moment, such as `docs/adr/`, `docs/plans/`, release notes and migration guides;
- links in a folder of which a tool makes a site (Docusaurus, MkDocs, Mintlify and others, or any folder with links such as `./setup` for `setup.md`), unless the page was deleted: such a tool makes pages of its own;
- changelogs, and `.nightdog/memory` and `.nightdog/plans`, which describe what was true then.

Whether the rest of a text is right, Nightdog cannot tell. With a clone that has only a part of the Git history, or a history Git cannot read in full within 10 seconds, *Checks* says that older deleted files are not known.

*Open in Memory* opens the file there at the line, and a decision without a reason too. After a save, or a correction by your agent, the issue leaves by itself.

## Build log

A *CI failed* issue has *Log*: it reads the latest failed run of that branch through the GitHub CLI (`gh`) and shows the lines around the error under the issue, for example the failing test or type error. *Full log* opens the run on GitHub. A run that stopped without a failed step (cancelled or too slow) says so. The log is read on the click and not stored. *Copy for your agent* on such an issue tells your agent to read the same log with `nightdog_git`.

## Tasks

*Copy for your agent* on an issue (or *Copy … errors for your agent* for all errors) copies a line for your agent: Nightdog's prompt and how to work with its MCP server (plan 0070). The agent opens the task; the issue then shows its state, such as *Claude Code running*. *Copy … errors for your agent* opens a window with what goes along, at most 20 per task (see [Tasks](../tasks.md#before-you-copy)). *Apply fix…* on a package row updates that package within its major version, without an AI, and opens a draft pull request (see [Tasks](../tasks.md#package-updates)). *Update packages* copies all packages with known leaks as one task, and waits while such a task or its pull request is open. *Tasks* at the top lists every task with its state; *Stop* while it runs, *Try again* (a line to copy) when it failed, *Dismiss* to take it off the list once it no longer runs, what is still open when it is your turn, the PR when it is done, and *Before the deploy* when a person has to do something first (a merged task stays for those points until *Dismiss*, and leaves by itself without them). When a task comes to you, Git and environments reads the branches again, so its branch and PR show. See [Tasks](../tasks.md).

## A branch

Under *Tasks*, the *Branch* card scans a clean copy of any branch and of its base, and says what is new and what is fixed on it. *Switch to branch* puts your folder on it, so this page shows its issues; for the base branch itself that is the only choice. See [Security](security.md#a-branch) and [Switch branch](git.md#switch-branch).

## Ignored issues

Ignoring writes the key to `.nightdog/ignored.json` in your project. Commit that file and everyone on the project sees the same list. An ignore stays when the finding goes away, so it stays ignored if it comes back.

## For AI tools

`nightdog_list_issues` gives the counts, which checks did not run or failed, and one line per open issue: its number, severity, title, place, the screen and its key, which `nightdog_task` and `nightdog_check` need. An issue without a number needs you first, or has a task already. A package with leaks is one line, with the version that fixes them. A Payload issue has its fix on the line below: in full when one issue is listed, else cut at 120 characters. `severity` narrows to errors or warnings; `ignored: true` lists the ignored ones.

To let you choose in the chat (plan 0077): `plain: true` says in plain words what each issue means, five at a time (`cursor` for the next), and `keys` gives the plan for the ones you picked: what the agent does, what you do, and how Nightdog checks it. Neither changes anything. The command [`pick`](mcp.md#slash-commands) walks through it.
