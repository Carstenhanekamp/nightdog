# Git and environments

Which branches exist, what happened on each one (the last two weeks by default), who made each commit, and whether CI passed, in one place.

## The screen

- **Top bar**: the remote, whether the default branch is protected, and why GitHub data is missing when it is. *Get latest* runs `git fetch --prune`, brings the new commits into your folder when it is on the default branch (as *Update folder* does, decision 0130), and reads everything again. When your folder cannot follow safely, it stays as it is and the page says why; on another branch it is left alone. *New branch* asks for a name and runs `git switch -c <name> <default branch>`: the branch starts from the default branch and you are on it at once. Uncommitted changes go along; git refuses when they, or an ignored file such as `.env.local`, would be overwritten. Nothing is pushed.
- **Where your work is**: three cards. *Your folder*: its branch and commit, how many commits it is behind GitHub, and *Update folder*, which only adds those commits (see [Tasks](../tasks.md#the-page-of-a-fix)). *Switch branch* puts the folder on another branch (see [Switch branch](#switch-branch)). *main on GitHub*: the newest commit and the pull request it came from. *Production*: the commit your host reported as live, *Going live* while it builds, *Older version* or *Failed* when main is further than the site, and *Open site*. A host that does not report to GitHub cannot be read, and the card says so.
- **Environments**: *Staging* shows when a `staging` branch exists, with how far it is ahead. When Hosting knows the environment, the card shows its host and the state of the last deploy instead of CI; *Previews* shows when the project has preview deploys.
- **Branch graph**: one lane per branch with commits in the chosen period (*14 days*, *3 months* or *All*, which stops at the newest 2000 commits), oldest left, opened at the newest. A branch without commits of its own in that period whose work is already on the default branch still gets a row, marked *merged* or *same as main*. Rows that come from GitHub say *only on GitHub* or *GitHub version*. Your commits are filled, commits by Claude Code are rings, and the newest commit of a branch has a ring in its CI colour. A merged branch keeps its own lane and curves back into the default branch. The newest commit of the default branch is labelled *Newest* (what is live is on the *Production* card), of `staging` *Staging*, and of a branch with a pull request *PR #n*. The eye next to a branch hides its lane; hidden lanes are listed under the graph (click one to show it again, or *Show all*). This is kept per project on this computer; the default branch and `staging` cannot be hidden. Hover a commit for a summary, click it for the details below the graph: the message, the body as *Explanation* (without co-author lines), and the changed files with lines added and removed. *View diff* opens what `git show` prints for that commit under it: the changed files and the patch against its first parent, read-only, cut at 1500 lines (and 500 characters a line) with a note saying how much is left out. *Copy for your agent* adds a task that asks Claude to review that commit for bugs and fix real ones the usual way; while Claude has it, the button shows the task's state.
- **Branches**: every branch (at most 30) with its last commit, CI, pull request and preview, and the same *merged* and GitHub marks. A number like *#42* opens the pull request; *#42 merged* also shows for a squash merge, which Git alone cannot see. *Preview* says *production* for the default branch and *staging* for `staging`; another branch gets *view*, which opens its newest preview deployment in the browser, or a dash when it has none.
- **Build failed**: when CI failed on a branch, a card under Branches shows the error lines of the newest failure (the same log view as on Issues, with *Full log*). *Copy for your agent* copies the same task as that branch's CI issue on Issues, so either screen shows that an agent has it.

The sidebar shows the number of branches whose CI failed.

## What Nightdog reads

| What | How |
|---|---|
| Branches and commits | The local repository with `git`, including the branches `origin` has (as of the last *Get latest*): a branch only on GitHub is added, and a local branch that is behind its GitHub copy shows that copy. The default branch is `base` in `.nightdog/config.json` when that branch exists, else the default branch the remote names now (asked with `git ls-remote` at most every 10 minutes, because the local `origin/HEAD` stays as it was at clone time), else `main` or `master`. Every screen that works from the default branch uses this one (plan 0070). It is compared with `origin/<default>` when that exists, so a merge on GitHub shows before you pull; commits you have not pushed yet stay on it. Git never waits for a password prompt: a fetch that needs one fails. |
| Lanes | Each branch takes its own first-parent chain until it meets a commit already on a lane or the head of another branch: the default branch first, then `staging`, then the longest chains (the older branch on a tie). Commits are placed by committer date, so a rebased commit sits after its parent. |
| Who | *Claude Code* when the message has a `Co-Authored-By: Claude` trailer or the Claude Code footer; *You* when the author email is your `user.email`; otherwise the author's name. |
| Pull requests and CI | The GitHub CLI (`gh pr list`, `gh run list`, `gh api`) with your own `gh` login. CI of a branch with a pull request comes from its checks, the latest run of each; the default branch and `staging` use their latest workflow run. GitHub answers are kept for a minute. |
| Previews | The newest 50 GitHub deployments, in one `gh api graphql` call (kept for a minute too). Vercel, Netlify and most hosts post one per deploy with its address. A branch gets the newest successful (or since replaced) non-production deployment of its head or of a commit on its lane, or one made for the branch by name; only `https` addresses. Hosts that only comment on the pull request, such as Coolify, show no link. |

Without `gh`, without a GitHub remote, or when you are not signed in to `gh`, the screen shows local Git only and says why in the top bar. Nightdog never pushes or merges on this screen; it changes your folder only when you click *New branch*, *Switch branch*, *Get latest* or *Update folder*. A fix is merged from [its own page](../tasks.md#the-page-of-a-fix), or on GitHub when your agent opened the pull request.

Not shown yet: previews from hosts that post no GitHub deployment, and more than one *Build failed* card (Issues lists every failed branch).

## Switch branch

Issues, Structure, Components and the pages you open show the branch your folder is on. *Switch branch* on *Your folder*, or *Switch to branch* on the *Branch* card of Issues and Security, puts it on another one: `main`, a branch of your own, or one that is only on GitHub. Nightdog gets the newest commits of that branch first; without a connection it uses what was fetched last. It only changes your folder, nothing on GitHub.

Before you switch, the window says what applies:

- **Changed files that are not committed** come along to the other branch, with their names (decision 0134).
- **An AI tool works on a task**: if it works in this folder, it goes on on the other branch. Nightdog only knows this from a tool that reports its task.
- **The dev server** stops when Nightdog started it, and starts again when you open a page. One you started yourself keeps running and shows the other branch.
- **Other packages**: after the switch you get the command to install them.

Nightdog does not switch, changes nothing and says why when:

- a file of your own is in the way: a changed file, a new one, or an ignored one such as `.env.local`;
- the branch is already open in another folder (a worktree);
- a merge or rebase is half done;
- your folder has commits that are on no branch (*New branch* refuses this too);
- the branch does not have the folder of your project.

When the branch also has commits of its own that are not on GitHub, or a file is in the way of the newest commits only, the switch works and the window says which commits are not in your folder.

## For AI tools

`nightdog_git` gives the same view in a few lines: the remote, the default branch, counts of branches, open pull requests and failing CI, then one line per branch with its last commit, who made it, CI, pull request and preview address. With `branch`, it gives that branch's pull request, its preview and its last 20 commits. With `branch` and `ci_log: true`, it gives the error lines of that branch's latest failed CI run and a link to it.
