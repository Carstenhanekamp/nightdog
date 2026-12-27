---
status: accepted
date: 2026-12-27
---

# 0117 A line of code that may hold a secret is not shown, nor the values just below it

**Decision.** Every line of code Rigora shows, in the app and in the chat, is looked at by itself. A line with a name for a secret, a known kind of key or a long random text is replaced by "Not shown here". So is a value in the three lines below such a name, and what is open after it (a bracket, a text, a block). Files for keys, such as `.env`, are never read for this.

**Why.** The rule per issue (`hidesCode`) was not enough: the line next to a harmless issue can hold the password. Text in a chat goes to an AI provider.

**Alternatives.** Only known kinds of keys: misses the ordinary password. A full parser per language: much more code, and still a guess.

**Consequence.** About three in a hundred ordinary lines are hidden too. A password in the middle of ordinary text can be missed; `docs/tasks.md` says so.
