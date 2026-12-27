---
status: accepted
date: 2026-12-27
---

# 0116 A problem is only gone when Rigora looked for it again and it is not somewhere else

**Decision.** Per issue there are three answers: gone, still there, and cannot be checked here. The last one never counts as gone, in no text, number or colour. A problem that moved is still there: the file or the collection has another name, or a rule that let everyone change and create still lets everyone create. That last one counts as gone when the user ignored the open create, as for a public form.

**Why.** `rigora_check` counted everything that was not found as gone, also what it could not look at, and a rename gave a new key. The user then heard that a hole was closed while it was open.

**Alternatives.** Compare the code around the problem instead of the key: more exact, and much more code.

**Consequence.** A leaked key never gets a green tick: it stays in the Git history. Sometimes a solved problem shows as "cannot be checked here".
