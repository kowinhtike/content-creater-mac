#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
WEB="$ROOT/WebApp"
APP="$ROOT/build/Debug/Content Creater.app"
BIN="$APP/Contents/MacOS/ContentCreater"

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# Debug build: no optimizing, with symbols.
swiftc -Onone -g -o "$BIN" "$ROOT/main.swift"

cp "$WEB/index.html" "$WEB/styles.css" "$WEB/app.js" "$APP/Contents/Resources/"
cp "$ROOT/assets/AppIcon.icns" "$APP/Contents/Resources/"
cp "$ROOT/Info.plist" "$APP/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"

echo "Built: $APP"
