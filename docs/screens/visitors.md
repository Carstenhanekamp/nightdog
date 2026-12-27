# Visitors

Visitor numbers of the project's site, from your own [GoatCounter](https://www.goatcounter.com) (free for personal sites and small businesses, no server needed) or [Rybbit](https://rybbit.com) (on Rybbit Cloud or your own server). Both are open source. Rigora runs no analytics service and holds no keys of its own.

## The screen

- **Key figures** for the last 7, 30 or 90 days, then the same per day. Rybbit: visitors, pageviews, sessions, bounce rate and average visit duration. GoatCounter: visits, where a person counts once on each page they open. It does not measure the rest, so that is not shown.
- With GoatCounter the total leaves out clicks on tracked links; the bars per day include them, because its API gives no count without them per day.
- **Sources**: the top 10 referrers; *Direct* is traffic without one.
- **Pages**: the top 10 pages.
- **Connection**: whether the tracking script is in the code, with *Install* when it is not (a [recipe](../recipes.md)), the address, *Open in GoatCounter* or *Open in Rybbit* (opens the dashboard in your browser), *Change key* and *Disconnect*.

## Connecting

- **GoatCounter**: *Create an account* opens its sign-up page. Fill in your address (`https://mycode.goatcounter.com`) and an API key that may read statistics (your username in GoatCounter's top menu, API).
- **Rybbit**: choose *I already use Rybbit*. Fill in the address (`https://app.rybbit.io` or your own), the site ID and an API key (Settings, Organization or Account, API keys).

When the code already loads the script, the address is filled in from it. Rigora first asks the service for the numbers; only when it accepts the key is anything saved:

- the service, address and site ID in `.rigora/config.json` under `visitors` (not secret); without a service it is Rybbit;
- the API key in the OS keychain (macOS Keychain, Windows Credential Manager, Secret Service on Linux), never in a file or the local database.

The key is only sent to the address you typed, over https, and redirects are refused. Paths and referrers come from visitors, so they are shown cut to 80 characters. *Disconnect* removes both.

## Empty state

Without a connection the screen says which analytics script the code has. Rigora looks in `package.json` and the layout, `_app` and `_document` files for GoatCounter, Rybbit, Plausible, Umami, Google Analytics, Vercel Analytics, PostHog, Fathom and Matomo. Only GoatCounter and Rybbit are read.

## Not yet

- *Embedded* (the dashboard inside Rigora with a saved login): it opens in the browser instead.
- The SEO column next to the pages: comes with Findability.
- Numbers from Plausible, Umami and others.

## MCP

`rigora_visitors` gives the key figures in one line, then the top 5 pages and sources; `days` is 7, 30 or 90. When neither service is connected it says which analytics script the code has. `rigora mcp` runs without the app, so it reads the key itself: on macOS with `security`, on Linux with `secret-tool`. macOS then asks for access: choose *Allow*, not *Always Allow*. *Always Allow* lets every program you run read the key through `security` without asking. On Windows it cannot read the key and answers without numbers.
