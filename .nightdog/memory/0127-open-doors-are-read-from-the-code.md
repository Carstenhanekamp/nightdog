---
status: accepted
date: 2026-12-28
---

# 0127 Open doors are read from the code, and only tried on the user's own site

**Decision.** Nightdog finds an open database, an unchecked route or a public secret by reading the code (plan 0084). Trying one for real is a later step: on a click, only on the project's own site, only reading, and never keeping what comes back.

**Why.** The code says where the door is, and reading it harms nobody. Trying a door on any address someone types would mean fetching other people's data, and the answer would tell a stranger where to go in.

**Alternatives.** Trying it from a server for any address: easy to misuse, and possibly against the law. Never trying it: then a table that was closed in Supabase itself, and not in a migration, stays on the list as open.

**Consequence.** An issue says what was not checked: the real database, and protection outside the code. A rule that would be wrong too often is left out, and the agent's review gets the question instead (does this row belong to the user who asks?).
