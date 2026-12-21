// The Recordem engine: notices calls (a meeting app or browser starts using the mic), records mic + system audio
// (and your own voice at 48 kHz), reads who is in the call and who speaks, transcribes on this Mac, and sends the
// transcript, then the audio, to a Recordem server with the recording's upload token. It has no window: a host (the
// Recordem app, or any app through recordem-desktop) decides what to record and gets everything back as events.
//
// A recording that couldn't be transcribed or sent stays in recordings/<id>/ and is picked up again at the next `init`;
// one whose token is missing or expired waits for `set_upload_token`.
pub mod api;
mod apptexts;
pub mod asr;
pub mod bench;
mod callurl;
pub mod capture;
pub mod config;
pub mod eval;
pub mod dictation;
mod diarize;
mod dumps;
mod live;
pub mod models;
mod mute;
mod participants;
pub mod permissions;
mod profiles;
mod transcribe;
mod vbx;

use recordem_desktop::{Event, Pending, PermissionItem, Ready, Settings, Silent, StartRecording, UploadStatus, Window};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Apps whose mic use means "probably a call": browsers (Meet, Teams and Zoom on the web) and the native clients.
const MEETING_APPS: &[(&str, Option<&str>)] = &[
    ("us.zoom.xos", Some("zoom")),
    ("com.microsoft.teams2", Some("microsoft_teams")),
    ("com.microsoft.teams", Some("microsoft_teams")),
    ("com.cisco.webexmeetingsapp", Some("webex")),
    ("com.google.Chrome", None),
    ("com.apple.Safari", None),
    ("company.thebrowser.Browser", None),
    ("com.microsoft.edgemac", None),
    ("com.brave.Browser", None),
    ("org.mozilla.firefox", None),
];

/// After the call app lets go of the mic, wait this long before stopping (a reconnect or device switch is not the end).
const STOP_GRACE_SECS: u64 = 45;

/// The call as meta.json keeps it (the recorder app's format since 0.1, so its unsent recordings still read).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Call {
    app_id: Option<String>,
    app_name: Option<String>,
    app: Option<String>, // google_meet | zoom | microsoft_teams | … for the API
    title: Option<String>,
    url: Option<String>,
}

impl Call {
    fn of(w: &Window) -> Call {
        Call { app_id: w.app_id.clone(), app_name: w.app_name.clone(), app: w.platform.clone(), title: w.title.clone(), url: w.url.clone() }
    }

    fn window(&self, id: &str) -> Window {
        Window { id: id.into(), title: self.title.clone(), url: self.url.clone(), platform: self.app.clone(), app_id: self.app_id.clone(), app_name: self.app_name.clone() }
    }
}

/// What a recording knows before it has a transcript; saved as meta.json next to the audio.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Meta {
    id: String,
    /// Kept from recordings the app made before the engine: the meeting it picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    meeting_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    call: Call,
    started_at: String,
    ended_at: Option<String>,
    language: String, // the languages its turns may be in ("pt,en")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    window_id: Option<String>,
    /// The token it is sent with; a fresh one replaces it (`set_upload_token`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    upload_token: Option<String>,
    /// The server that gave it: it is sent nowhere else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    token_server: Option<String>,
    /// Who was signed in to the host when it started (Settings::owner).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    owner: Option<String>,
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    metadata: serde_json::Value,
}

impl Meta {
    fn pass(&self) -> api::Pass {
        api::Pass { owner: self.owner.clone(), server: self.token_server.clone(), token: self.upload_token.clone() }
    }
}

/// The recording going on.
struct Rec {
    id: String,
    window: Window,
    stop: CancellationToken,
    token: live::Token,
    /// Its own, so ending one recording never touches the next one's.
    muted: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    /// Running while the call app has let go of the mic: stops the recording when it runs out.
    stop_timer: Option<CancellationToken>,
}

type Emit = Arc<dyn Fn(Event) + Send + Sync>;

struct State {
    emit: Emit,
    rt: tokio::runtime::Handle,
    /// Calls seen (and windows prepared for a recording with no call), by window id.
    windows: Mutex<HashMap<String, Window>>,
    /// The calls (callurl::key) open in the browser's tabs when a window was noticed: one that isn't here is another call.
    tabs: Mutex<HashMap<String, Vec<String>>>,
    next_window: AtomicU64,
    rec: Mutex<Option<Rec>>,
    /// Recordings whose capture is closed (the next one may start) and whose live transcript and voices aren't done yet.
    finishing: Mutex<Vec<(String, live::Token)>>,
    /// Recordings being transcribed or sent now (one at a time: Whisper takes the machine).
    busy: Mutex<Vec<String>>,
    queue: tokio::sync::Mutex<()>,
    started: AtomicBool,
    /// Recordings started and not yet through `process` (the gap between the two is covered too).
    active: AtomicU64,
    /// Models downloading now (`download_model`), to cancel them.
    downloads: Mutex<HashMap<String, CancellationToken>>,
    dictation: dictation::Dictation,
}

/// The engine. Cheap to clone; all clones are the same engine. Its methods need a tokio runtime.
#[derive(Clone)]
pub struct Engine(Arc<State>);

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Whole or not at all: a crash in the middle of a write leaves the file that was there.
fn write_json<T: Serialize>(p: &Path, v: &T) -> anyhow::Result<()> {
    let part = p.with_extension("json.part");
    std::fs::write(&part, serde_json::to_vec_pretty(v)?)?;
    std::fs::rename(&part, p)?;
    Ok(())
}

/// Changes a recording's meta.json. Its end and its token can arrive at the same time, from two threads: one change at
/// a time, or one of them would be lost (and without its end, a recording is never sent).
fn update_meta(dir: &Path, f: impl FnOnce(&mut Meta)) -> anyhow::Result<Meta> {
    try_update_meta(dir, |m| {
        f(m);
        Ok(())
    })
}

/// `update_meta`, with nothing changed when `f` refuses.
fn try_update_meta(dir: &Path, f: impl FnOnce(&mut Meta) -> anyhow::Result<()>) -> anyhow::Result<Meta> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap();
    let path = dir.join("meta.json");
    let mut meta: Meta = read_json(&path)?;
    f(&mut meta)?;
    write_json(&path, &meta)?;
    Ok(meta)
}

fn read_json<T: for<'a> Deserialize<'a>>(p: &Path) -> anyhow::Result<T> {
    Ok(serde_json::from_slice(&std::fs::read(p)?)?)
}

/// The languages a transcript came out in, most spoken first ("pt,en"), for the API's `language`.
fn spoken(segments: &[api::Segment]) -> String {
    let mut n: Vec<(String, usize)> = vec![];
    for l in segments.iter().filter_map(|s| s.language.as_ref()) {
        match n.iter_mut().find(|(x, _)| x == l) {
            Some((_, c)) => *c += 1,
            None => n.push((l.clone(), 1)),
        }
    }
    n.sort_by(|a, b| b.1.cmp(&a.1));
    n.into_iter().map(|(l, _)| l).collect::<Vec<_>>().join(",")
}

/// Apps that took a microphone since `before`, and apps that let theirs go.
fn mic_changes(before: &[anlg_detect::InstalledApp], now: &[anlg_detect::InstalledApp]) -> (Vec<anlg_detect::InstalledApp>, Vec<anlg_detect::InstalledApp>) {
    let had = |list: &[anlg_detect::InstalledApp], a: &anlg_detect::InstalledApp| list.iter().any(|b| b.id == a.id);
    (now.iter().filter(|a| !had(before, a)).cloned().collect(), before.iter().filter(|a| !had(now, a)).cloned().collect())
}

/// Local time for a log line.
fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn meeting_app(id: &str) -> Option<Option<&'static str>> {
    MEETING_APPS.iter().find(|(a, _)| *a == id).map(|(_, kind)| *kind)
}

/// Window title and platform from the Accessibility tree (needs that permission; without it we go by time only).
fn inspect(app_id: &str) -> (Option<String>, Option<String>) {
    for i in anlg_detect::inspect_meeting_accessibility() {
        if i.app.id == app_id {
            let platform = match i.platform {
                anlg_detect::MeetingPlatform::GoogleMeet => Some("google_meet"),
                anlg_detect::MeetingPlatform::Zoom => Some("zoom"),
                anlg_detect::MeetingPlatform::MicrosoftTeams => Some("microsoft_teams"),
                anlg_detect::MeetingPlatform::Webex => Some("webex"),
                _ => None,
            };
            return (i.window_title, platform.map(String::from));
        }
    }
    (None, None)
}

impl Engine {
    /// An engine that reports to `emit`. Nothing runs until `init`.
    pub fn new(emit: impl Fn(Event) + Send + Sync + 'static) -> Engine {
        Engine(Arc::new(State {
            emit: Arc::new(emit),
            rt: tokio::runtime::Handle::current(),
            windows: Mutex::new(HashMap::new()),
            tabs: Mutex::new(HashMap::new()),
            next_window: AtomicU64::new(1),
            rec: Mutex::new(None),
            finishing: Mutex::new(vec![]),
            busy: Mutex::new(vec![]),
            queue: tokio::sync::Mutex::new(()),
            started: AtomicBool::new(false),
            active: AtomicU64::new(0),
            downloads: Mutex::new(HashMap::new()),
            dictation: Default::default(),
        }))
    }

    fn emit(&self, e: Event) {
        (self.0.emit)(e)
    }

    pub fn init(&self, s: &Settings) -> anyhow::Result<Ready> {
        anyhow::ensure!(s.api_url.as_deref().is_some_and(|u| !u.is_empty()), "init needs apiUrl");
        anyhow::ensure!(s.data_dir.as_deref().is_some_and(|d| !d.is_empty()), "init needs dataDir");
        config::apply(s);
        std::fs::create_dir_all(config::recordings_dir())?;
        if !self.0.started.swap(true, Ordering::Relaxed) {
            self.0.rt.spawn(profiles::keep_fresh());
            if config::load().detect {
                self.detect();
            }
            self.watch_permissions();
        }
        let e = self.clone();
        self.0.rt.spawn(async move { e.resume().await });
        Ok(Ready { protocol: recordem_desktop::PROTOCOL, version: VERSION.into(), models_ready: models::ready(), pending: self.pending() })
    }

    pub fn configure(&self, s: &Settings) {
        config::apply(s);
    }

    // --- calls ------------------------------------------------------------------------------------------------------

    fn new_window(&self, mut w: Window) -> Window {
        w.id = format!("w{}", self.0.next_window.fetch_add(1, Ordering::Relaxed));
        self.0.windows.lock().unwrap().insert(w.id.clone(), w.clone());
        w
    }

    /// A window for a recording with no call (in person, or "record now").
    pub fn prepare_desktop_audio_recording(&self) -> String {
        self.new_window(Window::default()).id
    }

    fn windows_of(&self, app_id: &str) -> Vec<Window> {
        self.0.windows.lock().unwrap().values().filter(|w| w.app_id.as_deref() == Some(app_id)).cloned().collect()
    }

    fn close_window(&self, id: &str) {
        self.0.tabs.lock().unwrap().remove(id);
        if let Some(w) = self.0.windows.lock().unwrap().remove(id) {
            self.emit(Event::MeetingClosed { window: w });
        }
    }

    /// Every second, which apps hold a microphone, whichever it is. anlg_detect's Detector only looks while the *default*
    /// input runs, so a call on AirPods or a webcam that isn't the default was never seen (2026-12-21). Lives as long as
    /// the engine.
    fn detect(&self) {
        let e = self.clone();
        std::thread::Builder::new()
            .name("mic-watch".into())
            .spawn(move || {
                let mut before: Vec<anlg_detect::InstalledApp> = Vec::new();
                // This engine records too: it is on the list while it does, by its path (or its app's bundle id).
                let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                loop {
                    match anlg_detect::list_mic_using_apps() {
                        Ok(mut now) => {
                            now.retain(|a| a.id != me && !a.id.starts_with("dev.recordem."));
                            let (started, stopped) = mic_changes(&before, &now);
                            if !stopped.is_empty() {
                                eprintln!("{} mic: let go by {:?}", stamp(), stopped.iter().map(|a| &a.id).collect::<Vec<_>>());
                                e.on_detect(anlg_detect::DetectEvent::MicStopped(stopped));
                            }
                            if !started.is_empty() {
                                eprintln!("{} mic: taken by {:?}", stamp(), started.iter().map(|a| &a.id).collect::<Vec<_>>());
                                e.on_detect(anlg_detect::DetectEvent::MicStarted(started));
                            }
                            before = now;
                        }
                        Err(err) => eprintln!("{} mic: apps not listed: {err}", stamp()),
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            })
            .expect("mic-watch thread");
    }

    fn on_detect(&self, ev: anlg_detect::DetectEvent) {
        match ev {
            anlg_detect::DetectEvent::MicStarted(apps) => {
                for a in apps {
                    // The call app picked the mic up again: don't stop. Unless what it picked it up for is another call.
                    let back = self.0.rec.lock().unwrap().as_mut().filter(|r| r.window.app_id.as_ref() == Some(&a.id) && !r.stop.is_cancelled()).and_then(|r| r.stop_timer.take().map(|t| (t, r.window.clone())));
                    if let Some((timer, window)) = back {
                        timer.cancel();
                        let (e, app) = (self.clone(), a.clone());
                        self.0.rt.spawn_blocking(move || e.another_call(app, window));
                        continue;
                    }
                    let Some(kind) = meeting_app(&a.id) else { continue };
                    if !self.windows_of(&a.id).is_empty() {
                        continue;
                    }
                    let w = self.new_window(Window { app_id: Some(a.id.clone()), app_name: Some(a.name.clone()), platform: kind.map(String::from), ..Default::default() });
                    let e = self.clone();
                    self.0.rt.spawn_blocking(move || {
                        let mut w = w;
                        let (title, platform) = inspect(&a.id);
                        w.title = title;
                        w.platform = w.platform.or(platform);
                        // In a browser, the meeting tab has the call's whole link (and sometimes its name). The window
                        // may say only the call code while the tab says its name ("Meet - NEAL Standup"): the one with
                        // a name wins.
                        if kind.is_none() {
                            let tabs = callurl::all(&a.id);
                            e.0.tabs.lock().unwrap().insert(w.id.clone(), tabs.iter().map(|(u, _)| callurl::key(u)).collect());
                            if let Some((url, tab)) = tabs.into_iter().next() {
                                w.platform = w.platform.or_else(|| callurl::platform(&a.id, &url).filter(|p| !p.is_empty()));
                                if w.title.as_deref().and_then(recordem_desktop::meeting_title).is_none() && !tab.is_empty() {
                                    w.title = Some(tab);
                                }
                                w.url = Some(url);
                            }
                        }
                        e.detected(w);
                    });
                }
            }
            anlg_detect::DetectEvent::MicStopped(apps) => {
                for w in apps.iter().flat_map(|a| self.windows_of(&a.id)) {
                    let mut rec = self.0.rec.lock().unwrap();
                    match rec.as_mut() {
                        Some(r) if r.window.id == w.id => {
                            let timer = CancellationToken::new();
                            r.stop_timer = Some(timer.clone());
                            let (stop, e, id) = (r.stop.clone(), self.clone(), w.id.clone());
                            self.0.rt.spawn(async move {
                                tokio::select! {
                                    _ = timer.cancelled() => {}
                                    _ = tokio::time::sleep(Duration::from_secs(STOP_GRACE_SECS)) => {
                                        stop.cancel();
                                        e.close_window(&id);
                                    }
                                }
                            });
                        }
                        _ => {
                            drop(rec);
                            self.close_window(&w.id);
                        }
                    }
                }
            }
        }
    }

    /// A call to tell the host about, once it is known which.
    fn detected(&self, w: Window) {
        // Gone while it was looked at: nothing to say.
        let mut windows = self.0.windows.lock().unwrap();
        let Some(slot) = windows.get_mut(&w.id) else { return };
        *slot = w.clone();
        drop(windows);
        // The recorded call's app let go of the mic and a call started in another one: that is the next call, not a
        // reconnection, so the recording ends now instead of going on over it.
        let over = self.0.rec.lock().unwrap().as_ref().filter(|r| w.platform.is_some() && r.stop_timer.is_some() && r.window.id != w.id).map(|r| r.window.id.clone());
        if let Some(over) = over {
            let _ = self.stop_recording(&over);
        }
        self.emit(Event::MeetingDetected { window: w });
    }

    /// The recorded call's browser took the mic again, seconds after letting go: the same call (a reconnection, another
    /// headset), or the next one, when a tab has a call that wasn't there before. With the recorded call's own tab gone
    /// its recording ends; with it still open nobody can tell for sure, so the recording goes on and the host asks.
    fn another_call(&self, app: anlg_detect::InstalledApp, old: Window) {
        let known = self.0.tabs.lock().unwrap().get(&old.id).cloned().unwrap_or_default();
        let Some(was) = old.url.as_deref().map(callurl::key) else { return };
        let tabs = callurl::all(&app.id);
        let Some((url, tab)) = tabs.iter().find(|(u, _)| { let k = callurl::key(u); k != was && !known.contains(&k) }).cloned() else { return };
        if !tabs.iter().any(|(u, _)| callurl::key(u) == was) {
            let _ = self.stop_recording(&old.id);
            self.close_window(&old.id);
        }
        let platform = callurl::platform(&app.id, &url).filter(|p| !p.is_empty());
        let w = self.new_window(Window { app_id: Some(app.id), app_name: Some(app.name), title: Some(tab).filter(|t| !t.is_empty()), platform, url: Some(url), ..Default::default() });
        self.0.tabs.lock().unwrap().insert(w.id.clone(), tabs.iter().map(|(u, _)| callurl::key(u)).collect());
        self.detected(w);
    }

    // --- recording --------------------------------------------------------------------------------------------------

    pub fn start_recording(&self, p: &StartRecording) -> anyhow::Result<String> {
        let window = self.0.windows.lock().unwrap().get(&p.window_id).cloned().ok_or_else(|| anyhow::anyhow!("no window {}", p.window_id))?;
        let from_token = p.upload_token.as_deref().map(|t| recordem_desktop::token_recording(t).ok_or_else(|| anyhow::anyhow!("that isn't an upload token"))).transpose()?;
        let id = match (from_token, &p.recording_id) {
            (Some(a), Some(b)) if &a != b => anyhow::bail!("the upload token is for recording {a}, not {b}"),
            (Some(a), _) => a,
            (None, Some(b)) => b.clone(),
            (None, None) => anyhow::bail!("startRecording needs an uploadToken (or a recordingId, and the token later)"),
        };
        let mut rec = self.0.rec.lock().unwrap();
        anyhow::ensure!(rec.is_none(), "already recording");
        let dir = config::recordings_dir().join(&id);
        anyhow::ensure!(!dir.join("meta.json").exists(), "recording {id} was already made on this computer");
        let cfg = config::load();
        // Read once: the same for this check and for what is written down.
        let owner = cfg.owner.clone().filter(|o| !o.is_empty());
        if let Some(meant) = &p.owner {
            anyhow::ensure!(owner.as_deref().unwrap_or_default() == meant, "someone else signed in: not recorded in their name");
        }
        std::fs::create_dir_all(&dir)?;
        let meta = Meta {
            id: id.clone(),
            meeting_id: None,
            title: None,
            call: Call::of(&window),
            started_at: now(),
            ended_at: None,
            language: cfg.languages.clone(),
            window_id: Some(window.id.clone()),
            upload_token: p.upload_token.clone(),
            token_server: p.upload_token.is_some().then(|| cfg.api_url.clone()),
            owner,
            metadata: p.metadata.clone(),
        };
        // What was noticed reading the last call's window isn't this one's to send.
        participants::REPORTS.lock().unwrap().clear();
        write_json(&dir.join("meta.json"), &meta)?;
        let stop = CancellationToken::new();
        let token: live::Token = Arc::new(Mutex::new(meta.pass()));
        let (muted, paused) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        *rec = Some(Rec { id: id.clone(), window: window.clone(), stop: stop.clone(), token: token.clone(), muted: muted.clone(), paused: paused.clone(), stop_timer: None });
        drop(rec);
        self.0.active.fetch_add(1, Ordering::Relaxed);
        self.emit(Event::RecordingStarted { window: window.clone(), recording_id: id.clone() });
        self.run(meta, dir, window, stop, token, (muted, paused), cfg);
        Ok(id)
    }

    /// Everything a recording does while the call goes on, then the pass after it.
    fn run(&self, meta: Meta, dir: PathBuf, window: Window, stop: CancellationToken, token: live::Token, (muted, paused): (Arc<AtomicBool>, Arc<AtomicBool>), cfg: config::Config) {
        let rt = self.0.rt.clone();
        // The live transcript: a thread transcribes as the capture goes, a task sends what it makes (once there is a
        // token) and hands every line to the host.
        let people = participants::Latest::default();
        let sending = token.clone();
        let (live_tx, live) = if cfg.live {
            let (frames_tx, frames) = std::sync::mpsc::channel();
            let (segs_tx, segs) = tokio::sync::mpsc::unbounded_channel();
            let (langs, vocabulary, engine) = (cfg.languages.clone(), cfg.vocabulary.clone(), cfg.asr_live.clone());
            let worker = std::thread::spawn(move || {
                if let Err(e) = live::transcribe(frames, segs_tx, &langs, &vocabulary, &engine) {
                    eprintln!("live transcript stopped: {e}");
                }
            });
            let (e, id, stop2, people, dir2, w) = (self.clone(), meta.id.clone(), stop.clone(), people.clone(), dir.clone(), window.clone());
            let sender = rt.spawn(live::send(token, meta.id.clone(), segs, stop2, people, dir2, move |s, name| {
                let mut data = serde_json::to_value(s).unwrap_or_default();
                if let Some(n) = name {
                    data["name"] = n.into();
                }
                e.emit(Event::RealtimeEvent { window: w.clone(), recording_id: id.clone(), event: "transcript.data".into(), data });
            }));
            (Some(frames_tx), Some((worker, sender)))
        } else {
            (None, None)
        };
        // Mute follows the call's own button where it can be read (Meet in a browser, the Zoom app): where it is and what
        // it says come from the app's reader profile.
        let source = window.app_id.as_deref().and_then(|id| {
            let all = profiles::current();
            let p = all.for_app(id, None).into_iter().find(|p| p.self_mic.is_some())?;
            Some(mute::Reader { mic: p.self_mic.clone()?, links: p.links.clone() })
        });
        if let (Some(source), Some(id)) = (source, window.app_id.clone()) {
            let (e, w, muted) = (self.clone(), window.clone(), muted.clone());
            mute::watch(source, id, stop.clone(), move |m| {
                muted.store(m, Ordering::Relaxed);
                e.emit(Event::MuteStatus { window: w.clone(), muted: m });
            });
        }
        // Who is in the call and who speaks, from the call app's window: told to the host as it changes, names the
        // voices after the call.
        if let Some(id) = window.app_id.clone() {
            participants::watch(id, dir.clone(), std::time::Instant::now(), stop.clone(), people.clone());
            rt.spawn(self.clone().tell_people(window.clone(), meta.id.clone(), people, stop.clone()));
        }
        let e = self.clone();
        rt.spawn(async move {
            // The other side's voices are told apart as the call goes; the pass after it only clusters them.
            let (voices_tx, voices_rx) = std::sync::mpsc::channel();
            let vdir = dir.clone();
            let voices = std::thread::spawn(move || diarize::during(voices_rx, &vdir));
            let result = capture::record(&dir, cfg.mic_device.clone(), cfg.voice_hq, stop.clone(), live_tx, voices_tx, muted, paused).await;
            // However it ended: what watches the call stops with it.
            stop.cancel();
            // The capture is closed and its files are whole, so the next recording may start right now, while this one's
            // last lines, voices and transcript go on behind it.
            e.0.finishing.lock().unwrap().push((meta.id.clone(), sending));
            let meta = update_meta(&dir, |m| m.ended_at = Some(now())).unwrap_or(meta);
            {
                let mut rec = e.0.rec.lock().unwrap();
                let over = rec.as_mut().and_then(|r| r.stop_timer.take()).map(|t| t.cancel());
                *rec = None;
                drop(rec);
                // Stopped from afar (the portal) while the app had already let go of the mic: as in `stop_recording`.
                if over.is_some() {
                    e.close_window(&window.id);
                }
            }
            e.emit(Event::CaptureEnded { window: window.clone(), recording_id: meta.id.clone() });
            let _ = tokio::task::spawn_blocking(move || voices.join()).await;
            // The capture dropped its end: the live thread finishes the turn it is on and stops, before the pass after
            // the call needs Whisper. Its sender gets one last try.
            if let Some((worker, sender)) = live {
                let _ = tokio::task::spawn_blocking(move || worker.join()).await;
                let _ = sender.await;
            }
            e.0.finishing.lock().unwrap().retain(|(id, _)| *id != meta.id);
            let warning = match &result {
                Ok((m, s)) if *m < 0.001 && *s < 0.001 => Some("No sound was captured. Check the Microphone and System Audio Recording permissions in System Settings → Privacy & Security.".to_string()),
                Ok((m, _)) if *m < 0.001 => Some("The microphone captured nothing. Check the Microphone permission.".to_string()),
                Ok((_, s)) if *s < 0.001 => Some("The call's audio wasn't captured. Check the System Audio Recording permission.".to_string()),
                _ => None,
            };
            let silent = match &result {
                Ok((m, s)) if *m < 0.001 && *s < 0.001 => Some(Silent::Both),
                Ok((m, _)) if *m < 0.001 => Some(Silent::Microphone),
                Ok((_, s)) if *s < 0.001 => Some(Silent::SystemAudio),
                _ => None,
            };
            let error = result.as_ref().err().map(|e| e.to_string());
            e.emit(Event::RecordingEnded { window, recording_id: meta.id.clone(), warning, silent, error: error.clone() });
            match error {
                None => e.process(dir).await,
                Some(m) => e.report(&dir, "capture_failed", &m).await,
            }
            e.0.active.fetch_sub(1, Ordering::Relaxed);
        });
    }

    /// Who is in the call (`participants.update`) and who the app shows speaking (`speaker.on`), when they change.
    /// And the call's name, when its window shows one it didn't have (`meeting-updated`): Meet names the tab after the
    /// calendar event once the call has loaded, not always by the time it takes the mic.
    async fn tell_people(self, mut window: Window, id: String, people: participants::Latest, stop: CancellationToken) {
        let mut last: Option<api::Participants> = None;
        let mut speaking: Vec<String> = vec![];
        while !stop.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let Some((now, title)) = people.lock().unwrap().as_ref().map(|l| (l.participants(), l.title.clone())) else { continue };
            let named = title.as_deref().and_then(recordem_desktop::meeting_title);
            if named.is_some() && named != window.title.as_deref().and_then(recordem_desktop::meeting_title) {
                window.title = title;
                if let Some(r) = self.0.rec.lock().unwrap().as_mut().filter(|r| r.id == id) {
                    r.window.title = window.title.clone();
                }
                if let Some(w) = self.0.windows.lock().unwrap().get_mut(&window.id) {
                    w.title = window.title.clone();
                }
                self.emit(Event::MeetingUpdated { window: window.clone() });
            }
            if last.as_ref().is_none_or(|l| api::Participants { t_ms: now.t_ms, ..l.clone() } != now) {
                let data = serde_json::to_value(&now).unwrap_or_default();
                self.emit(Event::RealtimeEvent { window: window.clone(), recording_id: id.clone(), event: "participants.update".into(), data });
                let on: Vec<String> = now.people.iter().filter(|p| p.speaking).map(|p| p.name.clone()).collect();
                if on != speaking {
                    let data = serde_json::json!({ "t_ms": now.t_ms, "names": on });
                    self.emit(Event::RealtimeEvent { window: window.clone(), recording_id: id.clone(), event: "speaker.on".into(), data });
                    speaking = on;
                }
                last = Some(now);
            }
        }
    }

    fn with_rec<T>(&self, window_id: &str, f: impl FnOnce(&mut Rec) -> T) -> anyhow::Result<T> {
        let mut rec = self.0.rec.lock().unwrap();
        match rec.as_mut() {
            Some(r) if r.window.id == window_id => Ok(f(r)),
            _ => anyhow::bail!("{window_id} isn't being recorded"),
        }
    }

    pub fn stop_recording(&self, window_id: &str) -> anyhow::Result<()> {
        let over = self.with_rec(window_id, |r| {
            r.stop.cancel();
            r.stop_timer.take().map(|t| t.cancel()).is_some()
        })?;
        // The call app had let go of the mic, so its call is over too. Nobody else would close the window any more, and
        // while it is there that app's next call goes unnoticed.
        if over {
            self.close_window(window_id);
        }
        Ok(())
    }

    pub fn pause_recording(&self, window_id: &str) -> anyhow::Result<()> {
        self.with_rec(window_id, |r| r.paused.store(true, Ordering::Relaxed))
    }

    pub fn resume_recording(&self, window_id: &str) -> anyhow::Result<()> {
        self.with_rec(window_id, |r| r.paused.store(false, Ordering::Relaxed))
    }

    pub fn set_muted(&self, on: bool) {
        let window = self.0.rec.lock().unwrap().as_ref().map(|r| {
            r.muted.store(on, Ordering::Relaxed);
            r.window.clone()
        });
        if let Some(w) = window {
            self.emit(Event::MuteStatus { window: w, muted: on });
        }
    }

    /// The token for a recording started without one, or a fresh one for one whose token expired: the recording
    /// going on sends with it right away; one already over is transcribed (if needed) and sent.
    pub fn set_upload_token(&self, recording_id: &str, token: &str) -> anyhow::Result<()> {
        if let Some(r) = recordem_desktop::token_recording(token) {
            anyhow::ensure!(r == recording_id, "the upload token is for recording {r}, not {recording_id}");
        }
        let dir = config::recordings_dir().join(recording_id);
        anyhow::ensure!(dir.join("meta.json").exists(), "no recording {recording_id} on this computer");
        let cfg = config::load();
        // A token asked for before someone else signed in may only get here now.
        let meta = try_update_meta(&dir, |m| {
            anyhow::ensure!(m.pass().is_theirs(&cfg), "{}", api::Held::Owner);
            (m.upload_token, m.token_server) = (Some(token.to_string()), Some(cfg.api_url.clone()));
            Ok(())
        })?;
        let live = self.0.rec.lock().unwrap().as_ref().filter(|r| r.id == recording_id).map(|r| r.token.clone());
        let live = live.or_else(|| self.0.finishing.lock().unwrap().iter().find(|(id, _)| id == recording_id).map(|(_, t)| t.clone()));
        match live {
            Some(t) => *t.lock().unwrap() = meta.pass(),
            None if !dir.join("sent").exists() && meta.ended_at.is_some() => {
                let e = self.clone();
                self.0.rt.spawn(async move { e.process(dir).await });
            }
            None => {}
        }
        Ok(())
    }

    /// Recordings without an owner become `owner`'s, who is the one signed in. A token they had was someone's: gone, and
    /// so is what the host had linked them to, when it gives other `metadata`. In one write, or a restart in between
    /// would find them half claimed.
    pub fn claim_recordings(&self, ids: &[String], owner: &str, metadata: Option<&serde_json::Value>) -> anyhow::Result<()> {
        anyhow::ensure!(!owner.is_empty() && config::load().owner.as_deref() == Some(owner), "only whoever is signed in can claim recordings");
        for id in ids {
            let id_ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
            anyhow::ensure!(id_ok, "not a recording: {id}");
            try_update_meta(&config::recordings_dir().join(id), |m| {
                anyhow::ensure!(m.owner.as_deref().is_none_or(|o| o == owner), "recording {id} is someone else's");
                if m.owner.is_none() {
                    (m.owner, m.upload_token, m.token_server) = (Some(owner.into()), None, None);
                    if let Some(new) = metadata {
                        (m.metadata, m.meeting_id, m.title) = (new.clone(), None, None);
                    }
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    // --- after a recording ------------------------------------------------------------------------------------------

    fn status(&self, id: &str, status: UploadStatus, progress: Option<u32>, error: Option<String>) {
        self.emit(Event::UploadStatus { recording_id: id.into(), status, progress, error });
    }

    /// Tells the server the recording failed for good (best effort: with no usable token, only the host knows).
    async fn report(&self, dir: &Path, reason: &str, message: &str) {
        let Ok(meta) = read_json::<Meta>(&dir.join("meta.json")) else { return };
        let Ok(target) = meta.pass().target() else { return };
        if let Err(e) = api::report_failure(&target, &meta.id, reason, message).await {
            eprintln!("failure of {} not reported: {e}", meta.id);
        }
    }

    /// Transcribe (unless already done) and send one recording directory. One at a time.
    async fn process(&self, dir: PathBuf) {
        let Some(id) = dir.file_name().map(|n| n.to_string_lossy().to_string()) else { return };
        {
            let mut busy = self.0.busy.lock().unwrap();
            // Still winding down: `run` gets here itself once it's done.
            if busy.contains(&id) || self.0.finishing.lock().unwrap().iter().any(|(f, _)| *f == id) {
                return;
            }
            busy.push(id.clone());
        }
        let _turn = self.0.queue.lock().await;
        loop {
            let tried = self.process_one(&id, &dir).await;
            let mut busy = self.0.busy.lock().unwrap();
            // A token that came while this one was being worked on found it busy: it is used now, or nobody would.
            if let Some(tried) = tried
                && read_json::<Meta>(&dir.join("meta.json")).is_ok_and(|m| m.upload_token != tried && m.pass().target().is_ok())
            {
                continue;
            }
            busy.retain(|b| b != &id);
            break;
        }
    }

    /// The token it had, when it stopped to wait for a good one.
    async fn process_one(&self, id: &str, dir: &Path) -> Option<Option<String>> {
        if dir.join("sent").exists() {
            return None;
        }
        let failed = |message: String| {
            // Another engine was at it too (the app closed and opened again while its last one was finishing), and sent it.
            if dir.join("sent").exists() {
                self.status(id, UploadStatus::Done, Some(1000), None);
            } else {
                self.status(id, UploadStatus::Failed, None, Some(message));
            }
            None
        };
        let meta: Meta = match read_json(&dir.join("meta.json")) {
            Ok(m) => m,
            Err(e) => return failed(format!("unreadable recording: {e}")),
        };
        let tpath = dir.join("transcript.json");
        let transcript: api::Transcript = match read_json(&tpath) {
            Ok(t) => t,
            Err(_) => {
                let progress = Arc::new(AtomicU32::new(0));
                self.status(id, UploadStatus::Transcribing, Some(0), None);
                let ticker = {
                    let (e, p, id) = (self.clone(), progress.clone(), id.to_string());
                    self.0.rt.spawn(async move {
                        loop {
                            tokio::time::sleep(Duration::from_secs(1)).await;
                            e.status(&id, UploadStatus::Transcribing, Some(p.load(Ordering::Relaxed)), None);
                        }
                    })
                };
                let (d, lang) = (dir.to_path_buf(), meta.language.clone());
                let c = config::load();
                let (vocabulary, engine) = (c.vocabulary, c.asr_final);
                let model = format!("{} + silero vad + pyannote", asr::describe(&engine));
                let p = progress.clone();
                let segs = tokio::task::spawn_blocking(move || -> anyhow::Result<_> {
                    let f = capture::files(&d);
                    transcribe::run(&capture::read(&f.mic)?, &capture::read(&f.system)?, diarize::found(&d), &lang, &vocabulary, &engine, &p)
                })
                .await;
                ticker.abort();
                let mut segments = match segs.map_err(anyhow::Error::from).and_then(|r| r) {
                    Ok(s) => s,
                    Err(e) => {
                        let m = format!("transcription failed: {e}");
                        self.report(dir, "transcription_failed", &m).await;
                        return failed(m);
                    }
                };
                // Names for the lines, from who the call app showed speaking.
                let speakers = participants::name_lines(&participants::read(dir), &mut segments);
                let t = api::Transcript { ended_at: meta.ended_at.clone().unwrap_or_else(now), language: Some(spoken(&segments)), model: Some(model), segments, speakers };
                if let Err(e) = write_json(&tpath, &t) {
                    return failed(e.to_string());
                }
                t
            }
        };
        let cfg = config::load();
        // From the disk again: transcribing takes minutes, and the token often arrives meanwhile.
        let pass = read_json(&dir.join("meta.json")).unwrap_or(meta).pass();
        if let Err(held) = pass.target() {
            self.status(id, UploadStatus::Waiting, None, Some(held.to_string()));
            return Some(pass.token);
        }
        self.status(id, UploadStatus::Uploading, Some(1000), None);
        // The text first (the part that matters), then the audio: the whole call, and your own voice in high quality,
        // unless the person sends no audio (`send_audio`). All idempotent, so a retry resends everything. Each asks again
        // whether it may go: uploading an hour of audio takes minutes, and someone else can have signed in meanwhile.
        let sent = async {
            api::deliver(&pass.target()?, id, &transcript).await?;
            if cfg.send_audio {
                let d = dir.to_path_buf();
                let (mix, voice) = tokio::task::spawn_blocking(move || -> anyhow::Result<_> { Ok((capture::call_m4a(&d)?, capture::voice_m4a(&d)?)) }).await??;
                api::upload_track(&pass.target()?, id, "mix", &mix).await?;
                if let Some(v) = voice {
                    api::upload_track(&pass.target()?, id, "mic_hq", &v).await?;
                }
            }
            // The reader's broken snapshots, when allowed: a failure here doesn't hold the recording back.
            if cfg.share_reader_dumps {
                for (name, bytes) in dumps::all(dir) {
                    if let Err(e) = api::put_reader_dump(&pass.target()?, id, &name, bytes).await {
                        eprintln!("reader dump {name} not sent: {e}");
                    }
                }
            }
            anyhow::Ok(())
        }
        .await;
        match sent {
            Ok(()) => {
                let _ = std::fs::write(dir.join("sent"), now());
                if !cfg.keep_audio {
                    let f = capture::files(dir);
                    for p in [f.mic, f.system, f.mic_hq, dir.join("call.m4a"), dir.join("voice.m4a")] {
                        let _ = std::fs::remove_file(p);
                    }
                }
                self.status(id, UploadStatus::Done, Some(1000), None);
            }
            Err(e) if e.is::<api::Unauthorized>() || e.is::<api::Held>() => {
                self.status(id, UploadStatus::Waiting, None, Some(e.to_string()));
                return Some(pass.token);
            }
            Err(e) => self.status(id, UploadStatus::Failed, None, Some(format!("couldn't send it ({e}); it stays on this computer and is tried again at the next start"))),
        }
        None
    }

    /// Recordings not sent yet (no `sent` marker), oldest first; the one being recorded isn't one.
    fn unsent(&self) -> Vec<PathBuf> {
        let Ok(rd) = std::fs::read_dir(config::recordings_dir()) else { return vec![] };
        let current = self.0.rec.lock().unwrap().as_ref().map(|r| r.id.clone());
        let mut v: Vec<PathBuf> = rd
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.join("meta.json").exists() && !p.join("sent").exists())
            .filter(|p| current.as_deref() != p.file_name().and_then(|n| n.to_str()))
            .collect();
        v.sort();
        v
    }

    pub fn pending(&self) -> Vec<Pending> {
        self.unsent()
            .into_iter()
            .filter_map(|d| read_json::<Meta>(&d.join("meta.json")).ok())
            .map(|m| {
                let mut metadata = m.metadata.clone();
                // Recordings the app made before the engine: what it knew, for the host to create them on the server.
                if metadata.is_null() && (m.meeting_id.is_some() || m.title.is_some()) {
                    metadata = serde_json::json!({ "meeting_id": m.meeting_id, "title": m.title });
                }
                Pending {
                    recording_id: m.id.clone(),
                    window: m.call.window(m.window_id.as_deref().unwrap_or("")),
                    started_at: m.started_at.clone(),
                    ended_at: m.ended_at.clone(),
                    owner: m.owner.clone(),
                    needs_token: m.pass().target().is_err(),
                    metadata,
                }
            })
            .collect()
    }

    /// At `init`: finish whatever an earlier run left behind (quit mid-transcription, offline, …).
    async fn resume(&self) {
        for dir in self.unsent() {
            let meta: Option<Meta> = read_json(&dir.join("meta.json")).ok();
            // A recording without an end was cut short by a crash: its audio is still usable up to where it stopped,
            // but hound leaves the header unfinished; skip it rather than send half a file silently.
            if meta.as_ref().map(|m| m.ended_at.is_none()).unwrap_or(true) {
                continue;
            }
            self.process(dir).await;
        }
    }

    // --- dictation --------------------------------------------------------------------------------------------------

    /// Loads `model` and keeps it ready, so a short phrase comes back fast; None lets it go.
    pub fn prepare_dictation(&self, model: Option<String>) -> anyhow::Result<()> {
        self.0.dictation.prepare(model)
    }

    pub fn start_dictation(&self, p: &recordem_desktop::StartDictation) -> anyhow::Result<()> {
        self.0.dictation.start(p, self.0.emit.clone())
    }

    pub fn stop_dictation(&self, id: u64) {
        self.0.dictation.stop(id)
    }

    pub fn cancel_dictation(&self, id: u64) {
        self.0.dictation.cancel(id)
    }

    // --- permissions, devices, models -------------------------------------------------------------------------------

    pub fn permissions(&self) -> Vec<PermissionItem> {
        permissions::all().into_iter().map(permissions::Item::public).collect()
    }

    /// Tells the host each permission's status at the start and whenever it changes (granted in System Settings…).
    fn watch_permissions(&self) {
        let e = self.clone();
        self.0.rt.spawn(async move {
            let mut last: Vec<PermissionItem> = vec![];
            loop {
                let now = tokio::task::spawn_blocking(permissions::all).await.unwrap_or_default();
                for i in now.into_iter().map(permissions::Item::public) {
                    if !last.iter().any(|l| l.permission == i.permission && l.status == i.status) {
                        e.emit(Event::PermissionStatus { permission: i.permission, status: i.status });
                    }
                    last.retain(|l| l.permission != i.permission);
                    last.push(i);
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        });
    }

    pub async fn request_permission(&self, p: recordem_desktop::Permission) {
        let _ = tokio::task::spawn_blocking(move || permissions::request(permissions::id(p))).await;
    }

    pub fn open_permission_settings(&self, p: recordem_desktop::Permission) {
        permissions::open_settings(permissions::id(p));
    }

    pub fn list_devices(&self) -> Vec<String> {
        capture::mics()
    }

    /// Downloads the speech models, telling the host how far along it is.
    pub fn download_models(&self) {
        let e = self.clone();
        self.0.rt.spawn(async move {
            let done = Arc::new(AtomicU64::new(0));
            let total = models::total();
            let ticker = {
                let (e, done) = (e.clone(), done.clone());
                tokio::spawn(async move {
                    loop {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        e.emit(Event::ModelDownload { model: None, done: done.load(Ordering::Relaxed), total, ready: false, error: None });
                    }
                })
            };
            let r = models::download(done.clone()).await;
            ticker.abort();
            let error = r.err().map(|e| e.to_string());
            e.emit(Event::ModelDownload { model: None, done: done.load(Ordering::Relaxed), total, ready: error.is_none(), error });
        });
    }

    /// The models a person can pick, and which are here.
    pub fn list_models(&self) -> Vec<recordem_desktop::ModelInfo> {
        models::CATALOG
            .iter()
            .map(|m| recordem_desktop::ModelInfo {
                id: m.id.into(),
                name: m.name.into(),
                about: m.about.into(),
                size: m.size,
                speed: m.speed,
                installed: models::installed(m),
            })
            .collect()
    }

    /// Downloads one model of the list, telling the host how far along it is (`model-download` with its id).
    pub fn download_model(&self, id: &str) -> anyhow::Result<()> {
        let m = models::find(id).ok_or_else(|| anyhow::anyhow!("unknown model {id:?}"))?;
        let cancel = CancellationToken::new();
        {
            let mut downloads = self.0.downloads.lock().unwrap();
            if downloads.contains_key(m.id) {
                return Ok(());
            }
            downloads.insert(m.id.into(), cancel.clone());
        }
        let e = self.clone();
        self.0.rt.spawn(async move {
            let model = Some(m.id.to_string());
            let (done, total) = (Arc::new(AtomicU64::new(0)), m.size);
            let ticker = {
                let (e, done, model) = (e.clone(), done.clone(), model.clone());
                tokio::spawn(async move {
                    loop {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        e.emit(Event::ModelDownload { model: model.clone(), done: done.load(Ordering::Relaxed), total, ready: false, error: None });
                    }
                })
            };
            let r = models::download_one(m, done.clone(), cancel).await;
            ticker.abort();
            e.0.downloads.lock().unwrap().remove(m.id);
            let error = r.err().map(|e| e.to_string());
            e.emit(Event::ModelDownload { model, done: done.load(Ordering::Relaxed), total, ready: error.is_none(), error });
        });
        Ok(())
    }

    pub fn cancel_model_download(&self, id: &str) {
        if let Some(c) = models::find(id).and_then(|m| self.0.downloads.lock().unwrap().get(m.id).cloned()) {
            c.cancel();
        }
    }

    pub fn delete_model(&self, id: &str) -> anyhow::Result<()> {
        let m = models::find(id).ok_or_else(|| anyhow::anyhow!("unknown model {id:?}"))?;
        anyhow::ensure!(!self.0.downloads.lock().unwrap().contains_key(m.id), "{} is downloading", m.name);
        models::delete(m)
    }

    /// Stops the recording going on, and waits for it and every recording in line to be processed.
    pub async fn shutdown(&self) {
        let stop = self.0.rec.lock().unwrap().as_ref().map(|r| r.stop.clone());
        if let Some(s) = stop {
            s.cancel();
        }
        loop {
            let idle = self.0.active.load(Ordering::Relaxed) == 0 && self.0.busy.lock().unwrap().is_empty();
            if idle {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(id: &str) -> Meta {
        Meta { id: id.into(), meeting_id: None, title: None, call: Call::default(), started_at: now(), ended_at: None, language: "en".into(), window_id: None, upload_token: None, token_server: None, owner: None, metadata: serde_json::Value::Null }
    }

    #[test]
    fn mic_changes_are_by_app() {
        let app = |id: &str| anlg_detect::InstalledApp { id: id.into(), name: id.into() };
        let ids = |l: Vec<anlg_detect::InstalledApp>| l.into_iter().map(|a| a.id).collect::<Vec<_>>();
        let (started, stopped) = mic_changes(&[app("com.apple.Music"), app("com.google.Chrome")], &[app("com.google.Chrome"), app("us.zoom.xos")]);
        assert_eq!((ids(started), ids(stopped)), (vec!["us.zoom.xos".to_string()], vec!["com.apple.Music".to_string()]));
    }

    #[test]
    fn the_end_and_the_token_arriving_together_are_both_kept() {
        let dir = std::env::temp_dir().join(format!("recordem-meta-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for _ in 0..200 {
            write_json(&dir.join("meta.json"), &meta("a")).unwrap();
            std::thread::scope(|s| {
                s.spawn(|| update_meta(&dir, |m| m.ended_at = Some(now())).unwrap());
                s.spawn(|| update_meta(&dir, |m| m.upload_token = Some("t".into())).unwrap());
            });
            let m: Meta = read_json(&dir.join("meta.json")).unwrap();
            assert!(m.ended_at.is_some() && m.upload_token.is_some());
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Recording `app`'s call, which let go of the microphone a moment ago.
    fn in_grace(e: &Engine, app: &str) -> (Window, CancellationToken) {
        let w = e.new_window(Window { app_id: Some(app.into()), platform: Some("zoom".into()), ..Default::default() });
        let stop = CancellationToken::new();
        *e.0.rec.lock().unwrap() = Some(Rec { id: "r".into(), window: w.clone(), stop: stop.clone(), token: Default::default(), muted: Default::default(), paused: Default::default(), stop_timer: Some(CancellationToken::new()) });
        (w, stop)
    }

    /// The engine's settings are the process's: the tests that set who is signed in take turns.
    static SETTINGS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    /// An API that only counts what it is asked: "PUT /v1/recordings/…".
    async fn server(asked: Arc<Mutex<Vec<String>>>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let asked = asked.clone();
                tokio::spawn(async move {
                    let mut b = [0u8; 2048];
                    let n = s.read(&mut b).await.unwrap_or(0);
                    asked.lock().unwrap().push(String::from_utf8_lossy(&b[..n]).lines().next().unwrap_or_default().into());
                    let _ = s.write_all(b"HTTP/1.1 503 Not now\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
                });
            }
        });
        at
    }

    /// Ana left a transcribed recording with a good token. Whoever opens the app next, on whatever server, nothing of it
    /// leaves this computer until it is her, on hers.
    #[tokio::test]
    async fn at_the_start_a_recording_left_behind_goes_to_nobody_else() {
        let _turn = SETTINGS.lock().await;
        let dir = std::env::temp_dir().join(format!("recordem-owner-{}", uuid::Uuid::new_v4()));
        let (hers, his): (Arc<Mutex<Vec<String>>>, Arc<Mutex<Vec<String>>>) = Default::default();
        let (a, b) = (server(hers.clone()).await, server(his.clone()).await);
        let sign_in = |owner: &str, at: &str| config::apply(&Settings { data_dir: Some(dir.to_string_lossy().into()), api_url: Some(at.into()), owner: Some(owner.into()), ..Default::default() });
        sign_in("ana", &a);
        let r = config::recordings_dir().join("r");
        std::fs::create_dir_all(&r).unwrap();
        write_json(&r.join("meta.json"), &Meta { ended_at: Some(now()), upload_token: Some("x.e30.x".into()), token_server: Some(a.clone()), owner: Some("ana".into()), ..meta("r") }).unwrap();
        write_json(&r.join("transcript.json"), &api::Transcript { ended_at: now(), language: None, model: None, segments: vec![], speakers: vec![] }).unwrap();

        for (owner, at) in [("bia", &b), ("bia", &a), ("", &a), ("ana", &b)] {
            sign_in(owner, at);
            let said: Arc<Mutex<Vec<UploadStatus>>> = Default::default();
            let heard = said.clone();
            let e = Engine::new(move |ev| if let Event::UploadStatus { status, .. } = ev { heard.lock().unwrap().push(status) });
            e.resume().await;
            e.report(&r, "other", "x").await;
            assert_eq!(*said.lock().unwrap(), [UploadStatus::Waiting], "{owner} at {at}");
            assert!(e.pending()[0].needs_token);
            assert_eq!(e.set_upload_token("r", "y.e30.y").is_ok(), owner == "ana", "a token of {owner}");
            assert!(hers.lock().unwrap().is_empty() && his.lock().unwrap().iter().all(|_| owner == "ana"), "{owner} at {at}");
        }
        assert!(his.lock().unwrap().len() <= 1);

        // Her, on her server, with a token of it.
        write_json(&r.join("meta.json"), &Meta { ended_at: Some(now()), upload_token: Some("x.e30.x".into()), token_server: Some(a.clone()), owner: Some("ana".into()), ..meta("r") }).unwrap();
        sign_in("ana", &a);
        Engine::new(|_| {}).resume().await;
        assert!(hers.lock().unwrap().iter().any(|l| l.starts_with("PUT /v1/recordings/r/transcript")), "{hers:?}");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Between the click and the engine someone else signed in: no recording is made in their name, nor left half made.
    #[tokio::test]
    async fn a_recording_starts_only_for_whom_it_was_meant() {
        let _turn = SETTINGS.lock().await;
        let dir = std::env::temp_dir().join(format!("recordem-start-{}", uuid::Uuid::new_v4()));
        let e = Engine::new(|_| {});
        for (now, meant) in [("bia", "ana"), ("", "ana"), ("bia", "")] {
            config::apply(&Settings { data_dir: Some(dir.to_string_lossy().into()), owner: Some(now.into()), ..Default::default() });
            let start = StartRecording { window_id: e.prepare_desktop_audio_recording(), recording_id: Some("r".into()), owner: Some(meant.into()), ..Default::default() };
            let refused = e.start_recording(&start).unwrap_err().to_string();
            assert!(refused.contains("someone else signed in"), "{now:?} for {meant:?}: {refused}");
            assert!(e.0.rec.lock().unwrap().is_none() && !config::recordings_dir().join("r").exists());
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn only_whoever_is_signed_in_claims_and_only_what_is_nobodys() {
        let _turn = SETTINGS.lock().await;
        let dir = std::env::temp_dir().join(format!("recordem-claim-{}", uuid::Uuid::new_v4()));
        config::apply(&Settings { data_dir: Some(dir.to_string_lossy().into()), owner: Some("bia".into()), ..Default::default() });
        for (id, owner) in [("old", None), ("hers", Some("ana"))] {
            let d = config::recordings_dir().join(id);
            std::fs::create_dir_all(&d).unwrap();
            write_json(&d.join("meta.json"), &Meta { owner: owner.map(String::from), upload_token: Some("x.e30.x".into()), ended_at: Some(now()), meeting_id: Some("hers".into()), metadata: serde_json::json!({ "meeting_id": "hers" }), ..meta(id) }).unwrap();
        }
        let e = Engine::new(|_| {});
        assert!(e.claim_recordings(&["old".into()], "ana", None).is_err(), "she isn't here");
        assert!(e.claim_recordings(&["hers".into()], "bia", None).is_err());
        assert!(e.claim_recordings(&["../old".into()], "bia", None).is_err());
        e.claim_recordings(&["old".into()], "bia", Some(&serde_json::json!({ "title": "Theirs now" }))).unwrap();
        let m: Meta = read_json(&config::recordings_dir().join("old/meta.json")).unwrap();
        assert_eq!((m.owner.as_deref(), m.upload_token), (Some("bia"), None), "with a token of someone before nothing is sent");
        // As the next run finds it.
        let left = Engine::new(|_| {}).pending().into_iter().find(|p| p.recording_id == "old").unwrap();
        assert_eq!(left.metadata, serde_json::json!({ "title": "Theirs now" }), "no link to the meeting it had");
        assert_eq!(read_json::<Meta>(&config::recordings_dir().join("hers/meta.json")).unwrap().owner.as_deref(), Some("ana"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn an_app_whose_recording_ended_in_the_grace_gets_its_next_call_noticed() {
        let said: Arc<Mutex<Vec<String>>> = Default::default();
        let heard = said.clone();
        let e = Engine::new(move |ev| match ev {
            Event::MeetingClosed { window } => heard.lock().unwrap().push(format!("closed {}", window.id)),
            Event::MeetingDetected { window } => heard.lock().unwrap().push(format!("detected {}", window.id)),
            _ => {}
        });
        // A call in another app takes over.
        let (zoom, stop) = in_grace(&e, "us.zoom.xos");
        let meet = e.new_window(Window { app_id: Some("com.google.Chrome".into()), platform: Some("google_meet".into()), ..Default::default() });
        e.detected(meet.clone());
        assert!(stop.is_cancelled());
        assert_eq!(*said.lock().unwrap(), [format!("closed {}", zoom.id), format!("detected {}", meet.id)]);
        assert!(e.windows_of("us.zoom.xos").is_empty(), "or its next call would be taken for this one");
        // The person stops it.
        let (zoom, stop) = in_grace(&e, "us.zoom.xos");
        e.stop_recording(&zoom.id).unwrap();
        assert!(stop.is_cancelled() && e.windows_of("us.zoom.xos").is_empty());
        // Stopped in the middle of the call, its window stays until the app lets go.
        let (zoom, _) = in_grace(&e, "us.zoom.xos");
        e.0.rec.lock().unwrap().as_mut().unwrap().stop_timer = None;
        e.stop_recording(&zoom.id).unwrap();
        assert_eq!(e.windows_of("us.zoom.xos").len(), 1);
    }

    /// Two calls back to back, as `run` leaves them: the first winds down (its token arriving then must not start its
    /// transcription early), the second is already being recorded, and muting one is not muting the other.
    #[tokio::test]
    async fn a_call_winding_down_doesnt_touch_the_next_one() {
        let _turn = SETTINGS.lock().await;
        let dir = std::env::temp_dir().join(format!("recordem-two-{}", uuid::Uuid::new_v4()));
        config::apply(&Settings { data_dir: Some(dir.to_string_lossy().into()), ..Default::default() });
        let said: Arc<Mutex<Vec<Event>>> = Default::default();
        let heard = said.clone();
        let e = Engine::new(move |ev| heard.lock().unwrap().push(ev));
        config::apply(&Settings { owner: Some("ana".into()), ..Default::default() });
        let first = config::recordings_dir().join("first");
        std::fs::create_dir_all(&first).unwrap();
        write_json(&first.join("meta.json"), &Meta { ended_at: Some(now()), owner: Some("ana".into()), ..meta("first") }).unwrap();
        let token: live::Token = Default::default();
        e.0.finishing.lock().unwrap().push(("first".into(), token.clone()));
        let (muted, stop) = (Arc::new(AtomicBool::new(false)), CancellationToken::new());
        *e.0.rec.lock().unwrap() = Some(Rec { id: "second".into(), window: Window { id: "w2".into(), ..Default::default() }, stop: stop.clone(), token: Default::default(), muted: muted.clone(), paused: Default::default(), stop_timer: None });
        e.set_muted(true);

        e.set_upload_token("first", "a.e30.b").unwrap();
        e.process(first.clone()).await;
        assert_eq!(token.lock().unwrap().token.as_deref(), Some("a.e30.b"), "the first call's last live lines go with it");
        assert_eq!(read_json::<Meta>(&first.join("meta.json")).unwrap().upload_token.as_deref(), Some("a.e30.b"));
        assert!(!said.lock().unwrap().iter().any(|e| matches!(e, Event::UploadStatus { .. })), "not transcribed while it winds down");
        assert!(muted.load(Ordering::Relaxed) && !stop.is_cancelled());
        assert_eq!(e.pending().iter().map(|p| p.recording_id.as_str()).collect::<Vec<_>>(), ["first"]);
        let _ = std::fs::remove_dir_all(dir);
    }
}
