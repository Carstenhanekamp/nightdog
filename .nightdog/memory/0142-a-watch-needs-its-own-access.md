---
status: accepted
date: 2026-12-31
---

# 0142 A watch needs its own access, and a schedule needs a yes

**Decision.** Nightdog reads the accounts of a live site (plan 0096) only through a way in that the owner made for it and that can do nothing else. For WordPress that is a small plugin that only reads, with its own key per site. For a database it is a role that may call one function. Making that way in is the proof that the site is theirs. The first look, and switching on a schedule, are clicks by the user per site; after that the same reading checks may repeat without a click. An AI tool can start, approve or switch off none of it. This changes decision 0135 for reading only: the live check with its tries still needs the proof file and a click.

**Why.** A break-in that nobody sees costs the most: an unknown administrator stayed 146 days on the site behind plan 0096. A check that needs a click each time does not find that. A login that can do more than read would make Nightdog itself the way in. What the user approved is compared, not what was there last time, so a change stays open until someone looks at it.

**Alternatives.** A WordPress application password: it has all rights of its user. A role from the Neon console or an API key of the host: can change or delete everything. The proof file of the live check: shows that someone can put a file on the site, but gives no way to read accounts.

**Consequence.** The user installs something once per site. An attacker who is administrator can switch the plugin off, which counts as an alert, or make it lie, which Nightdog does not see. A plugin runs with all rights of the site, so ours stays one small file without any input but the key. A schedule needs something that is always on, so in this repo a check starts on a click.
