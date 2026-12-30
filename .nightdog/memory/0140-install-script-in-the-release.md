---
status: accepted
date: 2026-12-30
---

# 0140 A shell script in the release installs Nightdog on a Mac

**Decision.** Every release from 0.1.1 has an `install.sh` that puts that version in Applications (plan 0094). The guide names it first; the `.dmg` stays. It is a shell script and not Node, against the rule in AGENTS.md: it runs on computers that may not have Node.

**Why.** macOS checks an app at the first start when it has the quarantine mark. A browser sets that mark, `curl` does not, so the two warnings and the trip to System Settings are gone. The script takes no mark away and changes no setting. Tried on macOS 27.3.1 with an app that Mac had never seen.

**What to know.** macOS does not check an app that comes in this way, so the guide says so. The checksum in the script comes from the same release: it finds a broken download, not someone who took over the account. `release.yml` runs the real script on every Mac build.

**Alternatives.** An Apple account (99 dollars a year): still the plan before a wider launch, decision 0131. Homebrew: its own list wants apps that pass the check of macOS, and a list of our own is one more thing to keep up. `npx`: needs Node and a package to publish. A script on the website: then the site can change what people install.
