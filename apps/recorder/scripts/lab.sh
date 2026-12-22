#!/usr/bin/env bash
# The call lab (lab/lab.mjs) on a throwaway Mac (a virtual machine), from this checkout, with "Recordem Dev" installed
# (scripts/dev-build.sh). Never on a Mac someone uses: it writes to the system's permissions database, which needs System
# Integrity Protection off, and takes the sound input over. The microphone is a virtual device (BlackHole): nobody is heard.
set -euo pipefail
cd "$(dirname "$0")/../lab"
csrutil status | grep -q disabled || { echo "not a throwaway Mac: System Integrity Protection is on" >&2; exit 1; }
# Two microphones: BlackHole 2ch the default, 16ch for scenarios whose call is on another one (AirPods, a webcam).
for ch in 2ch 16ch; do [ -d /Library/Audio/Plug-Ins/HAL/BlackHole$ch.driver ] || { brew install --quiet --cask blackhole-$ch; sudo killall coreaudiod; sleep 3; }; done
command -v SwitchAudioSource >/dev/null || brew install --quiet switchaudio-osx
SwitchAudioSource -t input -s "BlackHole 2ch" >/dev/null
osascript -e 'quit app "Recordem Dev"' 2>/dev/null || true

# What a person answers when macOS asks: for what runs this script over SSH, and for Chrome.
db="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
allow() { sqlite3 "$db" "INSERT OR REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version, indirect_object_identifier_type, indirect_object_identifier, flags) VALUES ('kTCCService$1', '$2', $3, 2, 4, 1, 0, '${4:-UNUSED}', 0)"; }
ssh=/usr/libexec/sshd-keygen-wrapper
allow Microphone $ssh 1; allow AudioCapture $ssh 1; allow AppleEvents $ssh 1 com.google.Chrome; allow Microphone com.google.Chrome 0
allow Microphone dev.recordem.recorder.dev 0; allow AudioCapture dev.recordem.recorder.dev 0
sudo xattr -dr com.apple.quarantine "/Applications/Google Chrome.app"
pkill tccd 2>/dev/null || true; pkill -x UserNotificationCenter || true; pkill -9 -x CoreServicesUIAgent || true   # questions still on the screen
pkill -f lab.mjs || true; pkill -x recordem-desktop || true; pkill -f recordem-lab/chrome || true   # an earlier run
osascript -e 'quit app "Google Chrome"' 2>/dev/null || true   # with two of them open, who is in the call is looked for in the wrong one
sleep 2
exec node lab.mjs "$@"
