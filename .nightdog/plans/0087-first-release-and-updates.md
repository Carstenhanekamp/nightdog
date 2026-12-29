---
status: approved
step: test (part B)
branch: claude/updates-in-app
---

# Plan 0087: A first release, and updates in the app

## Goal

Someone who does not write code installs Nightdog without a terminal, and stays up to date with one click. Today there is no release: you build from source with Node, pnpm, Rust and the system's build tools, and updating is `git pull` and building again. This is step 2 of the release track in `docs/roadmap.md`, plus the updater.

## What the user sees

1. **Download**: one file per system on GitHub Releases, with three lines of instructions above it.
2. **First start**: macOS and Windows warn once, because the app is not signed by a known developer. The instructions say what to click. After that it opens like any other app.
3. **A new version**: a dot on the Settings gear. *Settings › About* says *Version 0.2.0 is available*, with *What's new* and *Update and restart*. Nothing is downloaded or installed before that click.
4. **Looking yourself**: *Check for updates* in About, and *Check for Updates…* in the Nightdog menu on macOS.

## Part A: the release (first pull request)

1. **One version number.** `apps/desktop/package.json` holds it; `tauri.conf.json` points to that file. The MCP server reports the same number instead of the fixed `0.0.0` (`packages/mcp/src/index.ts`). `version` in `packages/protocol` is the version of the API and stays as it is. It starts at `0.1.0`.
2. **macOS signature without an account.** `signingIdentity: "-"` in `tauri.conf.json`, plus an entitlements file with one line, `com.apple.security.cs.allow-jit`. `minimumSystemVersion` becomes 12.0: that is what the esbuild binary inside needs.
3. **Tools from the user's own shell.** An app opened from Finder does not get the PATH of the terminal, so `pnpm` and `node` from nvm, fnm or Volta are not found, and *Start dev server*, checks and package updates fail. One function in `packages/adapters` asks the login shell once (`$SHELL -ilc`, 3 seconds at most, no input) and adds what it finds to the PATH of the sidecar. No answer: the PATH of today. It replaces the shortcuts in `devserver.ts` and `scripts.ts`; `packages.ts` and `findBin` get it for free. macOS and Linux only. `nightdog mcp` uses it too, but only when a tool starts something, so connecting stays fast.
4. **The workflow** `.github/workflows/release.yml`, started by a tag `v*`: guard, typecheck and tests, then `pnpm tauri build` on macOS (Apple Silicon), Windows (x64) and Linux (x64). It makes a **draft** release with `gh`; publishing is a click by the maintainer. Not `tauri-action`, as planned first: that uploads before the app is checked, and it would be code of others with our update key (decision 0131).
   Formats: `.dmg`, the NSIS `-setup.exe` and `.AppImage`. One per system, so nobody has to choose, and the updater handles all three.
5. **Installers are tested before the tag.** The same workflow with *Run workflow*, or on a pull request that touches the packaging, builds them without making a release. `check-app.mjs` starts the sidecar of the finished app.
6. **Docs**: `docs/install.md` (download, first start per system, update, remove, where the data is), linked from the README. With the first public release the README starts with *Download*, and `SECURITY.md` names the latest release as the supported one.

## Part B: updates in the app (second pull request)

1. **Plugins**: `tauri-plugin-updater` and `tauri-plugin-process` (Rust and JS, MIT or Apache-2.0), with `updater:default` and `process:allow-restart` for the main window only.
2. **Where it looks**: `latest.json` on the latest GitHub release. The workflow makes it from the version and the signatures. GitHub does not count a *prerelease* as the latest, so releases are normal ones and *pre-alpha* stays in the title and text.
3. **The update key.** Tauri refuses an update that is not signed with our key; this is separate from Apple and Windows signing. The public half goes in `tauri.conf.json`. Changed while building: no `createUpdaterArtifacts` and no `tauri.release.conf.json`. The workflow signs in a job of its own after the build, so the key is never in a step that compiles dependencies, and contributors never need it. `apps/desktop/scripts/update-feed.mjs` makes `latest.json` and refuses a signature that the public key does not accept.
4. **When it looks**: at start and once a day while the app is open, and on a click. A switch *Check for updates automatically* in About, on by default. It fetches one public file from GitHub and sends nothing about the user or the project. Never in `pnpm tauri dev`.
5. **States in About**: looking, up to date, available, downloading with a percentage, failed with *Try again*. An automatic check that fails says nothing; a check on a click does.
6. **Before restarting**: when Nightdog itself is running something (a scan, a clone, a dev server), the button first says what will stop.
7. **Windows holds the file.** Claude Code keeps `nightdog.exe` open while its MCP server runs, and Windows cannot replace a file in use. An NSIS hook stops `nightdog.exe` before copying. An open chat then loses the Nightdog tools until a new session; the dialog says so, on Windows only.
8. **Docs**: `docs/screens/settings.md`, `docs/menu.md`, `docs/install.md`.

## Files

- Part A: `apps/desktop/package.json`, `src-tauri/tauri.conf.json`, `src-tauri/entitlements.plist` (new), `apps/desktop/scripts/check-app.mjs` (new), `packages/adapters/src/scripts.ts` with its test, `apps/desktop/sidecar/devserver.ts`, `main.ts`, `packages/mcp/src/index.ts`, `clients.ts`, `packages.ts`, `.github/workflows/release.yml` (new), `docs/install.md` (new), `README.md`
- Part B: `src-tauri/Cargo.toml`, `src/main.rs`, `src/menu.rs`, `capabilities/default.json`, `windows/hooks.nsh` (new), `apps/desktop/scripts/update-feed.mjs` (new) with its test, `.github/workflows/release.yml`, `apps/desktop/src/updates.ts` (new) with its test, `Settings.tsx`, `appSettings.ts`, `menu.ts`, `App.tsx`, `packages/ui/src/Sidebar.tsx`

No change to the data model.

## The look of the installers

Asked for by the maintainer on 2026-12-29, after seeing the real pages: NSIS with its pictures from the nineties, and a Mac window without a layout. No template of our own, because we would have to follow Tauri's with every version; `windows/hooks.nsh`, `windows/English.nsh` and `tauri.conf.json` reach far enough.

- **Windows:** our icon, a dark side with the dog's head (`windows/sidebar.svg`), Segoe UI, short texts, and no page that only says *Completed*.
- **Windows, over an older version:** Tauri advises to remove the old version first, and then asks about deleting data. Now *Install over the version you have* is chosen, because that is what somebody who updates by hand wants.
- **Mac:** Nightdog on the left, an arrow, Applications on the right (`macos/dmg.svg`). Tauri leaves out the layout when `CI` is set, so the workflow sets `TAURI_BUNDLER_DMG_IGNORE_CI` and checks that the layout is there.

## MCP

No new tool. Installing an update is the user's click, not an agent's.

## Board

*Instellingen* has an *Updates* section. It becomes rows in *About* instead: a version, a button and a switch do not fill a section.

## What the maintainer does

Only the maintainer can do these, once, before part B is merged:

1. Make the key: `pnpm tauri signer generate -w <a path outside the repository>`.
2. Keep the key and its password in a password manager. **When it is lost, people who have the app never get an update again** and must download by hand.
3. Make a GitHub environment `release`, limited to tags `v*`, and put `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in it as secrets. Other workflows and pull requests cannot read them there.

## Order of releases

The first public release has the updater in it, so nobody gets stuck on a version that cannot update. So part A ends with test installers only, `0.1.0` comes out after part B, and a small `0.1.1` right after it is the first real test of an update.

## Tried on 2026-12-28

On an Apple Silicon Mac with macOS 26.5:

- `pnpm tauri build` makes a working `.dmg` of 49 MB, but the signature of the app is not valid.
- With `signingIdentity: "-"` the signature is valid, but the sidecar crashes at once (exit 133): Tauri turns on the hardened runtime, and Node may then not use JIT. With only `allow-jit` it answers again. Apple's notarisation needs the hardened runtime as well, so this stays right later.
- With the PATH of an app from Finder plus the two Homebrew folders, `pnpm` from nvm is not found. Asking the login shell finds it, in 0.7 seconds.

On the same Mac, part B, with a throwaway key, a local `latest.json` and two builds under another app id:

- `0.1.0` updated itself to `0.1.1` and restarted. The signature of the app was valid afterwards, and an MCP server that was open during the update kept answering.
- With one byte of the update changed, it was refused and `0.1.0` stayed.

## To try first

- The `.dmg` downloaded with a browser on a Mac that never had Nightdog: exactly which warning, and whether *Open Anyway* is enough
- The three installers on a clean system, Windows with SmartScreen and Linux with and without FUSE
- Whether the keychain asks again after an update. Expected on macOS: the signature changes with every build (`secret.rs`)
- An update on Windows while Claude Code has the MCP server open

## Done when

- [ ] On a clean Mac, Windows PC and Linux desktop: from the download page to an open project without a terminal
- [x] *Start dev server* works in the installed app with `pnpm` from nvm
- [ ] About, the MCP server and the file name show the same version
- [ ] `0.1.0` updates itself to `0.1.1` on the three systems, and settings, recent projects and keys are still there
- [x] A changed update file is refused
- [x] Tests: PATH from the shell (found, no answer, noise in the output), and the update states
- [x] CI: a release build starts the sidecar from the finished app and gets an answer, so a signing problem cannot ship
- [ ] Docs updated; guard, typecheck and tests green

## Decisions

0131 (installers without a certificate) and 0132 (looking for updates is on by default).

## Out of scope

- Apple notarisation and Windows signing: step 3 of the release track
- Intel Macs: the sidecar is built on the machine it is for, so this needs a second macOS runner. Add it when someone asks.
- `.deb`, `.rpm`, Homebrew, winget, app stores
- A beta channel, going back to an older version, installing without a click
- The Node version a project asks for in `.nvmrc`: the shell's default is used
- The download button on the website: not in this repository
