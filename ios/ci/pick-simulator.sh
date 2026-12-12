#!/usr/bin/env bash
set -eu

if [ "${1:-}" != "" ]; then
    devices=$(cat "$1")
else
    devices=$(xcrun simctl list devices available)
fi

line=$(printf '%s\n' "$devices" | grep -m 1 'iPhone' || true)
if [ "$line" = "" ]; then
    echo "NO-SIMULATOR" >&2
    exit 1
fi

udid=$(printf '%s\n' "$line" | grep -oE '[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}' | head -n 1 || true)
if [ "$udid" = "" ]; then
    echo "NO-SIMULATOR" >&2
    exit 1
fi

printf '%s\n' "$udid"
