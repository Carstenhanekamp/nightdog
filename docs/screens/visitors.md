# Visitors

Visitor numbers of the project's site, from your own [GoatCounter](https://www.goatcounter.com) (free for personal sites and small businesses, no server needed) or [Rybbit](https://rybbit.com) (on Rybbit Cloud or your own server). Both are open source. Nightdog runs no analytics service and holds no keys of its own.

## The screen

- **Key figures** for the last 7, 30 or 90 days, then the same per day. Rybbit: visitors, pageviews, sessions, bounce rate and average visit duration. GoatCounter: visits, where a person counts once on each page they open, and the change against the same number of days before. It does not measure the rest, so that is not shown. Without visits in the days before there is no percentage.
- With GoatCounter the total leaves out clicks on tracked links; the bars per day include them, because its API gives no count without them per day.
- **Sources**: the top 10 referrers; *Direct* is traffic without one.
- **Pages**: the top 10 pages; GoatCounter also gives their titles.
- **Countries, devices, browsers, systems and languages** (GoatCounter only): the top 10 of each as a share. They load after the key figures, because GoatCounter allows 4 requests per second. A list that GoatCounter does not collect says so; languages are off until you turn them on in its settings.
- **Connection**: whether the tracking script is in the code, with *Continue setup* (GoatCounter) or *Install* (Rybbit) when it is not (a [recipe](../recipes.md)), the address, *Open in GoatCounter* or *Open in Rybbit* (opens the dashboard in your browser), *Change key* and *Disconnect*.

## Set up GoatCounter

A window with four steps. Each step is read from the project, so you can close it and go on later with *Continue setup*. Only the account name from step 1 is lost when you close Nightdog before step 2.

1. **Account**: *Create an account* opens GoatCounter's sign-up page. You make the account and the password there yourself. Fill in the name you chose.
2. **API key**: *Open the API page* opens the right page of your account. The key only needs *Read statistics*. *Check and save* asks GoatCounter first and then saves the key in the keychain.
3. **Script**: *Install* shows and then adds `components/GoatCounter.tsx` with your address and production domains filled in. *Copy for your agent* gives your agent the task to put it in the root layout. Nightdog does not edit the layout itself.
4. **First visit**: Nightdog reads your production site (from Hosting, else the first domain on Domains) and says whether the script is there, then whether GoatCounter counted a visit. *Check again* does both.

The component puts `<meta name="goatcounter">` in the page; that is how Nightdog recognises it. On domains that are not in its `HOSTS` list it loads nothing.

## Connecting

- **GoatCounter**, when you already have an account: fill in your address (`https://mycode.goatcounter.com`) and an API key that may read statistics (your username in GoatCounter's top menu, API).
- **Rybbit**: choose *I already use Rybbit*. Fill in the address (`https://app.rybbit.io` or your own), the site ID and an API key (Settings, Organization or Account, API keys).

When the code already loads the script, the address is filled in from it. Nightdog first asks the service for the numbers; only when it accepts the key is anything saved:

- the service, address and site ID in `.nightdog/config.json` under `visitors` (not secret); without a service it is Rybbit;
- the API key in the OS keychain (macOS Keychain, Windows Credential Manager, Secret Service on Linux), never in a file or the local database.

The key is only sent to the address you typed, over https, and redirects are refused. Paths and referrers come from visitors, so they are shown cut to 80 characters. *Disconnect* removes both.

## Empty state

Without a connection the screen says which analytics script the code has. Nightdog looks in `package.json` and the layout, `_app` and `_document` files for GoatCounter, Rybbit, Plausible, Umami, Google Analytics, Vercel Analytics, PostHog, Fathom and Matomo. Only GoatCounter and Rybbit are read.

## Not yet

- *Embedded* (the dashboard inside Nightdog with a saved login): it opens in the browser instead.
- The SEO column next to the pages: comes with Findability.
- Numbers from Plausible, Umami and others.

## MCP

`nightdog_visitors` gives the key figures in one line, then the top 5 pages and sources, and from GoatCounter also the change and the top 5 countries, devices, browsers, systems and languages; `days` is 7, 30 or 90. When neither service is connected it says which analytics script the code has. `nightdog mcp` runs without the app, so it reads the key itself: on macOS with `security`, on Linux with `secret-tool`. macOS then asks for access: choose *Allow*, not *Always Allow*. *Always Allow* lets every program you run read the key through `security` without asking. On Windows it cannot read the key and answers without numbers.
