---
status: accepted
date: 2026-12-28
---

# 0132 Looking for updates is on by default

**Decision.** The app looks for a new version at start and once a day, with a switch to turn it off (plan 0087, part B). Downloading and installing always need a click. The first public release already has the updater.

**Why.** In a pre-alpha an old version is the bigger problem, and nobody should be stuck on one that cannot update. The check fetches one public file from GitHub and sends nothing about the user or the project, so *telemetry is off* stays true.

**Alternatives.** Off by default: most people would never hear of a fix. Installing without a click: goes against "nothing without you".
