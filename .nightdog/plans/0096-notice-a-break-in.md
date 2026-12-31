---
status: approved
step: build
branch: claude/nightdog-break-in-detection-764573
---

# Plan 0096: Notice a break-in on a live site

Approved on 31 December 2026 for steps 1, 3 and 4, with the advice under *Questions for the maintainer*.

## Goal

Nightdog remembers who and what has access to a live site, compares that with what the user approved, and says what changed. It needs no knowledge of a particular attack.

The case behind it: three WordPress sites, A, B and C, under one hosting account. An unknown administrator appeared on site A on 7 August 2026 and stayed 146 days. On 31 December someone signed in at 03:14, had administrators on B and C a minute later, and the first strange pages showed at 07:41: 4 hours and 27 minutes. No file had changed on 7 August, so only a look at the accounts could have found it then.

## Would Nightdog have seen it?

No. Read in the code at `3ca3be3`:

| Checked | Found |
|---|---|
| WordPress | Not named anywhere in code or docs. `findApps` offers only folders with `next` |
| Database | Nightdog never connects to one: no driver in any `package.json`. The Database page reads the code, and content goes through Payload's own API |
| Accounts | `readSample` refuses every login collection. Only the number of rows shows |
| Live check | Starts on a click and needs the proof (`liveProof.ts`). Looks for open doors. No list of accounts |
| Findability | Reads at most 50 pages. The saved report keeps the *number* of sitemap addresses, not the addresses, so there is nothing to compare |
| Domains | Whether SPF and DMARC exist, not whether they changed |
| Notices | Four kinds. The timers live in the sidecar, so they stop with the app |

Two things in the code shape this plan:

- **Ignoring is not safe enough for this.** Ignored issues are in `.nightdog/ignored.json`, in Git. An agent, or anyone who can push, could silence a break-in there.
- **`admin.user`, `dbName` and `schemaName` are not read from the Payload config.** Without them Nightdog can look at the wrong table.

## What the outside facts change

Looked up on 31 December 2026, or tried on a local Postgres 16. Sources are at the end.

1. **Every 5 minutes does not work on Neon.** A Neon database sleeps after 5 minutes without a query, so a check every 5 minutes keeps it awake for good. On the Free plan that uses up the 100 CU-hours in about 17 days, and then Neon suspends the database, and the site with it.

   | Smallest compute (0.25 CU), a site without visitors | CU-hours a month | Launch | Scale |
   |---|---|---|---|
   | Every 5 minutes | 182 | $19.34 | $40.52 |
   | Every hour | 15 | $1.61 | $3.38 |

   Calculated from Neon's prices, not measured. A site with visitors is awake anyway, so there a check costs less extra.
2. **A role made in the Neon console is far too strong.** It can write everything, make roles and skip row level security. A role made with SQL starts with almost nothing.
3. **Row level security hides rows without an error.** A reader without rights on `auth.users` gets 0 rows, not a refusal. Tried: a check would call that clean. So 0 accounts is always "not checked".
4. **Neon has no read-only API key.** A key for one project can change that project. Listing members and API keys needs a key of the whole organisation.
5. **Payload keeps no IP address of a sign-in**, and has no built-in administrator role: the role is a field of the project. Supabase keeps an IP address per session, but its own log leaves it out for most sign-ins.
6. **A `google*.html` file cannot be found from outside**: its name is not known. The tag in the page and the TXT record in DNS can.
7. **WordPress has no read-only login for a program.** An application password acts as its user, and the list of plugins needs a right that also switches plugins on and off. A plugin can also hide an account from WordPress's own list, and so from its API.
8. **WordPress does keep sign-ins**: per open session the IP address, the browser and the time. That is more than Payload.
9. **Hostinger's API gives the detections**, also for shared hosting: path, kind, status and time. Seen in the description of the API, not tried.

## How it works

### Facts, comparison, alert

New in `packages/core/src/watch.ts`: pure functions, no network, no clock of their own.

- **Snapshot**: site, source, time, and a flat list of facts. A fact has a kind (`account`, `page`, `sign-in`, `plugin`, `detection`; step 4 adds `script`, `language` and `verification`, step 2 `db-role` and `db-code`), an id and a few plain values. A look that failed has an error and no facts, so it cannot be compared.
- **Only accounts that can do more than an ordinary visitor or customer** are facts. A shop with thousands of customers gives no alerts and leaves no trace of them here.
- **`compare(approved, snapshot)`** gives what is new, changed or gone. It compares with what was *approved*, not with last time, so an unknown administrator stays open for 146 days instead of being new for one.
- **`levelOf(change)`**: critical, warning or quiet, one rule per kind.
- **`accept(approved, change)`**: *This was me*, for one change. Quiet changes are taken over without a click.
- **`combine(changes)`**: what happens within an hour of each other, on the sites that are watched together, is one alert. Warnings that belong together become critical: a sign-in from a new network with a new account or plugin.
- **`overdue(lastGood, interval, now)`**: two missed checks are an alert by themselves.

**The first look approves nothing.** An attacker can be there already. The user sees the list of administrators and database roles once and approves each one.

### Levels

| Level | What |
|---|---|
| Critical | New administrator, role raised to administrator, other address or new API key on an administrator, new or stronger database role, the reader's own function changed, detection by the host, security plugin off, gambling or pharmacy words on a page, a home page that sends visitors away, a page that shows search engines something else, no sign of life |
| Warning | New account that is not an administrator but can do more than a visitor, administrator gone, new trigger, function or policy in the database, sign-in of an administrator from a new network, new plugin, new script from another host, pages in a new language, new Google verification |
| Quiet | Another version of a known plugin, a new page in the site's own language |

A new administrator is always critical, so the extra weight for a strange or imitated domain adds nothing. The alert only says it: "Nobody else here has an address at this domain."

### Reading the accounts

The user runs a piece of SQL that Nightdog writes, once per site, as the owner of the database. Nightdog never asks for the owner's login. For Payload with a `roles` field and API keys:

```sql
create schema nightdog;
create function nightdog.accounts() returns table (id text, email text, roles text[], api_key boolean, created_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select u.id::text, u.email, array(select r.value::text from public.users_roles r where r.parent_id = u.id), u.api_key is not null, u.created_at from public.users u $$;
revoke all on function nightdog.accounts() from public;
create role nightdog_reader login password '…' connection limit 2;
grant usage on schema nightdog to nightdog_reader;
grant execute on function nightdog.accounts() to nightdog_reader;
```

- The role has rights on **no table at all**. It gets five values per account, and whether there is an API key, never the key. Supabase advises the same shape for `auth.users`.
- Tried on Postgres 16, with an owner that is not a superuser: the function answers, also with row level security on; reading `users` is refused; changing the function is refused; a new role with `bypassrls` shows.
- Roles, memberships, triggers, functions and policies come from Postgres's own catalog, which any role can read. Of a function only a hash is kept.
- **Nightdog checks the role before each use** and refuses one that can write, read a table, make roles or skip row level security.
- **One gap**: the role can call every function that the app left open to everyone. Tried: such a function gave away a hash. The setup lists those functions and says how to close them.
- Which account is an administrator: the project's collection in `admin.user`, and the values the user picks once from its role field. Without a role field every account in that collection counts.
- Supabase: `auth.users` with `raw_app_meta_data`, or the project's own role table. `user_metadata` is never used: users can change it themselves.
- Only over TLS with a checked certificate. New dependency: `pg` (MIT), in `packages/adapters`.

### Connecting a live WordPress site

For a site that already runs, at any host, without its code or its database login:

1. The user adds the address. Without a folder for the site, Nightdog makes one with only its own `.nightdog/config.json`.
2. Nightdog makes a random key and keeps it in the keychain. From it comes one value that the site may see, and another that signs the file with what was confirmed. It makes a small plugin as a zip with only the *hash* of that key and the address of the site in it.
3. The user uploads the zip in WordPress under Plugins, and clicks *Check*.

The plugin is one PHP file with one address that answers `GET` with the right key, over https, and is never cached. It changes nothing, stores nothing, has no settings page and calls no other server. It gives:

- **Accounts**: id, roles, date, the ids of application passwords, and of the address only its domain and a keyed hash. The address itself does not leave the site. Read straight from the tables, so an account that is hidden from the list still shows. The number WordPress itself reports goes along: a difference is critical.
- **Plugins**: name, version, on or off, and the files in `mu-plugins`, which WordPress does not list among the ordinary ones.
- **Sign-ins of administrators** that are still open: time and network.

Someone who steals the key can read this list for one site and change nothing. An attacker who is administrator can switch the plugin off, which is silence and so critical, or change it so that it lies, which Nightdog cannot see. In this case the account on site A came first and would have shown at the next check.

**A plugin is never without risk.** WordPress has no sandbox: every plugin runs with all rights of the site, so a mistake in ours is a hole in the site. That is why it stays this small:

- It takes no input but the key. No parameters, no form, no upload, no address to fetch. Every query is fixed text.
- The key is 32 random bytes, sent in a header, compared by hash in constant time. A wrong key gets the same short answer as no key.
- It writes nothing: no option, no file, no table, no cron job.
- It fetches nothing and does not update itself. The attack of 7 August came in through a plugin that trusted a file from its maker. The price: after a fix the user uploads a new zip. Nightdog says when the version on the site is old.
- One readable file, without packages of others, made on the user's own computer from the open source.
- A security review by someone other than its writer before the first release.
- Removing the plugin leaves nothing behind.

Weighed against it: an application password (steals the whole site when it leaks), a MySQL role (safer against lying, but many shared hosts do not let another computer in), and SSH (the whole hosting account).

### What is kept

- Per account: id, roles, domain of the address, whether there is an API key, date, and a keyed hash of the address. For a database the full address is dropped after the hash; a WordPress site makes the hash itself.
- The password of the role, or the key of the WordPress plugin: in the keychain (`keyring`), per project.
- IP addresses of sign-ins are shortened to their network before they are saved.
- Snapshot, approvals and history: in Nightdog's own folder on this computer, not in the repo, signed with the same key. A file that was changed by something else is not trusted: everything counts as not approved, and the card says so.
- `issues.ignore` refuses these findings, and `ignored.json` does not count for them.
- Which sites are watched is kept there too. The list of the project is in Git, so someone who can push could take a site off it.

### On screen

Security gets one card, *Who has access*, above the scans: loading, not set up, not checked with the reason, nothing changed, changed. A row says what, where and when, and the first three things to do. **This was me** approves that one change. There is no button that approves all.

Text from a site (role names, page titles) is data. It goes through `promptData` wherever an agent reads it (decision 0066).

### MCP

No new tool. `nightdog_list_security_issues` lists the findings with source `watch`. It cannot start a check, approve or switch off: the key is in the keychain, which the MCP server never asks for.

## Steps

Each step is one pull request and useful alone.

**Order: 1, 3, 4, then a plan for 7.** Steps 2 and 6 are on hold: they need projects or a key that only the maintainer can make (31 December 2026). Step 5 is not in this repo. A check runs on a click until then, which is fine for the maintainer.

1. **Done. Facts, comparison, alert.** `packages/protocol`, `packages/core/src/watch.ts`, and the replay as a test, with made-up names.
2. **On hold. Accounts and database roles, on a click**, for Payload on Postgres (Neon or other) and for Supabase. `packages/adapters/src/postgres.ts`, `packages/mcp/src/watch.ts`, `admin.user`, `dbName` and `schemaName` in `packages/index`, the card, `docs/screens/security.md`.
3. **Done. Connect a live WordPress site, on a click.** The plugin in `packages/wordpress`, `packages/mcp/src/watch.ts`, the zip, *Add a live site*, the card and `docs/screens/security.md`. Step 2 uses the same card later.
4. **Done. From outside, compared with what was confirmed, on a click.** All sitemap addresses are kept, and new ones are read first. Language, words, scripts and frames from other hosts, pages that send visitors away, the Google tag and TXT record. Links to other hosts count by their words: every blog links out, so a new host alone says nothing. The second look as a search engine goes through the proven client of the live check. Works for every stack. `packages/adapters/src/outside.ts`, the card *Seen from outside*, decision 0143.
5. **Schedule, sign of life and messages.** Not in this repo: it needs something that is always on.
6. **On hold. Detections of the host**, starting with Hostinger. Independent of the stack and the fastest signal in this case.
7. **WordPress files**, with its own plan: official checksums, PHP in upload folders, changed `wp-config.php` and `.htaccess`.

## Decision

**0142: a watch needs its own access, and a schedule needs a yes.** Changes 0135. A database is only read with a role that its owner made for Nightdog; that role is the proof. For WordPress the plugin that its administrator installed is the proof. The first look, and switching on a schedule, are clicks by the user per site. After that the same reading checks may repeat without a click. The live check with its tries stays on a click. An AI tool can start, approve or switch off none of it.

## Not found by this

- **Someone who signs in with a real administrator's stolen password or session** and makes no account. On Payload nothing shows at all, because no IP address is kept. On WordPress only while that session is open.
- A WordPress plugin of ours that the attacker changed so that it lies.
- A plugin that was replaced by another one with the same file, name and version. Step 7 looks at files.
- An account that is made and removed between two checks.
- Someone with the database's connection string who only reads, or copies the data. On Neon also a new branch, member or API key.
- A changed password of an existing account or database role.
- Bad code that comes in through Git or a package. The scans look at that, not this.
- A changed environment variable, or a deploy outside Git. That needs a key of the host with wide rights, so it is left out.
- Pages that are not in the sitemap and not linked, and pages shown only to Google's own addresses. Whether the pages of 31 December were in a sitemap is not known.
- An owner of the database who changes what Postgres itself reports.
- On the desktop: everything that happens while nobody clicks. **Steps 1 to 4 alone would not have woken anyone on 31 December.** Step 3 would have shown the unknown administrator of site A at the first look after 7 August.

## Out of scope

- Any action on the site: removing accounts, switching off plugins
- An own malware scanner (ClamAV, YARA), and SSH access
- A list of known attacks. The names from this case are test data only
- MySQL and SQLite with Payload, and MongoDB

## Done when

- [x] Replay, 7 August 09:42: critical, new administrator, within one interval
- [x] Replay, 31 December 03:14 to 03:15: one critical alert for three sites; at 03:22 the detection joins it
- [x] Replay, 07:41: the new pages are found by the check from outside
- [x] Replay: the nightly plugin updates give no alert; the sign-in of a management service is approved once and stays away; a silent sensor gives an alert
- [x] An unknown administrator that was there before the first look is not approved by itself
- [ ] (step 2, on hold) A new Payload administrator and a new Postgres role are found on a real Neon test database, and a new administrator on a real Supabase test project
- [x] On a real WordPress test site (`packages/wordpress/try.ts`): a new administrator, also one that another plugin hides from the list, a new plugin, and our plugin switched off are all found
- [x] The WordPress plugin gives nothing without the key, over http or for another address, and has no way to change anything
- [x] The WordPress plugin is reviewed by someone other than its writer: a separate AI review on 31 December 2026 found 13 problems, three of them ways to hide an administrator. All are fixed. No person has reviewed it yet
- [ ] (step 2, on hold) The compute cost of a check every hour and every 5 minutes is measured on that Neon database, for a day each
- [ ] Zero rows, a refusal, a missing table and a lost connection all read *Not checked*
- [ ] Tests prove that no hash, token or full address is stored, shown or given to an agent
- [x] From outside: spam that is hidden, only in the address, or shown only to a search engine is found; a sitemap that does not answer takes nothing for gone; HTML made to hang the reader does not
- [x] An edit in `ignored.json` or in the approvals file silences nothing
- [ ] Guard, typecheck, tests, docs

## Questions for the maintainer

**1. Is WordPress in scope?** Advice: yes, and early. The accounts, plugins and sign-ins of a site that already runs come in step 3, through a small plugin that only reads. Only the comparison of files waits until step 7. It goes before Payload on Neon, which is on hold.

**2. How does Nightdog get in?** Advice: the SQL role above, and for WordPress the small plugin.

| Way in | What a thief gets who breaks into Nightdog |
|---|---|
| **SQL role with one function** | Ids, addresses and roles of accounts, the structure of the database, and functions the app left open |
| Role from the Neon console | Everything, also changing and deleting |
| Neon API key for the project | Everything in that project |
| Supabase token, read only | All data of all users, with password hashes |
| SSH or the API of the host | The whole hosting account, so all sites in it |
| WordPress application password of an administrator | The whole site |
| **WordPress plugin that only reads** | Ids, addresses and roles of accounts, plugins, and sign-ins, of one site |

**3. What is kept, and for how long?** Advice: the approved state, the last snapshot, and 12 months of history, because this account lay there for 146 days. All of it goes when the project is removed.

**4. How often, later on a schedule?** Advice: every hour, not every 5 minutes, because of Neon. To hear it within minutes, a later plan can let the site itself report a new account through Payload's `afterChange` hook: the database is awake then anyway. That report is extra; the hourly check stays the judge, because an attacker can switch the report off.

### How it is tested on Neon and Supabase

- **On every change**: the readers run against an ordinary Postgres, on this computer and in CI. That covers the comparison, the SQL and the refusals.
- **By hand, before step 2 is merged**: once on a real Neon and a real Supabase, because their owner role, `auth` schema and sleep are their own. Empty projects made for this, with made-up accounts. Never a real site.
- The maintainer makes the projects and runs the setup SQL in the console. Then: first look, a new administrator, a new role, an ordinary user (which must give no alert), a wrong password, the function removed, and row level security on.
- Neon also gets the compute measured: a day every hour, a day every 5 minutes. A day of 5 minutes should cost about 6 of the 100 free CU-hours.
- Afterwards the projects can go.

Needed when step 2 starts: an empty Neon test project and an empty Supabase test project. Step 3 is tested on a WordPress on this computer first.

## Verified, and only assumed

- **Verified in the code**: everything under *Would Nightdog have seen it?*.
- **Tried here**: the SQL, on a local Postgres 16. Not on Neon or Supabase. An empty folder with only a domain in `.nightdog/config.json` opens as a project, and Findability and the live check then know the address; not clicked through in the app.
- **Read in documentation**: Neon, Supabase, Payload, WordPress and Hostinger as above. That an application password has all rights of its user follows from the text; it does not say so in those words.
- **Not verified**: the original analysis of the attack. Wordfence and The Hacker News refused an automated read. A search confirms the poisoned file at the vendor, the start on 1 March, the score of 5.4, `w2.js` and rogue administrators; not the CVE number or `emer-run.php`. The plan does not rest on those.
- **From the handoff, not checked**: the timeline.
- **Assumed**: that a query is what costs compute and a closed connection is not; that Hostinger's detections show up in the API within minutes; that Payload names its tables as its source code suggests.

Sources: Neon [roles](https://neon.com/docs/manage/roles), [scale to zero](https://neon.com/docs/guides/scale-to-zero-guide), [prices](https://neon.com/docs/introduction/plans), [API keys](https://neon.com/docs/manage/api-keys). Supabase [roles](https://supabase.com/docs/guides/database/postgres/roles), [access to `auth`](https://supabase.com/kb/troubleshooting/permission-errors-when-granting-custom-roles-access-to-the-auth-schema), [read-only query](https://supabase.com/docs/reference/api/v1-read-only-query), [audit logs](https://supabase.com/docs/guides/auth/audit-logs), [user data](https://supabase.com/docs/guides/auth/managing-user-data). Payload [sign-in](https://payloadcms.com/docs/authentication/overview), [Postgres](https://payloadcms.com/docs/database/postgres), [hooks](https://payloadcms.com/docs/hooks/collections). WordPress [application passwords](https://developer.wordpress.org/advanced-administration/security/application-passwords/), [users](https://developer.wordpress.org/rest-api/reference/users/), [plugins](https://developer.wordpress.org/rest-api/reference/plugins/), [`pre_user_query`](https://developer.wordpress.org/reference/hooks/pre_user_query/), [sessions](https://developer.wordpress.org/reference/classes/wp_session_tokens/).
