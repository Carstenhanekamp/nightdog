---
status: approved
step: build
branch: claude/nightdog-security-scans-d2a468-f1d045
---

# Plan 0090: Security scans that find more, and a live check of your own site

The maintainer asked for all of these points in one run, with a strict live check, and reviews the pull request afterwards.

## Goal

The scans find what a quickly built Next.js app gets wrong most often, say honestly what they did not read, and can try the open doors on the project's own live site.

## What was measured before

A test project with 10 planted mistakes: Semgrep `p/default` found 1, a rough set of own rules 8, both together 9, with one false alarm on two safe routes. Gitleaks reads only the Git history, so a key in a new file is missed until it is committed. Files that Semgrep could not read counted as clean. It is one made-up project: it shows the gap, not how often it occurs.

## Steps

1. **Own Semgrep rules for Next.js** (`packages/adapters/src/semgrepRules.ts`): from request input to SQL, `fetch`, `redirect`, `exec`, files and `dangerouslySetInnerHTML`, and a few settings that are always wrong. They run next to `p/default`. When the registry cannot be reached they run alone, and the scan says so.
2. **Secrets that are not committed yet**: `gitleaks dir` next to the history. Files that Git ignores are left out: `.env.local` is where a key belongs.
3. **Honest scans**: `SourceRun.partial` says what a scan did not read. The check then reads *Partly checked*, and a problem in a file that was not read is never called solved.
4. **Packages**: malware (`MAL-`) is critical, with the advice to remove it and replace every key it could read. A leak in a package used only for development counts one level lower, except malware.
5. **Live check** (source `live`), for the project's own site only. See below.

## The live check

### Only your own site

- The address is never typed. It comes from Domains or the production address in Hosting, over https.
- **Proof**: Nightdog makes a random code, keeps it in the keychain of this computer, and writes the SHA-256 of that code and the address to `.well-known/nightdog.txt` in the project's public folder. Only when the live site serves that line does the check start. A domain in someone's config is not enough, and neither is a clone of a public repo: the clone has the hash, not the code. A fork that someone else puts online shows a line for another address, so that opens nothing.
- Every request is locked to that origin; redirects are not followed and internal addresses are refused. The one exception is the Supabase project of the site, and only when it shows the same proof line in a public bucket named `nightdog`.
- It starts on a click in the app. The MCP server shows the result and cannot start it.

### What it tries

| Part | Request | Finds |
|---|---|---|
| Files | `GET` | `.env`, `.git`, database dumps, source maps; judged by content, not by status alone |
| Scripts | `GET` | secret keys in the JavaScript of the site |
| Headers and cookies | `GET` | missing protection headers, session cookies without `HttpOnly` or `Secure`, CORS that lets any site in with cookies |
| API routes | `GET`, no cookies | admin routes that answer, answers with fields such as `email` or `password`. Only routes whose code changes nothing |
| Payload | `GET` | collections anyone can read with personal fields, a first admin that is still to be made, an open GraphQL playground |
| Supabase | `HEAD`, public key | tables that are open while the migrations say closed, or that hold personal columns; sign-up without confirming an address |
| Sign-in pages | `GET` | which are public, and database tools that are |
| Sign-in limit | `POST`, asked separately | ten tries per sign-in address, five at most, with a made-up account; stops at the first refusal |

It never sends `PUT`, `PATCH` or `DELETE`, and no `POST` but the sign-in tries. Answers are looked at in memory and never saved: a finding holds the address, the kind and field names. At most 200 requests, four at a time.

## MCP

No new tool. `nightdog_list_security_issues` lists the `live` findings, and with `live` gives the steps to get the site and Supabase ready.

### Getting ready with an agent

Many projects have a Supabase that an AI tool set up, so an agent can also put the proof there. The same text goes three ways: *Copy for your agent* on the card, the command `live-setup`, and the `live` option.

- The agent puts a file with a hash online and nothing more. The code stays in the keychain, and it cannot start the check (decision 0135).
- It names the Supabase project and waits for a yes before it changes it. No other bucket, table or policy.
- The card tells about the Supabase bucket right after *Add proof file*, only when the project uses Supabase, and links to the docs with *How it works*.

## Board

Beveiliging, with one more card. Issues gets the check *Your live site*.

## Out of scope

- Changing data to see whether it can be changed, and calling database functions
- Signing in as a real user, or comparing two users
- Staging, previews and localhost
- Supabase on an own domain, and Supabase's own sign-in limit

## Done when

- [x] Each rule and each probe has tests that find it and tests that rightly stay silent
- [x] A test shows no request leaves without proof, or to another host
- [x] Rules tried on real public code, with the false alarms counted
- [x] Screen, docs, guard, typecheck and tests

## Tried, and not tried

- The rules ran on 79 public npm packages (10,507 files): 43 hits, of which 33 right, 8 debatable and 2 wrong. These are mostly starter templates. Ten rules had no hit there, so how often they are wrong is not known.
- Semgrep, Gitleaks and OSV-Scanner really ran. Not tried: Nightdog's rules together with `p/default` (the registry was not reachable), and a live check of a real site or a real Supabase bucket.
- The Security screen ran in Chromium with the real sidecar. Not tried: the app on macOS and Windows.
