#!/bin/sh
# Installs Nightdog @VERSION@ on a Mac with Apple Silicon, or replaces the version that is there (plan 0094).
# It downloads the app from the release, checks it, puts it in Applications and opens it. It changes nothing else.
# Guide: https://github.com/Carstenhanekamp/nightdog/blob/main/docs/install.md
set -eu

apps="/Applications"
app="$apps/Nightdog.app"
work=""

stop() {
  echo "Nightdog is not installed: $1" >&2
  exit 1
}

# Runs at every end. Without a new app in place, the old one goes back; it is only deleted once there is a new one.
finish() {
  [ -n "$work" ] || return 0
  if [ -e "$work/old.app" ] && [ ! -e "$app" ] && ! mv "$work/old.app" "$app"; then
    echo "Your old version is in $work/old.app. Move it back to $app." >&2
    return 0
  fi
  rm -rf "$work"
}

main() {
  [ "$(uname -s)" = "Darwin" ] || stop "this is for a Mac. The files for Windows and Linux: https://github.com/Carstenhanekamp/nightdog/releases/latest"
  # Not uname -m: that says x86_64 in a terminal that runs under Rosetta.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ] || stop "it needs a Mac with Apple Silicon (M1 or later)."
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 12 ] || stop "it needs macOS 12 or later."
  ! pgrep -f "^$app/Contents/MacOS/nightdog-desktop" >/dev/null || stop "it is open. Quit Nightdog and run this again."

  trap finish EXIT
  trap 'exit 1' HUP INT TERM
  # Next to the app, so putting it in place is one move on the same disk.
  work="$(mktemp -d "$apps/.nightdog.XXXXXX")" || stop "you cannot write to $apps. Use an administrator account."

  echo "Downloading Nightdog @VERSION@"
  curl -fL --progress-bar -o "$work/app.tar.gz" "@URL@" || stop "the download failed."
  [ "$(shasum -a 256 "$work/app.tar.gz" | cut -d' ' -f1)" = "@SHA256@" ] || stop "the download is not the file of this release."
  tar -xzf "$work/app.tar.gz" -C "$work" || stop "the download cannot be unpacked."
  codesign --verify --deep --strict "$work/Nightdog.app" || stop "the app is damaged."

  if [ -e "$app" ]; then
    mv "$app" "$work/old.app" || stop "the version in $apps cannot be replaced."
  fi
  mv "$work/Nightdog.app" "$app" || stop "it cannot be put in $apps."

  echo "Nightdog @VERSION@ is in $apps."
  open "$app" || echo "Open it from there."
}

# On the last line, so a download of this script that breaks off runs nothing.
main
