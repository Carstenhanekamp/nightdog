# Installing Nightdog

> The first release is not out yet. Until then you [build from source](../README.md#build-from-source).

You download one file from [Releases](https://github.com/Carstenhanekamp/nightdog/releases). Nightdog is pre-alpha and not registered with Apple or Microsoft yet, so your computer warns you the first time. Download it only from that page.

| Your computer | File |
|---|---|
| Mac with Apple Silicon (M1 or later), macOS 12 or later | `Nightdog_…_aarch64.dmg` |
| Windows 10 or 11, 64-bit | `Nightdog_…_x64-setup.exe` |
| Linux, 64-bit Intel or AMD | `Nightdog_…_amd64.AppImage` |

There is no version for a Mac with an Intel processor; build it from source there. The pictures below are drawings; your screen may look a little different.

## Mac

1. Open the `.dmg` and drag Nightdog to **Applications**. Leaving it in Downloads does not work: your AI tools could not start it later.

   <img src="install/mac-drag.svg" width="480" alt="A window with Nightdog on the left, the Applications folder on the right, and an arrow from one to the other">
2. Open Nightdog. macOS says it cannot check the app. Close that message with **Done**, not *Move to Trash*.

   <img src="install/mac-blocked.svg" width="480" alt="The message that Nightdog was not opened, with Done marked">
3. Go to **System Settings › Privacy & Security**, scroll down and click **Open Anyway** next to Nightdog. Confirm with your password.

   <img src="install/mac-open-anyway.svg" width="480" alt="System Settings at Privacy and Security, with Open Anyway marked">

You do this once. Apple explains it on [its own page](https://support.apple.com/en-us/102445).

## Windows

1. Open the `-setup.exe`. Windows may show *Windows protected your PC*: click **More info**, then **Run anyway**.

   <img src="install/windows-run-anyway.svg" width="480" alt="The Windows message twice: first More info is marked, then Run anyway">
2. Follow the steps. Nightdog is then in the Start menu.

## Linux

1. Make the file executable: right-click › **Properties** › allow running it as a program, or `chmod +x Nightdog_*.AppImage`.

   <img src="install/linux-run.svg" width="480" alt="The properties of the AppImage, with Allow executing file as program marked">
2. Put it where it can stay, for example `~/Applications`, and open it. Your AI tools start it from that place.

If nothing happens, your system may miss FUSE 2: install `libfuse2` (on Ubuntu 24.04 and later `libfuse2t64`).

## What else you need

Git. To run your project, also the Node and package manager that it uses; Nightdog finds the ones your terminal finds. It offers to install the rest (GitHub's CLI, the scanners) when you need it.

## Updating

A new version gives the gear in the sidebar a dot. Go to *Settings › About* and click **Update and restart**. Your settings, projects and keys stay. [How updates work](screens/settings.md#updates), and how to switch the looking off.

Start a new session in your AI tool afterwards, so it uses the new version. On Windows an open session loses Nightdog's tools during the update.

If updating does not work, download the new version and install it over the old one.

macOS may ask for your password again after an update, because Nightdog keeps your keys in the keychain.

## Removing

Your projects are ordinary folders and stay where they are, with their `.nightdog/` folder.

1. In your project, remove the connection from your AI tool: `claude mcp remove nightdog` or `codex mcp remove nightdog`. For Cursor, take `nightdog` out of `~/.cursor/mcp.json`.
2. Delete your keys in *Settings › Connections*.
3. Mac: drag Nightdog from Applications to the Trash. Windows: *Settings › Apps*. Linux: delete the AppImage.
4. What is left are the cache and the tools Nightdog installed:

| | Cache | Tools |
|---|---|---|
| Mac | `~/Library/Caches/nightdog` | `~/Library/Application Support/nightdog` |
| Windows | `%LOCALAPPDATA%\nightdog` | the same folder |
| Linux | `~/.cache/nightdog` | `~/.local/share/nightdog` |
