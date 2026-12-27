---
status: approved
step: test
branch: feat/goatcounter-setup
---

# Plan 0082: Rigora's own visitor dashboard and a GoatCounter setup

## Goal

A builder never has to look at GoatCounter's own dashboard, and gets from nothing to the first counted visit in one window. GoatCounter only collects and stores.

## Steps

1. **Dashboard** on Visitors, from GoatCounter's API: visits with the change against the period before, visits per day, pages with their title, sources, countries, devices, browsers, systems and languages. Requests go one after another within the limit of 4 per second; the key figures show first. A block without numbers says so.
2. **Setup window** *Set up GoatCounter*, in the style of the staging wizard. Four steps, each with its own state; closing keeps what is done:
   1. *Account*: the user picks a name, Rigora opens the sign-up page. The user makes the account and the password themselves.
   2. *API key*: Rigora opens the right page of that account. The key only needs to read statistics. Rigora checks it before saving it in the keychain.
   3. *Script*: *Install* creates the component with the address filled in, so nothing has to be set at the host. It counts only on the production domain, so staging is left out. *Copy for your agent* gives the task to put it in the root layout.
   4. *First visit*: Rigora reads the production site and says whether the script is live, then whether GoatCounter has counted a visit.
3. The short form stays for who already has an account, and for Rybbit.
4. `rigora_visitors` gets the new lists. Docs: `docs/screens/visitors.md`, `docs/recipes.md`.

## Done when

- Tests: the change against the period before (also from 0), the request limit, each step of the window, the component on another domain than production.
- Loading, empty and error states per block; light, dark and narrow.
- The component runs in a real Next.js build.

## Out of scope

- Making the account for the user: it asks for a password and a check that they are human.
- Live visitors, visits per person, bounce rate and duration: GoatCounter does not give them.
- Editing the root layout from Rigora: the user's agent does that.
