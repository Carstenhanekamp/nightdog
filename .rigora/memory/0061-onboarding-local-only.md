# 0061 Onboarding step 1: only Lokaal works

Date: 2026-12-15

## Choice
Step *Start* of the onboarding offers *Lokaal* only. *Zelf gehost* is shown, disabled, with *Binnenkort*. *Cloud* is not shown.

## Why
- `apps/server` exists in this repo, but the desktop app cannot sync with it yet; offering it would lead nowhere. Showing it disabled keeps the board's layout and tells self-hosters it is coming. The `docker run` line of the board waits until the image is published.
- The hosted cloud and the agency edition belong in the private repository (AGENTS.md section 1). No sign-in, accounts or links to it in this repo.

## Later
When the server sync is built, *Zelf gehost* becomes a real choice that asks for the server address; the choice is then stored in Instellingen.

## Update 2026-12-26
- Correction: `apps/server` does not exist in this repo yet. The server is planned.
- What it will be: the same core with a dashboard in the browser, on a server you run yourself. You connect it to GitHub and open the dashboard from any computer; the desktop app is not required. The desktop app can sync with it.

## Update 2026-12-27
- The maintainer decided: no web dashboard. On your laptop you open the desktop app itself, and it connects to and syncs with your server. This replaces "What it will be" of 2026-12-26, where the dashboard was in the browser and the app was not required.
- Why: one app to build and to maintain, not a second one that shows the same things.
