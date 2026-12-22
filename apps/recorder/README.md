# Recorder (macOS)

Menu-bar app that notices a call, records it on this Mac (no bot joins the call), transcribes it here and delivers
the transcript, then the audio, to a Recordem server. It also takes dictation, into any app. MIT licensed.

It is two parts, the same split any app embedding Recordem uses (the Desktop SDK):

```
src-tauri/        the app: panel, cards, window, menu bar, sign-in, dictation; creates each recording with an upload token
ui/               the app's windows; ui/gen is made from packages/ui and packages/i18n (scripts/ui.ts)
engine/           recordem-engine: detection, capture, participants, transcription, sending (with the token only)
desktop/          recordem-desktop: the engine as an executable, JSON lines over stdin/stdout; a sidecar of the app
desktop-client/   the `recordem-desktop` crate: spawns the executable, typed commands and events (the app uses it)
crates/           the participants reader (ax, scrape, timeline): a workspace of its own, used by path
```

`@recordem/desktop-sdk` (packages/desktop-sdk) is the same client for Node/Electron. `scripts/engine.sh` builds the
executable into `src-tauri/binaries/` (dev-build.sh and release.sh run it).

```
a meeting app or browser starts using the mic   (Anarlog detect: Core Audio listener)
  → POST /v1/meetings/context {at, app, title}   → meetings of yours now, or with the same call link
  → you pick one (or a new meeting) and record    (Anarlog audio-actual: mic with echo cancellation + system audio tap)
  → POST /v1/recordings {id, meeting_id?, …}      → the recording exists on the server from the start
  → mic.wav + system.wav, 16 kHz                  (mic = you, system = the others)
    + mic_hq.wav, 48 kHz, no echo cancellation    (your own voice in full quality; setting "keep my voice in HQ")
  → live: Silero VAD cuts each channel's turns, whisper.cpp transcribes them → POST /v1/recordings/{id}/live
  → after the call: pyannote (CoreML) tells the other voices apart, VBx decides who is who, one voice at a time
    → "system:1", "system:2", …;
    whisper.cpp large-v3-turbo (Metal) transcribes every turn, in the language each one sounds like
  → PUT /v1/recordings/{id}/transcript           → replaces the live draft
  → PUT /v1/recordings/{id}/tracks/mix           (both channels, AAC 32 kbps, ~14 MB/h)
  → PUT /v1/recordings/{id}/tracks/mic_hq        (your voice, AAC 128 kbps 48 kHz, ~58 MB/h)
```

The live transcript is a draft (one "system" voice, half the cores, since the call runs on the same Mac); the pass
after the call replaces it. "Stop recording" in the portal reaches the recorder in its next live batch answer.

**Signing in** is OAuth 2.1 + PKCE as the first-party public client `recordem-recorder`, redirect `recordem://oauth`.
A server can offer a "Connect the recorder" link: `recordem://login?api=…&auth=…&web=…`.

**Anarlog crates.** Capture, detection and diarization are Anarlog's MIT crates (`audio`, `audio-actual`, `detect`,
`pyannote-local`) as git dependencies pinned to one commit — no fork. Their workspace pins versions a git dependency
doesn't inherit, so `Cargo.lock` (the workspace's, in this folder) was seeded from theirs: when bumping `rev`, copy their `Cargo.lock` again
and rebuild. Never depend on anything under their `enterprise/` (commercial license).

**Speech recognition** is an engine behind one interface (`engine/src/asr.rs`), and the model is picked per use in
Settings → Advanced → Speech model: `asr_live` (the draft during the call) and `asr_final` (the pass after it) in `config.json`. The list
is `engine/src/models.rs`: Whisper Small, Medium, Large v3 Turbo (`"whisper"`, the engine's default) and Large v3, and
Parakeet v2, v3 (`"parakeet"`) and Ultra. Each downloads into `models/` when picked there. A new install of the app
downloads one, picked from the Mac's chip and memory (`src-tauri/src/hardware.rs` says on what grounds). Parakeet runs in a helper process (`parakeet/`, Swift, FluidAudio on the Neural Engine, Apache-2.0)
bundled next to the app, which also fetches its models (`--download`) and says whether one is there (`--check`). Compare
engines on the same audio, the way the recorder runs them:
`cargo run --release -p recordem-engine --features bench --bin asr-bench -- call.wav whisper parakeet --lang pt,en` (with
`RECORDEM_PARAKEET=parakeet/.build/release/recordem-parakeet` outside the bundle). A 16.5 min call (Oct 2026):
Whisper 74 s, Parakeet v3 5.6 s; 88% of the words agree, with different mistakes (Whisper cleans up and sometimes
paraphrases, Parakeet is verbatim and slips into English).

**A call with no one in it** (`lab/`): on a throwaway Mac (a virtual machine with System Integrity Protection off, "Recordem Dev" installed
by `scripts/dev-build.sh`), `scripts/lab.sh` opens a Google Meet in Chrome rebuilt from a saved snapshot of the real one, macOS voices
speak in turns, and the engine has to notice the call, hear it and name who spoke. Run it after a change in the engine or the reader
profiles. When Meet changes, a new snapshot in `crates/scrape/fixtures` is the new lab. Nobody may be connected through Screen
Sharing: macOS then stops drawing windows, and the reader sees an old screen.

**A real Google Meet, on its own** (`lab/call.mjs`): a signed-in browser makes the call and talks, the throwaway Mac joins and records,
and the recording is checked: noticed, one recording, sound whenever someone is shown speaking, the words said. It takes two Google
sign-ins, done once by a person. Run it for 10 minutes or more: what broke there (macOS's tap going deaf to Chrome) took 5 to 8.

**Evaluating a change without a call** (`engine/src/eval.rs`): calls go through the live draft, the diarization and
the pass after the call, and come out with times, voices found, repeated lines, and against a reference DER (who
spoke when) and WER (what was said). A fixture is a folder laid out like a recording (`mic.wav`, `system.wav`, plus
`reference.rttm` or `reference.json`), so a call recorded with "Keep audio on this Mac" is one as it is. None of them
are in this repository: public meetings come from `uv run eval/fetch_public.py --out ~/recordem-eval/public` (AMI,
VoxConverse; CC BY 4.0), your own calls stay on your Mac.

```bash
cargo run --release -p recordem-engine --features bench --bin eval -- ~/recordem-eval/*/* --out after.json --baseline before.json
```

`--baseline` exits 1 when DER or WER went up more than a point, lines repeat more, or a stage got 25% slower.

**UI** is plain HTML/JS in `ui/` (no bundler, no package.json), outside the bun workspace: `panel` (under the menu-bar
icon), `card` (the corner of the screen), `pill` (dictation) and `index` (the window). Styles, icons, the font and the
texts in English, Portuguese and Spanish come from `packages/ui` and `packages/i18n`: after changing either, run
`bun apps/recorder/scripts/ui.ts` and commit `ui/gen` (`bun test apps/recorder` fails while it is stale). Rust says its
texts from the same dictionaries (`src-tauri/src/i18n.rs`). It must work on macOS 14.4's WebKit: no `light-dark()`.

**Calls back to back.** The engine lets go of a recording as soon as its audio is closed (`capture-ended`); its last live
lines, its voices, the pass after the call and the upload go on behind the next one, one recording at a time. The app
follows each on its own (`src-tauri/src/jobs.rs`): sends again what couldn't be sent, and looks for the notes
(`GET /v1/recordings/{id}/notes`, less and less often) to tell when they are ready. Each recording
keeps whose it is: with someone else signed in it is neither shown nor sent, and it goes once that person signs in again. The engine asks this itself, for
the person and for the server, before every request. Recordings from versions that didn't keep an owner belong to whoever
was signed in at the update; with nobody signed in they stay on the Mac until someone says they are theirs.

**Permissions.** The engine looks at them every two seconds and says what changed (`permission-status`), so the window
follows System Settings by itself. One that is off says which list it is in there: the call's audio is in the second one,
"System Audio Recording Only". macOS can forget them after an update: whoever was already set up is told that it is asking
again, as the app opens or as it happens, and a call that starts meanwhile gets a card, then the usual question once it is
allowed. The texts of macOS's own prompts are in `src-tauri/lproj`. Our windows name macOS's buttons and lists in the
system's language, which may not be the one picked in Settings.

**Dictation** (`src-tauri/src/dictation/`, `engine/src/dictation.rs`): a global shortcut (⌥ Space) held or tapped, Esc to
give up, and the text goes in where the cursor is, through the clipboard, which is put back. The live model writes it and
stays loaded while dictation is on. The last 50 are in `dictations.json`; each also goes to the account like a call
(`dictation/outbox.rs`: `PUT /v1/dictations/{id}`, then its audio, converted from the engine's WAV to AAC at 16 kHz, 32 kbps), unless Settings say no (`dictation.send`, `.send_audio`),
waiting in `dictations-unsent/` while offline or while someone else is signed in. A call being recorded
has silence in its place. Off until turned on, as it needs Accessibility; never in a password field. Measured in a
virtual Mac with no GPU or Neural Engine (Parakeet v3, 2 s phrase): 0.3 s from letting go of the key to the text.

## Dev build

```bash
cargo install tauri-cli --version "^2" --locked     # once; cmake on PATH (whisper.cpp)
apps/recorder/scripts/dev-build.sh --setup          # once per Mac: a "Recordem Dev" signing certificate
RECORDEM_API_URL=http://<server>:39411 RECORDEM_AUTH_URL=http://<server>:39410 RECORDEM_WEB_URL=https://<server>:39412 \
  apps/recorder/scripts/dev-build.sh                # build, sign, install "Recordem Dev" in /Applications (not mid-recording)
```

macOS ties permissions to the app's signature. An ad-hoc signature changes with every build, so Microphone, System
Audio, Accessibility and Automation would be asked again (or silently fail) after each rebuild; the dev certificate
keeps them. It lives in a keychain of its own, so signing works over SSH too. The dev build is its own app,
"Recordem Dev" (`dev.recordem.recorder.dev`), because each permission is tied to one signer: installed over the release
it would leave the release's grants on in System Settings but refused in practice (`tccutil reset` + grant again fixes
it). It also keeps its own folder (`~/Library/Application Support/Recordem Dev`: config, sign-in, recordings) and
links (`recordem-dev://`), so it talks to the server given at build time while the release keeps its own; quit one
before using the other (both would record the same call). Permissions on first run: Microphone, System Audio Recording, notifications, and optionally Accessibility (reads the Meet window title, which carries the
call code; without it the match is by time only). Releases: `scripts/release.sh`.

## Where things live on the Mac

`~/Library/Application Support/Recordem/`: `config.json` (0600, with the sign-in tokens), `models/` (574 MB, plus the models picked in Settings),
`recordings/<id>/`, `dictations.json`. A recording that wasn't sent is tried again while the app is open, and
on the next start.
