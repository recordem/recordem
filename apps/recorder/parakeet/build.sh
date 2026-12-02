#!/usr/bin/env bash
# Builds the Parakeet helper and puts it where Tauri bundles sidecars from (src-tauri/binaries/<name>-<target triple>).
set -euo pipefail
cd "$(dirname "$0")"
# No keychain: the dependencies are public, and over SSH a keychain lookup fails the build (status -25308).
swift build -c release --product recordem-parakeet --disable-keychain
mkdir -p ../src-tauri/binaries
install -m 755 .build/release/recordem-parakeet "../src-tauri/binaries/recordem-parakeet-$(rustc -vV | sed -n 's/^host: //p')"
