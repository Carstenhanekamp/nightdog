---
status: accepted
date: 2026-12-28
---

# 0131 Installers without an Apple or Windows certificate

**Decision.** The first releases are signed ad hoc on macOS and not at all on Windows (plan 0087). There is one file per system: `.dmg` for Apple Silicon, NSIS for Windows, AppImage for Linux. Our own workflow builds them and makes a draft release with `gh`; the maintainer publishes it.

**Why.** It costs nothing, and the warning at the first start is acceptable for a pre-alpha. The Apple Developer Program (99 dollars a year) comes before a wider launch: it takes away the warning and probably the keychain question after every update.

**What to know.** Tauri signs with the hardened runtime. Node in the sidecar then crashes at once, without an error in the build, unless `entitlements.plist` allows JIT. Notarisation needs the hardened runtime too, so the file stays. `check-app.mjs` starts the sidecar of every finished build, so this cannot ship unseen.

**Alternatives.** `tauri-action`: less to write, but it uploads before we can check the app, and it would be code of others that gets the update key later. No hardened runtime: works now, but not with notarisation. An Intel Mac build: a second macOS runner, when someone asks for it.
