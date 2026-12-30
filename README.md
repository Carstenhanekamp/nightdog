<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/nightdog-wordmark-white.png">
    <img src="docs/brand/nightdog-wordmark.png" alt="Nightdog" width="360">
  </picture>
</p>

<p align="center"><strong>The open-source desktop app around your vibe-coded web app.</strong></p>

<p align="center">
Nightdog reads your project and shows its structure, components, Git, content and issues in one place.
It gives Claude Code, Codex, Cursor, opencode, Freebuff and other AI tools the same view through a local MCP server: your own agent does the work, Nightdog follows it and checks the result.
Everything runs on your own machine, and nothing merges, deploys or publishes without your click.
</p>

<p align="center">
  <a href="https://github.com/Carstenhanekamp/nightdog/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Carstenhanekamp/nightdog?style=flat&logo=github&label=stars&color=3f3f46&cacheSeconds=3600"></a>
  <a href="https://github.com/Carstenhanekamp/nightdog/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Carstenhanekamp/nightdog/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-3f3f46"></a>
  <img alt="macOS, Windows and Linux" src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-3f3f46">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-3f3f46?logo=tauri&logoColor=white">
  <img alt="Node 22.18+" src="https://img.shields.io/badge/node-22.18%2B-3f3f46?logo=node.js&logoColor=white">
</p>

> **Status: pre-alpha.** [Download it](https://github.com/Carstenhanekamp/nightdog/releases/latest) for Mac, Windows or Linux and follow [the steps](docs/install.md): your computer warns you at the first start. On a Mac, one line in the terminal does it without the warning (from 0.1.1): `curl -fsSL https://github.com/Carstenhanekamp/nightdog/releases/latest/download/install.sh | sh`. Or build it from source (below).

## The app

**Overview** opens with what changed in the last two weeks, split between you and Claude Code, the task your agent is working on, what needs attention, and where each environment stands.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img alt="The overview: routes, components, branches and decisions, a chart of commits by you and by Claude Code over 14 days, a running task of Claude Code at step 3 of 4, the issues that need attention, and the production and staging environments" src="docs/screenshots/overview-light.png">
</picture>

**Issues** gathers every problem in one list: from the code, the build, security scans, domains and findability. **Copy for your agent** gives you a line to paste into Claude Code, Codex or Cursor. The agent opens a task, you follow its steps here, and `nightdog_check` tests its last commit before the pull request is ready for you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/issues-dark.png">
  <img alt="The Issues page: a running task of Claude Code at the top, then three errors and two warnings (an API key in the Git history, anyone can update posts, the Payload secret falls back to a fixed text), with Copy for your agent and Ignore" src="docs/screenshots/issues-light.png">
</picture>

**Structure** opens on a map of the whole app. Open a page to see the components and data it uses, read from the code with the TypeScript compiler. Select an API route or collection to see the path to it, file by file, and where it crosses from the browser to the server.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/structure-dark.png">
  <img alt="The structure graph of the journal page, with the path from the page through NewsletterForm to the newsletter API route lit, and each step with its file and line beside it" src="docs/screenshots/structure-light.png">
</picture>

**Database** draws your data model from the code: Payload collections, a Prisma schema or Supabase migrations with their access rules. For Payload it adds row counts and a few sample rows.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/database-dark.png">
  <img alt="The Database page: eight Payload collections and globals with their fields and relations, and the projects collection open beside them with its rules, relations and sample rows" src="docs/screenshots/database-light.png">
</picture>

**Content** edits your Payload CMS, locally or on production: collections, globals, blocks, media, drafts and versions, with Payload's own field labels.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/content-dark.png">
  <img alt="The Content page: the Projects collection with filters and status, and the project Harbour Hotel open in the editor beside it" src="docs/screenshots/content-light.png">
</picture>

<sub>The demo project is invented: "studio-site", a design studio's site on Next.js and Payload, with `example.com` as its domain.</sub>

## What it does

| | What you get |
|---|---|
| **Understand** | Routes, data paths, components and their near-duplicates, the data model (Payload, Prisma or Supabase), and the decisions in `.nightdog/memory/` |
| **Ship safely** | Git and environments, a staging wizard, agent instructions, hosting, domain checks, a security dashboard, and scans of any branch before you merge it |
| **Grow** | Findability (SEO and answers in AI search), visitor stats, content (with a blog editor) and media for Payload, and package updates |
| **Work with AI** | A local MCP server with `nightdog_` tools, slash commands in Claude Code, tasks you can follow step by step, and `nightdog_check` to judge the work |

First target stack: Next.js and React, with Payload as an optional CMS.

## Nothing leaves without you

- Merging, deploying, publishing content and moving sites always need a click in the app.
- Nightdog never changes DNS or registrar settings.
- Your code stays on your computer. Telemetry is off.
- Tokens and passwords go in the OS keychain, never in a file.
- Nightdog starts no AI that writes code. Your own agent does that, in your own session and on your own plan.

## Build from source

You need Node 22.18 or later, pnpm (`corepack enable`), Rust (rustup) and the Tauri prerequisites for your system (Xcode Command Line Tools on macOS, C++ Build Tools on Windows, WebKitGTK on Linux).

```bash
git clone https://github.com/Carstenhanekamp/nightdog.git
cd nightdog
pnpm install
pnpm tauri dev
```

`pnpm tauri build` builds the app and its installer locally.

### Connect your AI tool

Open your project in Nightdog, go to **MCP and AI tools** and press **Connect** for Claude Code, Codex, Cursor, opencode or Freebuff. For Zed, VS Code or any other tool that takes MCP servers, press **Set up** under *Another AI tool*. Or add it by hand, from your own project folder, with the path to your Nightdog checkout:

```bash
claude mcp add nightdog -- pnpm -s --dir /path/to/nightdog nightdog mcp
```

Start a new session in your project and ask about it in your own words, or type `/nightdog` in Claude Code for the [slash commands](docs/screens/mcp.md#slash-commands), such as `/nightdog:issues` to see what Nightdog found and `/nightdog:fix` to solve the worst of it.

## Documentation

| Guide | What's in it |
|---|---|
| [Installing](docs/install.md) | Which file you need, the warning at the first start, updating and removing |
| [Screens](docs/screens/) | One page per screen: what it shows and the MCP tool behind it |
| [MCP and AI tools](docs/screens/mcp.md) | The tools, the slash commands and how connecting works |
| [Tasks](docs/tasks.md) | How your agent works on a task, and how Nightdog checks it |
| [Windows](docs/windows.md) | Building and testing on Windows |
| [Roadmap](docs/roadmap.md) | What is built and what comes next |

## Contributing

Pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: contributions require signing a contributor license agreement (CLA). Found a security problem? Follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## License

Nightdog is licensed under the GNU Affero General Public License v3.0 only (AGPL-3.0-only). See [LICENSE](LICENSE).

`packages/protocol` (API schemas and types) is licensed under MIT, so anyone can implement the API.
