#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(dirname "$(readlink -f "$0")")"
UUID="system-monitor@system-monitor.com"
INSTALL_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

echo "Installing $UUID from $SCRIPT_DIR..."

# Disabling first lets GNOME Shell unload the old instance without a restart.
gnome-extensions disable "$UUID" >/dev/null 2>&1 || true

mkdir -p "$(dirname "$INSTALL_DIR")"
rm -rf -- "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR"

cp -- \
    "$SCRIPT_DIR/extension.js" \
    "$SCRIPT_DIR/metrics.js" \
    "$SCRIPT_DIR/stylesheet.css" \
    "$SCRIPT_DIR/metadata.json" \
    "$INSTALL_DIR/"

gnome-extensions enable "$UUID"
echo "Extension installed and enabled: $INSTALL_DIR"
