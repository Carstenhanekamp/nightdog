# Installing Nightdog

On a Mac you install Nightdog with [one line in the terminal](#mac). Or you download one file from [Releases](https://github.com/Carstenhanekamp/nightdog/releases), and only from that page. Nightdog is pre-alpha and not registered with Apple or Microsoft yet, so with a downloaded file your computer warns you the first time: [why](#why-your-computer-warns-you).

| Your computer | File |
|---|---|
| Mac with Apple Silicon (M1 or later), macOS 12 or later | `Nightdog_…_aarch64.dmg` |
| Windows 10 or 11, 64-bit | `Nightdog_…_x64-setup.exe` |
| Linux, 64-bit Intel or AMD | `Nightdog_…_amd64.AppImage` |

There is no version for a Mac with an Intel processor; build it from source there. Most pictures below are drawings; your screen may look a little different.

## Mac

Open Terminal and paste this line (from version 0.1.1):

```sh
curl -fsSL https://github.com/Carstenhanekamp/nightdog/releases/latest/download/install.sh | sh
```

It downloads Nightdog, puts it in Applications and opens it, without a warning. The same line installs the newest version over an older one; your settings, projects and keys stay. Nightdog must be closed.

macOS does not check an app that you install this way. [Read the script](../apps/desktop/scripts/install.sh) first if you like: it asks for no password and changes nothing else.

### With the .dmg

1. Open the `.dmg` and drag Nightdog to **Applications**. Leaving it in Downloads does not work: your AI tools could not start it later.

   <img src="install/mac-drag.svg" width="480" alt="A window with Nightdog on the left, the Applications folder on the right, and an arrow from one to the other">
2. Open Nightdog. macOS says it cannot check the app. Close that message with **Done**, not *Move to Trash*.

   <img src="install/mac-blocked.svg" width="480" alt="The message that Nightdog was not opened, with Done marked">
3. Go to **System Settings › Privacy & Security**, scroll down and click **Open Anyway** next to Nightdog.

   <img src="install/mac-open-anyway.svg" width="480" alt="System Settings at Privacy and Security, with Open Anyway marked">
4. macOS asks once more. Click **Open Anyway** again, the button in the middle, and confirm with your password.

   <img src="install/mac-open-confirm.svg" width="480" alt="The question Open Nightdog, with Open Anyway marked between Move to Trash and Done">

You do this once. Apple explains it on [its own page](https://support.apple.com/en-us/102445).

## Windows

1. Open the `-setup.exe`. Windows may show *Windows protected your PC*: click **More info**, then **Run anyway**.

   <img src="install/windows-run-anyway.svg" width="480" alt="The Windows message twice: first More info is marked, then Run anyway">
2. Click **Next** twice; the folder is already filled in. Nightdog is then in the Start menu.

   <img src="install/windows-setup.png" width="480" alt="The first page of the installer: Install Nightdog, with the buttons Next and Cancel">

## Linux

1. Make the file executable: right-click › **Properties** › allow running it as a program, or `chmod +x Nightdog_*.AppImage`.

   <img src="install/linux-run.svg" width="480" alt="The properties of the AppImage, with Allow executing file as program marked">
2. Put it where it can stay, for example `~/Applications`, and open it. Your AI tools start it from that place.

If nothing happens, your system may miss FUSE: install the package `fuse3`.

## Why your computer warns you

The warning means that your computer **could not check** Nightdog. It does not mean that something bad was found, and it is not proof that the app is safe either.

- **Mac.** Apple wants every app from outside the App Store to come from a registered developer, and to be sent to Apple first for a scan for known malware. That registration costs 99 dollars a year. Nightdog is a free pre-alpha and does not have it yet, so macOS says that it cannot check the app. It looks at what a browser downloaded; a file from the terminal line does not get that check. [Apple's explanation](https://support.apple.com/en-us/102445).
- **Windows.** SmartScreen looks at who signed a file and how many people downloaded it before without trouble. Nightdog is not signed yet, so every new version starts as unknown. A certificate would show who made it, but new files can still give the warning for a while. [Microsoft's explanation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
- **Linux** has no such check. You only allow the file to run.

What you can go by instead: the code is public, GitHub builds the installers from it [where everyone can see it](https://github.com/Carstenhanekamp/nightdog/actions/workflows/release.yml), and the only place to download them is the Releases page. If you would rather not click past a warning, [build from source](../README.md#build-from-source). Registering with Apple comes before a wider launch.

**Do not continue** when the message says something else: that the app *will damage your computer*, contains malware, or is damaged or changed. Delete the file and [report it](../SECURITY.md).

On some Windows 11 computers *Smart App Control* blocks the installer without a *Run anyway*. Do not switch it off for Nightdog: it protects the whole computer. Building from source is the way there for now.

## What else you need

Git. To run your project, also the Node and package manager that it uses; Nightdog finds the ones your terminal finds. It offers to install the rest (GitHub's CLI, the scanners) when you need it.

## Updating

A new version gives the gear in the sidebar a dot. Go to *Settings › About* and click **Update and restart**. Your settings, projects and keys stay. [How updates work](screens/settings.md#updates), and how to switch the looking off.

Start a new session in your AI tool afterwards, so it uses the new version. On Windows an open session loses Nightdog's tools during the update.

If updating does not work, run the terminal line again (Mac), or download the new version and install it over the old one. On Windows, *Install over the version you have* is already chosen.

macOS may ask for your password again after an update, because Nightdog keeps your keys in the keychain.

## Removing

Your projects are ordinary folders and stay where they are, with their `.nightdog/` folder.

1. In your project, remove the connection from your AI tool: `claude mcp remove nightdog` or `codex mcp remove nightdog`. For another tool, take `nightdog` out of its file: `~/.cursor/mcp.json` for Cursor, `~/.config/opencode/opencode.jsonc` for opencode, `~/.agents/mcp.json` for Freebuff.
2. Delete your keys in *Settings › Connections*.
3. Mac: drag Nightdog from Applications to the Trash. Windows: *Settings › Apps*. Linux: delete the AppImage.
4. Delete what is left. A folder that is not there was never made.

| | Cache | Tools Nightdog installed | The app's own settings |
|---|---|---|---|
| Mac | `~/Library/Caches/nightdog` | `~/Library/Application Support/nightdog` | `dev.nightdog.desktop` in `~/Library/WebKit` and `~/Library/Caches`, `dev.nightdog.desktop.plist` in `~/Library/Preferences` |
| Windows | `%LOCALAPPDATA%\nightdog\cache` | `%LOCALAPPDATA%\nightdog\tools` | `dev.nightdog.desktop` in `%LOCALAPPDATA%` and `%APPDATA%`; *Delete the application data* in the uninstaller does this |
| Linux | `~/.cache/nightdog` | `~/.local/share/nightdog` | `dev.nightdog.desktop` in `~/.local/share` and `~/.cache` |

Signed in to GitHub through Nightdog? That sign-in belongs to `gh`, GitHub's own tool, and stays. `gh auth logout` ends it; do that before you delete the tools, because `gh` can be in that folder.
