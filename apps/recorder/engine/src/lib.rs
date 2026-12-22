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
mod calls;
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
mod outbox;
mod participants;
pub mod permissions;
mod profiles;
mod store;
mod transcribe;
mod vbx;

use recordem_desktop::{Event, PermissionItem, Ready, Settings, Silent, StartRecording, Window};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use store::{Call, Meta, try_update_meta, update_meta, write_json};
use tokio_util::sync::CancellationToken;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// After the call app lets go of the mic, wait this long before stopping (a reconnect or device switch is not the end).
const STOP_GRACE_SECS: u64 = 45;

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
        self.recover(); // before `pending` below: the host asks for the tokens they need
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
            let silent = match &result {
                Ok((m, s)) if *m < 0.001 && *s < 0.001 => Some(Silent::Both),
                Ok((m, _)) if *m < 0.001 => Some(Silent::Microphone),
                Ok((_, s)) if *s < 0.001 => Some(Silent::SystemAudio),
                _ => None,
            };
            let warning = silent.as_ref().map(|s| match s {
                Silent::Both => "No sound was captured. Check the Microphone and System Audio Recording permissions in System Settings → Privacy & Security.",
                Silent::Microphone => "The microphone captured nothing. Check the Microphone permission.",
                Silent::SystemAudio => "The call's audio wasn't captured. Check the System Audio Recording permission.",
            }).map(String::from);
            // A capture that failed midway still leaves the call up to there, to be sent like any other.
            let (warning, error) = match result.err().map(|e| e.to_string()) {
                Some(m) if capture::length(&dir) >= Duration::from_secs(1) => (Some(format!("The recording stopped before the call did: {m}")), None),
                error => (warning, error),
            };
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
    use recordem_desktop::UploadStatus;
    use store::read_json;

    fn meta(id: &str) -> Meta {
        Meta { id: id.into(), meeting_id: None, title: None, call: Call::default(), started_at: now(), ended_at: None, language: "en".into(), window_id: None, upload_token: None, token_server: None, owner: None, metadata: serde_json::Value::Null }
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

    /// The app died in the middle of a call: at the next start what was recorded is there to be sent, and what another
    /// engine is still recording is left alone.
    #[tokio::test]
    async fn a_recording_cut_short_by_a_crash_is_kept() {
        let _turn = SETTINGS.lock().await;
        let dir = std::env::temp_dir().join(format!("recordem-crash-{}", uuid::Uuid::new_v4()));
        config::apply(&Settings { data_dir: Some(dir.to_string_lossy().into()), owner: Some(String::new()), ..Default::default() });
        for (id, minutes) in [("cut", 10), ("going", 0)] {
            let d = config::recordings_dir().join(id);
            std::fs::create_dir_all(&d).unwrap();
            write_json(&d.join("meta.json"), &Meta { started_at: "2026-12-21T10:00:00+00:00".into(), ..meta(id) }).unwrap();
            let f = capture::files(&d);
            for p in [&f.mic, &f.system] {
                capture::write_wav(p, &vec![0.1; 90 * capture::RATE as usize]).unwrap();
                std::fs::File::options().write(true).open(p).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(60 * minutes)).unwrap();
            }
        }
        let e = Engine::new(|_| {});
        assert_eq!(e.recover(), [config::recordings_dir().join("cut")]);
        let end = |id: &str| read_json::<Meta>(&config::recordings_dir().join(id).join("meta.json")).unwrap().ended_at;
        assert_eq!((end("cut").as_deref(), end("going")), (Some("2026-12-21T10:01:30+00:00"), None));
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
