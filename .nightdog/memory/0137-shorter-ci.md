---
status: accepted
date: 2026-12-30
---

# 0137 CI tests on Linux and Windows, macOS only for a release

**Decision.** A pull request runs the tests on Linux and Windows. The app in Rust is only compiled when its files or the way it is built change. Main runs on Linux. macOS runs for a release and by hand (*Run workflow*). A hook runs the checks before `git push`. This replaces decision 0074.

**Why.** Of the 64 failed runs in December 2026, 34 had no macOS machine and nothing else. The compile step never failed. Windows found real problems that a Mac does not show (plan 0092).

**Alternatives.** `paths` on the workflow: a required check that does not run blocks the pull request. No Windows on pull requests: saves two minutes and finds its problems after the merge. No required checks: then nothing stops a broken main.

**Consequence.** A problem that only macOS has shows on the Mac of the maintainer or at a release. A pull request that changes Rust compiles on Windows without a cache of main, so its first run is slower.
