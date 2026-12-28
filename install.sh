#!/bin/bash
# Installs or updates the LoveBridge vugraph extension (macOS / Linux).
# Run it again at any time to get the latest version.
set -euo pipefail

REPO="${LB_REPO:-cduffie/add-on-for-lovebridge-vugraph}"
URL="${LB_URL:-https://github.com/$REPO/archive/refs/heads/main.tar.gz}"
DEST="${LB_DEST:-$HOME/lovebridge-extension}"
FILES="manifest.json content.js hover.js icons/16.png icons/32.png icons/48.png icons/128.png"

main() {
  local tmp f old new
  # Never write into a folder that holds something else
  if [ -e "$DEST" ] && ! grep -q "vugraph.lovebridge.com" "$DEST/manifest.json" 2>/dev/null; then
    echo "$DEST already exists and isn't this extension. Move it, then try again." >&2
    exit 1
  fi

  tmp="$(mktemp -d)"
  trap "rm -rf '$tmp'" EXIT
  echo "Downloading..."
  curl -fsSL "$URL" -o "$tmp/ext.tar.gz"
  mkdir "$tmp/ext"
  tar -xzf "$tmp/ext.tar.gz" -C "$tmp/ext" --strip-components=1
  for f in $FILES; do
    [ -s "$tmp/ext/$f" ] || { echo "Download is missing $f; nothing was changed." >&2; exit 1; }
  done

  version() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$1/manifest.json"; }
  new="$(version "$tmp/ext")"
  old=""
  [ -e "$DEST" ] && old="$(version "$DEST")"
  mkdir -p "$DEST/icons"
  for f in $FILES; do cp "$tmp/ext/$f" "$DEST/$f"; done

  echo
  if [ -n "$old" ]; then
    echo "Updated from version $old to $new."
    echo "To finish: open chrome://extensions, click the reload arrow on the extension,"
    echo "then refresh your vugraph tab."
  else
    echo "Downloaded version $new to $DEST"
    echo "To finish (only needed once):"
    echo "  1. Open chrome://extensions in Chrome"
    echo "  2. Turn on 'Developer mode' (top right)"
    echo "  3. Click 'Load unpacked' and choose the folder: $DEST"
    echo "Keep that folder: Chrome runs the extension from it."
  fi
}

main
