---
status: approved
step: build
branch: claude/open-doors
---

# Plan 0084: Open doors on the Issues page

## Goal

The five things a quickly built app forgets most (an admin API without a check, an open database, someone else's data by changing a number, a secret key in the browser, no limit on tries) show on Issues, in plain words, with a fix the agent can act on. Steps 1 to 5 read the code only: no network, no login. Step 6 looks at the user's own live site, on a click.

## What Nightdog finds today

Tried on 2026-12-27 with a small project that has all five mistakes (index, data model, Gitleaks, Semgrep `p/default`; OSV-Scanner left out, it looks at packages).

| Mistake | Today |
|---|---|
| API route or server action that deletes users without a sign-in check | nothing |
| Supabase table without row level security, or a policy `using (true)` for all | *RLS off* on Database for the first, the policy as written; no issue for either |
| Payload `update: anyone`, with `anyone` in another file | nothing; `() => true` in the config itself is found |
| `/orders/[id]` that checks sign-in but not whose order it is | nothing |
| Key written in a client component, in Git | found by Gitleaks |
| `NEXT_PUBLIC_…_SERVICE_ROLE_KEY` read in the code | nothing: the value is in `.env`, which is rightly not in Git |
| AI route without sign-in or limit | nothing |

The second look by an agent (`/security-review`) can find the rest. It only runs when the user asks, and was not measured here.

## Steps

In this order: most certain first. Steps 1 to 5 are built, in one pull request. Step 6 is planned, not built yet.

1. **Database** (area `database`). From the tables `parseSupabase` already gives, plus `anyone` in Payload.
   - `rls-off`, error: a table in `public` with `rls === false` that the API can reach. Reachable means: a `grant` to `anon`, `authenticated` or `public` in the migrations, or a migration version before 2026-10-30 without a later `revoke`. Since that date Supabase no longer opens new tables by itself; older tables keep their access. So `parseSupabase` learns `grant` and `revoke` on tables, and `alter default privileges`.
   - `policy-open`, error: a permissive policy for update, delete or all, for `public` or `anon`, whose condition is always true. Only when that role can also read the rows, which Postgres asks for, and no restrictive policy covers the same role and command. Insert alone is a warning (`policy-insert`, a form). The same for `authenticated` is a warning (`policy-users`): right when only trusted people get an account. Reading alone is no issue: public content.
   - `rls` undefined (a `do` block sets it) gives no issue.
   - Payload: `alwaysTrue` follows a named import one file further, with `resolveImport`.
2. **Secret key in the browser** (area `security`), error. `process.env.NEXT_PUBLIC_*` or `import.meta.env.VITE_*` in the code whose name says it is secret: `SECRET`, `SERVICE_ROLE`, `PRIVATE_KEY`, `PASSWORD`, `OPENAI`, `ANTHROPIC`. Not `TOKEN` or `API_KEY` alone: map and analytics keys are meant to be public. Nightdog reads the name in the code, never `.env`. The fix says to make a new key too: the old one has been in the browser.
3. **No sign-in check** (area `security`), warning. An API route or an exported server action, without a sign-in check in the handler, in a function it calls (two imports further), or for routes in `middleware.ts` / `proxy.ts`, that
   - updates or deletes a row chosen by the request (the filter uses a parameter, `params`, `searchParams` or the body), or
   - stands under an `admin` folder and reads or writes the database.
   A create alone is no issue: contact and sign-up forms. A signature or secret from the request headers (webhook, cron) counts as a check. A header that is sent out does not.
4. **Anyone can spend your AI credit** (area `security`), warning. A route that calls an AI provider with neither a sign-in check nor a limit (`ratelimit`, `limiter`, Turnstile, captcha). A route that compares a password itself (`bcrypt`, `argon2`) without a limit gets its own warning. Sign-in by Supabase, Clerk or Payload is left alone. The text says that a limit at the host cannot be seen from the code.
5. **Someone else's data**: no rule. Whether an order belongs to the visitor depends on the meaning of the data, and code that looks the same is often fine. The second look asks for it by name instead: `reviewPrompt` and the `security-review` command get one line, "For every route and server action that takes an id: does it check that the row belongs to the signed-in user?"
6. **Check live** (planned, decision 0127). A button on an issue of step 1 or 3, for the project's own site only. It asks what a visitor could ask, once per click:
   - per table: a `HEAD` request with the public key the site already sends to every visitor, which gives whether rows can be read and how many; never their content. Not whether they can be changed: that cannot be tried without changing something.
   - per admin route that only has a `GET`: whether it answers without signing in. The status counts; the answer itself is not read or kept.
   It never sends a `POST`, `PUT`, `PATCH` or `DELETE`, runs on the user's computer, and only for a domain that is in the project's list on Domains. The result goes with the issue ("tried live: anyone can read 1,204 rows"). It needs its own look at the design before it is built.

## Files

- `packages/index/src/datamodel.ts` (grants), `payloadChecks.ts` (import), new `accessChecks.ts` (steps 1 and 2) and `routeChecks.ts` (steps 3 and 4), one `codeIssues()` on `ProjectIndex`
- `packages/protocol`: issue source `access`; `packages/core/src/issues.ts`: `buildIssues` takes them
- `packages/mcp/src/index.ts`, `detect.ts` (a fix can be checked on its branch), `apps/desktop/sidecar/rpc.ts`
- `packages/mcp/src/issueText.ts`: what, risk, how sure and what was not checked, per rule
- `commands.ts`, `Checks.tsx` for step 5; docs: `issues.md`, `database.md`, `security.md`
- No new dependency. The cached index keeps the public names of secrets per file; routes and migrations are read again, routes only after a file changed

## MCP

No new tool. `nightdog_list_issues` lists them with their fix; `nightdog_check` tells whether one is solved.

## Board

Issues, as it is. No new screen.

## False alarms

A rough version of steps 2 to 4 was counted on the test project, two fixtures and one real Payload site. It found the test project's mistakes. On the real site it gave one false alarm: a contact form that updates the row it had just made. That is why step 3 asks that the request chooses the row. One real site is little, so the finished rules were counted on 2026-12-28 on 79 public apps made with Next.js or Supabase, and on a few private ones. A separate reviewer read the code behind each of the 56 hits: 52 right, 4 debatable (forms that are open on purpose, and an AI key that belongs to the user), none wrong. After the last changes there were three more, all right. Eighteen of the hits without a sign-in check come from two kinds of project, so that rule is tested on less variety than the number suggests; about 150 made-up snippets of common ways to write it cover the rest. Row level security switched off did not occur in any of the 101 tables there, so that rule is only proven on the example project and the tests.

## Done when

- [x] Each rule has tests that find it and tests that rightly stay silent (contact form, webhook, cron, public content, revoked table, table made after 2026-10-30 without a grant)
- [x] The test project with the mistakes is a fixture, with made-up names and no key-like values
- [x] The lists of issues of `fixtures/example-shop` and `fixtures/data-paths` do not change
- [x] Ignoring one works and survives an edit above it
- [x] Docs updated; guard, typecheck and tests green on the three systems

## Out of scope

- Trying anything on a site that is not the user's own, with someone's login, or that changes data
- Prisma, Drizzle, Firebase rules, Supabase storage policies and views
- Reading the real database for its grants (needs a login, decision 0110)
- A page that asks Supabase from the browser with the user's own session: there the policies decide, and step 1 looks at those
