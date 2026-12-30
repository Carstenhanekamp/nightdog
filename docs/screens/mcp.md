# MCP and AI tools

Which `nightdog_` tools an AI tool gets in this project, and which AI tools are connected.

## The screen

- **AI tools**: one list. Claude Code, Codex, Cursor, opencode and Freebuff show *Connected* with the last tool call, *Connect* when the tool is installed but not connected, or *Not found*. Claude Code also shows *Not signed in* with *Sign in* when its own login is missing (`claude auth status`), and how to find the commands once it is connected. *Sign in* runs `claude auth login`, which opens the sign-in in your browser and waits up to 5 minutes.
- **Another AI tool**, the last row: *Set up* gives the lines for Zed, VS Code, Claude Desktop, opencode, Freebuff or any other tool, each in the shape of that tool, and says where to put them. See [Another AI tool](#another-ai-tool).
- A tool without a row of its own gets one when it calls Nightdog, with its last call. After a month without a call the row goes away.
- **Tools**: every tool with its screen and the size of its answer. A switch per tool turns it on or off for this project.
- **Services**: what the MCP tools reach beyond the project's files. It loads by itself: `gh` asks GitHub, which can take a while, and the rest of the page does not wait for it.
  - GitHub, through the `gh` CLI: *Connected*, or *Error* when `gh` is not installed or not signed in.
  - Then each host an environment of the project uses, as on Hosting: *In use*. The environments come from `.nightdog/config.json`; `vercel.json`, `.vercel/project.json` or `amplify.yml` only count when no production environment is configured. A homeserver without an address is *Error*, since Nightdog checks it through that address; *Fix* opens Hosting. With no host, one row *No host* with *Connect*, which opens Hosting, where *New target* adds one.
  - Nightdog keeps no host token, so there is nothing to disconnect here; *Delete* on Hosting removes an environment (decision 0070).
  - Aikido is not listed: its findings come in through its own MCP server and `nightdog_report_security_findings` (see Security).

### The development version

`pnpm tauri dev` connects as `nightdog-dev`, next to the `nightdog` of an installed app, and starts the MCP server from the source (plan 0091). After a change in the code, start a new session of your AI tool; nothing has to be built. Commands are then called `/mcp__nightdog-dev__…`. With both on in one project your AI tool sees every tool twice, so turn `nightdog` off there while you test: in Claude Code with `/mcp`. An app from `pnpm tauri build` is an ordinary one.

## Which tools are on

Every tool is on (decision 0133), except `nightdog_blog_draft` and `nightdog_content_draft`: those write drafts in Payload and stay off until you switch them on.

The switches are stored in `.nightdog/config.json` under `mcp`, so the whole team shares them through Git. Only a switch that differs from the default is in the file. An AI tool picks up a change the next time it starts the MCP server.

Version 0.1.0 had three profiles (Design, Build, Ship). The switches of the profile your project used are kept, and the file gets its new form the first time you change a switch. `NIGHTDOG_PROFILE` no longer does anything. Someone in your team who still has 0.1.0 does not see the new switches: update together.

Started in a folder that is no app itself, with one Next.js app in a subfolder, the server uses that subfolder, the same as the app does (decision 0078).

## Slash commands

In Claude Code, type `/nightdog` in a connected project to see them all (plan 0071). Each command looks first and tells you what it found. What you type after it is what your agent does with it, for example `/mcp__nightdog__fix the missing sitemap`. The menu shows a command as `/nightdog:fix`; choose it with Tab and Claude Code fills in the full name, which is also what you type by hand.

| Command | What it does | Tools that must be on |
|---|---|---|
| `/mcp__nightdog__issues` | What Nightdog found in this project, worst first | `nightdog_list_issues` |
| `/mcp__nightdog__pick` | Choose from what Nightdog found, see the plan, then say go | `nightdog_list_issues`, `nightdog_task`, `nightdog_check` |
| `/mcp__nightdog__fix` | Fix what you type after it, or the worst issue, checked by Nightdog | `nightdog_list_issues`, `nightdog_task`, `nightdog_check` |
| `/mcp__nightdog__feature` | A plan first, then build what you type after it | `nightdog_task`, `nightdog_check` |
| `/mcp__nightdog__check` | Nightdog's checks on the last commit of this branch | `nightdog_check` |
| `/mcp__nightdog__tasks` | What is running and what waits for you | `nightdog_task` |
| `/mcp__nightdog__structure` | How the app is put together, or one page of it | `nightdog_project_info`, `nightdog_get_structure` |
| `/mcp__nightdog__components` | What can be reused and which ones are copies | `nightdog_list_components` |
| `/mcp__nightdog__database` | The tables and how they connect | `nightdog_get_db_schema` |
| `/mcp__nightdog__git` | Branches, pull requests and failing builds | `nightdog_git` |
| `/mcp__nightdog__memory` | Look up a decision, or record what you type after it | `nightdog_read_memory`, `nightdog_log_decision` |
| `/mcp__nightdog__security` | Leaked keys, vulnerable packages and unsafe code | `nightdog_list_security_issues` |
| `/mcp__nightdog__security-review` | Let your agent look for security problems itself | `nightdog_report_security_findings` |
| `/mcp__nightdog__live-setup` | Put the proof file on your site and in Supabase for the live check | `nightdog_list_security_issues` |
| `/mcp__nightdog__findability` | How well search engines and AI find the site | `nightdog_findability` |
| `/mcp__nightdog__domains` | DNS, certificates, expiry dates and email records | `nightdog_check_domains` |
| `/mcp__nightdog__hosting` | Get an environment ready to deploy, step by step | `nightdog_hosting` |
| `/mcp__nightdog__packages` | What the quick installer can add, such as a sitemap | `nightdog_packages` |
| `/mcp__nightdog__visitors` | How many people come and what they look at | `nightdog_visitors` |
| `/mcp__nightdog__blog` | Write a draft about what you type after it, or improve a post | `nightdog_blog` |
| `/mcp__nightdog__content` | Find empty or weak content in the CMS and fill it in | `nightdog_content` |
| `/mcp__nightdog__workflow` | Which step each feature is in and what it still needs | `nightdog_workflow` |
| `/mcp__nightdog__workflow-setup` | Add the steps Design, Build, Check, Test and Ship to the project | nothing |

- A command whose tool is off says which one to turn on above, under *Tools*.
- `blog` and `content` save drafts only when `nightdog_blog_draft` and `nightdog_content_draft` are on; else you get the text in the chat.
- In a chat that can show panels, `pick` opens [the panel](#the-panel-in-the-chat). Elsewhere it shows the issues with a number. Answer with "1 and 3", or "more" for the next five. You then see the plan, and nothing happens until you say go. An issue without a number needs you first: say so when you did those steps, and you can pick it.
- `workflow-setup` gives your agent the template that fits the project (see [Setup](setup.md#template)), with the project's own scripts as checks. It asks before it writes, and leaves steps that are already there as they are.
- Changes to the code follow the same way of working: a task, an own branch, `nightdog_check`, a draft pull request. No command merges, deploys, publishes or changes DNS.

### The panel in the chat

Ask your agent "show me the issues in Nightdog", or use `pick`. In a chat that can show panels, one opens with four steps:

1. **Pick**: what is wrong, where, and what could go wrong. Tick up to eight. *You first* is for you to do before an agent can help, such as replacing a leaked key; press *I did these steps* and you can tick it. *For you* and *Own task* have no tick box.
2. **Plan**: what your agent does, what you do, and how Nightdog checks it. Nothing happens until you press *Start*.
3. **Work**: a black tick is done by your agent, not checked yet. *Stop* ends the task: your agent hears that the next time it reports to Nightdog.
4. **Proof**: a green tick means that Nightdog looked again and it is gone. A dashed circle means not checked, and says why. Nobody opened your site in a browser: do that yourself in the preview.

In the chat the panel stays low. *Read all*, or the button at the top right, opens it large so the whole explanation is in view. A chat that cannot do that shows it page by page.

*Start* sends a message to your own chat; Nightdog starts no AI. Your agent may ask you to confirm it. If your chat does not take the message, copy the text. The panel never merges and never puts anything live.

Tested in the Code tab of Claude Desktop on a Mac. Claude Code in a terminal shows no panels and uses the text version. Cursor, Codex, Windows and the ordinary chat of Claude Desktop are not tested.

For AI tools: `nightdog_show_issues` opens the panel, with `task` for the work or the proof of one task. Only a client that can show panels gets this tool, on top of the tools that are on; it follows the switch of `nightdog_list_issues`.

### In your own words

They are MCP prompts, so other AI tools that show MCP prompts can offer them too. You can also ask in your own words: the agent then picks the `nightdog_` tools itself. Nightdog is connected per project, so start the AI tool in the project's folder, and start a new session after connecting or updating Nightdog.

## Connecting

Nightdog uses each tool's own CLI (decision 0012):

- Claude Code: `claude mcp add --scope local nightdog -- <nightdog> mcp <project>`, for you and this project only.
- Codex: `codex mcp add nightdog -- <nightdog> mcp`; Codex starts it in the folder you work in.
- opencode: `opencode mcp add nightdog -- <nightdog> mcp`, once for all projects; opencode starts it in the folder you work in. This works with opencode 1. For version 2, use *Set up*.
- Cursor has no command for it, so Nightdog adds one `nightdog` entry to `~/.cursor/mcp.json` with `${workspaceFolder}` as the project. A file it cannot read is left alone.
- Freebuff has no command either: one entry in `~/.agents/mcp.json`, for its CLI and its desktop app (decision 0138). In the desktop app, switch Nightdog on once under *Integrations*.

### Another AI tool

| Tool | Where | Tried |
|---|---|---|
| Zed | `settings.json`, under `context_servers` | not tested |
| VS Code | the user's `mcp.json`, under `servers` | not tested |
| Claude Desktop | *Settings › Developer › Edit Config*, under `mcpServers` | not tested in this form |
| opencode | `~/.config/opencode/opencode.jsonc`, under `mcp` | version 1.19.6 on Linux, with *Connect* |
| Freebuff | `~/.agents/mcp.json`, under `mcpServers` | with the code of its CLI on Linux; the CLI itself and the desktop app are not tested |
| Other | under `mcpServers` in most tools | - |

The lines for Claude Desktop and *Other* hold the folder of the project that is open, because such a tool has no project of its own. The others start Nightdog in the project you work in.

Only AI tools on your own computer can use Nightdog: the server runs there and has no address on the internet. Freebuff in the browser or on a phone cannot reach it by itself.

### Started outside a project

Some tools start the server in your home folder. Nightdog then reads nothing and asks the agent for `path`, the full path of the project folder, with every tool (decision 0139). The switches of a project do not count then. Say which project you mean, or give the folder yourself.

Every tool call is noted in Nightdog's cache folder (`mcp-calls.json`), which gives *Last call*.
