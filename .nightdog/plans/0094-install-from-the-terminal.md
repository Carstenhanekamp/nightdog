---
status: approved
step: check
branch: claude/install-from-terminal
---

# Plan 0094: Install on a Mac with one line

## Goal

Someone with a terminal installs Nightdog on a Mac with one line and opens it at once, without the two macOS warnings:

```sh
curl -fsSL https://github.com/Carstenhanekamp/nightdog/releases/latest/download/install.sh | sh
```

## Why

With the `.dmg` the first start takes five steps: a warning, System Settings, *Open Anyway*, a second warning, a password. Only an Apple account (99 dollars a year, decision 0131) takes those away for a download in the browser. The people Nightdog is for have a terminal open already.

## Why this works

A browser marks what it downloads (`com.apple.quarantine`), and macOS checks a marked app at the first start. `curl` does not set that mark. The script removes no mark and changes no setting.

Tried on 2026-12-30, macOS 27.3.1, Apple Silicon: the 0.1.0 app, signed again so that this Mac had never seen it, fetched with `curl` and unpacked with `tar`. It had no quarantine mark and opened at once: app and sidecar ran, no warning. The same version from Safari gave both warnings on this Mac the day before.

Not tried: an older macOS, a Mac managed by a company, and the terminals of other apps.

## What the script does

1. Stops with a reason, and changes nothing, on anything but a Mac with Apple Silicon and macOS 12 or later (with a link to the other files), when `/Applications` cannot be written to, or when Nightdog is open (*Quit Nightdog first*).
2. Downloads `Nightdog_<version>_aarch64.app.tar.gz` of its own release to a temporary folder. This is the file the update button uses too.
3. Compares the SHA-256 with the one in the script, unpacks it, and checks the app with `codesign --verify`. A difference: it stops.
4. Puts the app in `/Applications`. A version that is there is moved aside first and put back when something fails; settings, projects and keys are elsewhere and stay.
5. Says where it is and opens it.

No `sudo`, no questions, nothing in the shell's settings. The whole script is one function that is called on the last line, so a download that breaks off runs nothing.

Running the line again installs the newest version. The update button keeps working: it is the same app in the same place.

## What it does not protect against

The checksum comes from the same release as the app. It catches a broken download, not someone who took over the GitHub account; the `.dmg` has the same limit. macOS does not check an app that comes in this way, so the guide says that plainly, and links to the script so that people can read it first. The `.dmg` stays, for who prefers it.

## Steps

1. `apps/desktop/scripts/install.sh`, with places for the version and the checksum. `/bin/sh`, only what macOS has.
2. `install-script.mjs` fills them in, for the draft release and for the test in the Mac build. (Not `update-feed.mjs`: that needs the signatures, which the Mac build does not have.)
3. `release.yml`: the Mac build installs its own app with the script, and checks that the app is there, starts and has no quarantine mark. Tests for the ways it stops.
4. `docs/install.md`: on a Mac the line comes first, then the `.dmg`. The guide for the `.dmg` gets the second *Open Anyway* window, which it misses now. README: the line under *Status*.
5. Decision 0140.

After this, in `nightdog-cloud`: the same two changes on the install page. It goes live only once 0.1.1 is out, because 0.1.0 has no `install.sh`.

## Data, MCP tool, board

None.

## Decision to record

0140: a shell script as release file. AGENTS.md asks for Node scripts in the repo; this one runs on computers that may not have Node, so it is an exception. **Alternatives.** Homebrew: its own cask list refuses apps that macOS blocks, and a list of our own is one more thing to keep up. `npx`: needs Node, and a package to publish. A script on the website: then the site can change what people install; in the release it belongs to one version.

## Done when

- [x] On this Mac the line installs and opens Nightdog without a warning, with and without an older version there
- [x] A wrong checksum, an open Nightdog and a failed move leave the installed app as it was
- [x] The Mac build in CI runs the script
- [ ] The update button still works after it (tried with 0.1.1 to the version after)
- [x] Guide and README; guard, typecheck and tests pass

## Not in this plan

- Windows and Linux. Windows needs a test on a real PC first: whether SmartScreen and Smart App Control stay quiet is not known. Linux gives no warning.
- Removing Nightdog with a line.
- An Apple account; that stays the plan before a wider launch.
