# Security

Every security finding of the project on one screen: leaked secrets, vulnerable dependencies and code issues. The scanners are free, run on this computer and need no account; no code leaves the computer. A separate check tries the open doors on your own live site.

## The screen

- **Key figures**: open findings per severity (critical, high, medium, low) and how many were resolved since the run before.
- **Issues**: worst first, with the place (file and line, package, commit), severity, source and status. *Open* shows what still needs work; *All* also shows false positives and what the last run no longer found (*Resolved*). An empty list says whether everything was checked. *Explain* opens the same finding on Issues, in plain words.
- **Copy for your agent** copies the finding, its place and the fix as a line for your agent (see [Tasks](../tasks.md)); the row then shows the state of the task, as on Issues. With more than one, the button in the top bar (*Copy 12 problems for your agent*) opens a window with the worst 20 findings that no agent has yet. Known leaks in packages have no button of their own: *Update packages* copies them together. For a leaked key your agent cleans the code and names the key under *Before the deploy*; you revoke it yourself.
- **Detail**: the rule, the description, the fix (for example the version to update to) and *Ignore as false positive*.
- **The three scans**: one card per question: leaked keys, unsafe code, packages with known leaks. Each has its last run, what it found, and its own *Scan* or *Try again* with the reason when it failed. *Install and scan* installs what is missing: Nightdog downloads it into its own tools folder (Gitleaks and OSV-Scanner from their GitHub releases, checked against a fixed SHA-256; Semgrep CE with pip into a private Python environment, which needs Python 3.10 or newer). A scanner you installed yourself is used first. *Show the three tools* names them.
- **Partly checked**: a scan worked but could not read everything, for example a file that took too long. The card says what was left out. What was not read is never called clean or resolved.
- **Not fully checked**: shows as long as a scan failed or never ran, with how many of the three worked. A scan that fails keeps the findings of the last good one.
- **Scan again** (*Scan* the first time) runs every installed scanner side by side; it can take a few minutes. You can open other pages meanwhile: the sidebar shows which scanners still run, and each card says *Running* until it is done.
- **Reviews by AI tools**: *Copy* copies a read-only request for your agent; Nightdog starts no AI itself (decision 0108). *Claude /security-review* is the same task as the second look on the Checks tab of Issues. The Cloudflare skill and Aikido need that skill or login in your own agent. The result shows when the agent has reported it.
- Once you have scanned, OSV-Scanner runs again by itself when a lockfile changes, for example after an update or a pull (decision 0075). The scanners you have used run once more when the merge of a task's pull request has reached your folder. Otherwise they only run on a click.

## Sources

| Source | What | How |
|---|---|---|
| Semgrep CE | code | `p/default` and Nightdog's own rules for Next.js (`packages/adapters/src/semgrepRules.ts`); ERROR is high, WARNING medium, INFO low. Without a connection only Nightdog's rules run, and the card says so |
| Gitleaks | secrets in the Git history, and in files that are not committed yet | `gitleaks detect` and `gitleaks dir`, both with `--redact`; every leak is critical, and the secret itself never reaches Nightdog. Files that Git ignores, such as `.env.local`, are left out |
| OSV-Scanner | dependencies | lockfiles; the advisory's severity, else its CVSS score. Malware is always critical; a leak in a package used only for development counts one level lower |
| Live site | your own site | see [Your live site](#your-live-site) |
| Who has access | accounts, plugins and sign-ins of your own WordPress site | see [Who has access](#who-has-access) |
| Seen from outside | what your live site shows to everyone, compared with what you confirmed | see [Seen from outside](#seen-from-outside) |
| Claude /security-review, Cloudflare security-audit, Aikido | logic errors scanners miss | the AI tool reports through `nightdog_report_security_findings`; each report replaces the previous one |

OSV-Scanner asks osv.dev about the package names and versions in your lockfiles; Semgrep downloads its rules. Neither sends code.

A finding keeps its status when code above it moves: keys use the rule, the file and the nth hit, not the line.

On the Issues page critical and high count as errors, medium and low as warnings (decision 0014).

Risks in the Payload config itself (write access for everyone, a secret in the code) are not a scan: they are read from the code and listed on the Issues page under Database. See [Issues](issues.md#payload). The same goes for Supabase tables that anyone can change: see [Supabase](issues.md#supabase). Routes without a sign-in check or a limit, and secrets with a public name, are there too: see [Routes, server actions and keys](issues.md#routes-server-actions-and-keys).

## Your live site

The card *Your live site* asks your site what any visitor can ask (plan 0090, decision 0135). It works on your own site only:

1. Add your domain on [Domains](domains.md), or the production address on Hosting. There is no field for another address.
2. Click *Add proof file*. Nightdog makes a random code, keeps it in the keychain of this computer and writes its hash to `public/.well-known/nightdog.txt` (or `static/`). Commit and deploy that file. The address is part of the hash, so each address has its own line; after you add a domain, click it again.
3. Click *Check*. Nightdog asks for the proof file first. Without your line on the live site it stops there.

A colleague clicks *Add proof file* too; each project folder on each computer has its own line, so a moved folder needs a new one. Someone who copies the repo has the hash, not the code, so they cannot start the check. And when they put their copy online, your line does not count for their address, so you cannot check their site either.

**Supabase** is another address, so it needs its own proof: in your Supabase project, make a public storage bucket named `nightdog` and upload the same `nightdog.txt`. The card says so when your project uses Supabase. Without it Nightdog asks your Supabase project for that file and nothing else, and the card says that the tables were not tried.

**Let your agent do it.** After *Add proof file*, click *Copy for your agent*, type `/mcp__nightdog__live-setup`, or ask: "Can you get my live site and Supabase ready to test with Nightdog?" Your agent commits the file, makes the bucket and uploads the file with the access to Supabase it already has, and looks whether both are online. It asks before it changes your Supabase project. Four things stay yours: *Add proof file*, saying yes to the Supabase project, the deploy, and *Check*. Nightdog gives the agent no code and no key.

| Part | What it looks for |
|---|---|
| Files | `.env`, `.git`, database dumps and source maps that anyone can download |
| Scripts | secret keys in the JavaScript of your site |
| Headers and cookies | missing protection headers, cookies that scripts can read, other sites that may ask with your visitor's cookies |
| API routes | admin routes that answer without signing in, and answers with personal fields. Only routes whose code changes nothing |
| Payload | collections anyone can read with personal fields, and a first admin that still has to be made |
| Supabase | tables that are open on the live site while your migrations close them, or that hold personal columns; accounts without a confirmed address |
| Sign-in pages | admin pages that open without signing in, and database tools anyone can reach |
| Sign-in limit | ten tries per sign-in address, five addresses at most, with an account that does not exist. Only when you switch it on in the window |

It sends `GET` and `HEAD`, at most 200 times in all; the sign-in tries are the only `POST`. It leaves out every route that has a parameter in its address or seems to change something, and says how many were tried. Nightdog reads that from the code in your folder, not from what is online, so deploy first: a route you made safe only here still runs its old code there. Code that runs on every visit, such as a visitor log, runs for these requests too. Answers are looked at in memory and not kept: a finding has the address and the names of fields, never their content. Your site can refuse this computer for a while after the sign-in tries.

Not checked: whether a stranger can *change* data (that cannot be tried without changing it), whether one user can see what belongs to another, database functions, and Supabase on your own domain. A site with a `basePath`, or an app in a subfolder of the repo, cannot be checked yet. *Nothing found* is about what was tried, not a promise that the site is safe.

## Who has access

Shows who and what can change your live WordPress site, and what changed since you last confirmed it. It is there for a project without Next.js code, such as a site you added with *Live site* in *Add project*. It looks only when you click *Check*.

**Connect it once:**

1. *Connect*, then *Save…*: Nightdog makes a small plugin for this site and this computer, as a zip.
2. *Open WordPress*: choose the zip, then *Install Now* and *Activate*.
3. *Check*: Nightdog lists every account with more rights than a visitor, every plugin, and the networks from which administrators are signed in now. You confirm each one once. An account you do not know was there before you connected, so look well.

**After that** the card shows only what is different:

| Level | What |
|---|---|
| Critical | a new administrator, an account that got more rights, an account hidden from the list in WordPress, a new application password of an administrator, a security plugin that was switched off, a site that no longer gives the list after it did, or a sign-in from a new network together with a new account or plugin |
| Warning | a new plugin, a plugin that was switched on, a new account with extra rights, other rights of a known account or of its role, a plugin that got another name, an administrator that is gone, a sign-in of an administrator from a new network |
| Not shown | a new version of a plugin, a plugin that is off or gone and did not guard the site |

*This was me* confirms that one change, exactly as you see it. There is no button for all of them. They show on Issues too, but cannot be ignored there or in `.nightdog/ignored.json`, and an AI tool can read them but not confirm them.

**Not checked** comes with the reason: the site could not be reached, a firewall or another plugin stopped the question, or the site is a network of sites (multisite). That never counts as good. **No sign of life** is the same after the site gave the list before: the site answers, but without it. An intruder can cause that, so it is critical. Check once more first; a site that is busy can do it too.

A site that is taken out of the project stays on the card until you choose *Disconnect*.

**The plugin** only reads. It answers one address, over https, with the right key; it stores nothing, changes nothing and calls no other server. Only a hash of the key is in it. Mail addresses, passwords and sessions do not leave the site: Nightdog gets the domain of an address and a keyed hash. It does not update itself. When Nightdog has a newer one, the card says *Update plugin*. To stop, choose *Disconnect* and delete the plugin in WordPress.

**It does not see** someone who signs in with the stolen password of a real administrator from a known network, an account that is made and removed between two checks, or changed files, such as a plugin that was replaced by another one with the same name and version. Someone who controls the whole site can also change the plugin so that it lies.

## Seen from outside

Shows what changed on the outside of your live site: pages that someone added, code from another address, visitors who are sent away. It works for every site, needs nothing installed, and looks only when you click *Check*.

Nightdog reads the sitemap, or the links on the home page when there is none, and keeps every address. It reads at most 120 pages each time: first what is still open, then new addresses, then the rest in turn. On a large site the card says *Partly checked* until all of it was read once.

| Level | What |
|---|---|
| Critical | words of gambling or pharmacy spam on a page or in its address, also when hidden; a home page that sends visitors to another site; a page that shows a search engine something else |
| Warning | code or a frame from a new address, pages in a new language, another page that sends visitors to another site, a new proof of ownership for Google (a tag on the home page or a TXT record) |
| Not shown | a new page in a language the site already has, a page that is gone |

A warning that comes together with something critical counts as critical. At the first look you confirm the addresses that give code, the languages other than that of the home page, and the proofs for Google. After that *This was me* works as above: one change at a time, never through `ignored.json` or an AI tool.

**As a search engine:** spam is often shown to Google only. With the proof file of [Your live site](#your-live-site) online, Nightdog also reads the home page and up to 14 other pages with the name of Google's crawler, and compares. Without it, the card says so.

**It does not see** pages that are in no sitemap and not linked from the home page, pages shown only to Google's own network addresses, code that a script adds later, or a changed script at a known address. The language is what the page says it is, or its script, so an Indonesian page that calls itself Dutch is only found by its words. A site about gambling or medicines has to confirm its own pages. The TXT record is read for the address itself, not for the domain above a subdomain.

## A branch

The *Branch* card, on this page and on Issues, compares a branch with your base branch (plan 0070, step 6). Choose a branch and click *Scan branch*: Nightdog makes clean copies of the branch and of the base in its cache folder, runs the installed scanners (Semgrep, Gitleaks, OSV-Scanner) on both, and removes the copies. Rows say *New on this branch* or *Fixed on this branch*; what both have is only counted. It uses what was fetched last when GitHub cannot be reached, and says *newer commits* when the branch moved after the scan. A scanner that fails on either copy is named and left out, so it never calls everything new. Your own folder is never touched by a scan; *Switch to branch* does put it on that branch (see [Switch branch](git.md#switch-branch)). Code issues from the index are not compared yet: they follow your folder's branch.

## After a switch

Each scan keeps the branch it ran on. When your folder is on another branch now, the top bar, the scan and the Checks tab of Issues say so (*Scanned on main*), until you scan again. A finding that is gone counts as *resolved* only when the new branch goes on from the work that was scanned before; on a branch beside it, the finding is only not there. A scan during which the folder went to another branch is not used.

## Where it is stored

- The last run per source: Nightdog's cache folder, on this computer only.
- Who has access and Seen from outside: what you confirmed, the last look and 12 months of history are in Nightdog's own data folder, signed with the key of the site. A file that something else changed counts for nothing. The key is in the keychain of this computer. *Disconnect* or *Forget* removes all of it.
- False positives: `.nightdog/ignored.json`, shared through Git, the same list the Issues page uses.

## Not yet

Ticket fields and GitHub Issues sync, and a scan after every commit.

## MCP

- `nightdog_list_security_issues`: counts per severity, then one line per open finding; `scan: true` runs the scanners first. A scan of another branch than the folder is on says so. Findings of the live check are listed too, but no AI tool can start that check. The same goes for *Who has access* and *Seen from outside*. `live` gives the steps to get the site and Supabase ready for it, and changes nothing itself. `branch` gives what is new and what is fixed on that branch compared with the base branch; it scans when the branch has a newer commit than the last scan, or with `scan`.
- `nightdog_report_security_findings`: for AI audits and Aikido.
