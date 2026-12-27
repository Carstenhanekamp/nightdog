---
status: accepted
date: 2026-12-27
---

# 0123 Content in files is saved as a pull request

**Decision.** Markdown and MDX in the repository are edited on Content. A save goes to a branch and a draft pull request from a separate worktree; the user's working folder is not touched.

**Why.** Files go live by a merge, and that stays a click of the user (AGENTS.md section 9). The working folder is often in use by the user's agent.

**Alternatives.** Writing in the working folder: mixes with the agent's changes. A commit on the base branch: goes live without a click.

**Note.** The project's local Git hooks do not run on this commit: the worktree has no files or packages, so most would fail. The checks on the pull request do run. A project that scans for secrets only in a local hook misses that scan here.
