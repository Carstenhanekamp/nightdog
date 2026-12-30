---
status: accepted
date: 2026-12-30
---

# 0141 Licence texts come from what is installed

**Decision.** `build-sidecar.mjs` writes `licenses.txt` at every build and the app carries it: the texts of all npm packages for production, all Rust crates for that platform, esbuild, Tailwind and Node itself. *Settings › About* opens it. A package without a text gets its licence name and address.

**Why.** MIT, BSD and Apache-2.0 ask for their text with every copy. The installers of 0.1.0 did not have them.

**Alternatives.** `cargo-about` and an npm licence plugin: two more tools to install on every build machine for what `pnpm licenses` and `cargo metadata` already know. A file in the repository: behind after the first update of a package.

**Consequence.** The list is wider than what really ends up in the app, for example crates only used while building. About 1 MB of text.
