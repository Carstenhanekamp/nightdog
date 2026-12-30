---
status: accepted
date: 2026-12-30
---

# 0134 Switching branch takes changes along

**Decision.** *Switch branch* (plan 0089) names the files that are not committed and takes them along to the other branch. When one of them, or an ignored file such as `.env.local`, is in the way, nothing changes and Nightdog says which file. It never forces, stashes or throws away. *New branch* follows the same rule: until now Git could write over an ignored file there without a word.

**Why.** Git does the same, and the user sees the names first. Nightdog itself writes files that are not committed (*Ignore*, *Add to AGENTS.md*), so waiting for a clean folder would stop almost everyone.

**Alternatives.** Refuse until everything is committed: someone who does not know Git is stuck. Put the changes away in a stash: work seems to disappear.
