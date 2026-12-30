# Security

Every security finding of the project on one screen: leaked secrets, vulnerable dependencies and code issues. The scanners are free, run on this computer and need no account; no code leaves the computer.

## The screen

- **Key figures**: open findings per severity (critical, high, medium, low) and how many were resolved since the run before.
- **Issues**: worst first, with the place (file and line, package, commit), severity, source and status. *Open* shows what still needs work; *All* also shows false positives and what the last run no longer found (*Resolved*). An empty list says whether everything was checked. *Explain* opens the same finding on Issues, in plain words.
- **Copy for your agent** copies the finding, its place and the fix as a line for your agent (see [Tasks](../tasks.md)); the row then shows the state of the task, as on Issues. With more than one, the button in the top bar (*Copy 12 problems for your agent*) opens a window with the worst 20 findings that no agent has yet. Known leaks in packages have no button of their own: *Update packages* copies them together. For a leaked key your agent cleans the code and names the key under *Before the deploy*; you revoke it yourself.
- **Detail**: the rule, the description, the fix (for example the version to update to) and *Ignore as false positive*.
- **The three scans**: one card per question: leaked keys, unsafe code, packages with known leaks. Each has its last run, what it found, and its own *Scan* or *Try again* with the reason when it failed. *Install and scan* installs what is missing: Nightdog downloads it into its own tools folder (Gitleaks and OSV-Scanner from their GitHub releases, checked against a fixed SHA-256; Semgrep CE with pip into a private Python environment, which needs Python 3.10 or newer). A scanner you installed yourself is used first. *Show the three tools* names them.
- **Not fully checked**: shows as long as a scan failed or never ran, with how many of the three worked. A scan that fails keeps the findings of the last good one.
- **Scan again** (*Scan* the first time) runs every installed scanner side by side; it can take a few minutes. You can open other pages meanwhile: the sidebar shows which scanners still run, and each card says *Running* until it is done.
- **Reviews by AI tools**: *Copy* copies a read-only request for your agent; Nightdog starts no AI itself (decision 0108). *Claude /security-review* is the same task as the second look on the Checks tab of Issues. The Cloudflare skill and Aikido need that skill or login in your own agent. The result shows when the agent has reported it.
- Once you have scanned, OSV-Scanner runs again by itself when a lockfile changes, for example after an update or a pull (decision 0075). The scanners you have used run once more when the merge of a task's pull request has reached your folder. Otherwise they only run on a click.

## Sources

| Source | What | How |
|---|---|---|
| Semgrep CE | code | `semgrep scan --config p/default --metrics=off`; ERROR is high, WARNING medium, INFO low |
| Gitleaks | secrets in the Git history | `gitleaks detect --redact`; every leak is critical, and the secret itself never reaches Nightdog |
| OSV-Scanner | dependencies | lockfiles; the advisory's severity, else its CVSS score |
| Claude /security-review, Cloudflare security-audit, Aikido | logic errors scanners miss | the AI tool reports through `nightdog_report_security_findings`; each report replaces the previous one |

OSV-Scanner asks osv.dev about the package names and versions in your lockfiles; Semgrep downloads its rules. Neither sends code.

A finding keeps its status when code above it moves: keys use the rule, the file and the nth hit, not the line.

On the Issues page critical and high count as errors, medium and low as warnings (decision 0014).

Risks in the Payload config itself (write access for everyone, a secret in the code) are not a scan: they are read from the code and listed on the Issues page under Database. See [Issues](issues.md#payload). The same goes for Supabase tables that anyone can change: see [Supabase](issues.md#supabase). Routes without a sign-in check or a limit, and secrets with a public name, are there too: see [Routes, server actions and keys](issues.md#routes-server-actions-and-keys).

## A branch

The *Branch* card, on this page and on Issues, compares a branch with your base branch (plan 0070, step 6). Choose a branch and click *Scan branch*: Nightdog makes clean copies of the branch and of the base in its cache folder, runs the installed scanners (Semgrep, Gitleaks, OSV-Scanner) on both, and removes the copies. Rows say *New on this branch* or *Fixed on this branch*; what both have is only counted. It uses what was fetched last when GitHub cannot be reached, and says *newer commits* when the branch moved after the scan. A scanner that fails on either copy is named and left out, so it never calls everything new. Your own folder is never touched by a scan; *Switch to branch* does put it on that branch (see [Switch branch](git.md#switch-branch)). Code issues from the index are not compared yet: they follow your folder's branch.

## After a switch

Each scan keeps the branch it ran on. When your folder is on another branch now, the top bar, the scan and the Checks tab of Issues say so (*Scanned on main*), until you scan again. A finding that is gone counts as *resolved* only when the new branch goes on from the work that was scanned before; on a branch beside it, the finding is only not there. A scan during which the folder went to another branch is not used.

## Where it is stored

- The last run per source: Nightdog's cache folder, on this computer only.
- False positives: `.nightdog/ignored.json`, shared through Git, the same list the Issues page uses.

## Not yet

Ticket fields and GitHub Issues sync, a scan after every commit, and Gitleaks on files that are not committed yet.

## MCP

- `nightdog_list_security_issues`: counts per severity, then one line per open finding; `scan: true` runs the scanners first. A scan of another branch than the folder is on says so. `branch` gives what is new and what is fixed on that branch compared with the base branch; it scans when the branch has a newer commit than the last scan, or with `scan`.
- `nightdog_report_security_findings`: for AI audits and Aikido.
