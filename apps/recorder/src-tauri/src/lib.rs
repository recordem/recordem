// Recordem recorder: the menu-bar app around the Recordem engine. The engine (recordem-desktop, a sidecar, driven
// through the Desktop SDK's client like any other app would) notices calls, records, transcribes and sends; the app asks
// the API what a call is, asks you whether to record it, creates the recording with an upload token for the engine, and
// tells you when the notes are ready.
//
// What goes on at once is kept apart: the recording going on, the call being asked about, and every earlier recording
// on its way to its notes (jobs.rs). The last ones never take the screen, so the next call is one click away as soon as
// the last one ends. The windows hold no state: each asks `state` when told that something `changed`.
//
// A recording that couldn't be sent stays with the engine; it goes when the server is back, or when the app opens.
mod api;
mod config;
mod dictation;
mod hardware;
mod i18n;
mod icons;
mod jobs;
mod oauth;
mod tray;
mod update;
mod windows;

use api::Match;
use i18n::{t, tf};
use jobs::{Due, Jobs, Stage};
use recordem_desktop::{Client, Event, Permission, PermissionItem, PermissionStatus, Settings, Silent, StartRecording, UploadStatus, Window};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// A dev build (scripts/dev-build.sh): the windows show it, in their own colour.
const DEV: bool = option_env!("RECORDEM_APP").is_some();

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Call {
    app_id: Option<String>,
    app_name: Option<String>,
    app: Option<String>, // google_meet | zoom | microsoft_teams | … for the API
    title: Option<String>,
    url: Option<String>,
    /// The engine's window for this call; none for "record now".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    window_id: Option<String>,
}

impl Call {
    fn of(w: &Window) -> Call {
        Call { app_id: w.app_id.clone(), app_name: w.app_name.clone(), app: w.platform.clone(), title: w.title.clone(), url: w.url.clone(), window_id: Some(w.id.clone()) }
    }

    fn name(&self) -> Option<String> {
        self.title.as_deref().and_then(recordem_desktop::meeting_title)
    }
}

/// A permission as the window shows it.
#[derive(Debug, Clone, Serialize)]
struct Item {
    id: &'static str,
    status: &'static str, // granted | denied | not_asked | unknown
    required: bool,
}

fn item(p: &PermissionItem) -> Item {
    let id = match p.permission {
        Permission::Microphone => "microphone",
        Permission::SystemAudio => "system_audio",
        Permission::Accessibility => "accessibility",
        Permission::Automation => "automation",
    };
    let status = match p.status {
        PermissionStatus::Granted => "granted",
        PermissionStatus::Denied => "denied",
        PermissionStatus::NotRequested => "not_asked",
        PermissionStatus::Unknown => "unknown",
    };
    Item { id, status, required: p.required }
}

fn permission(id: &str) -> Option<Permission> {
    Some(match id {
        "microphone" => Permission::Microphone,
        "system_audio" => Permission::SystemAudio,
        "accessibility" => Permission::Accessibility,
        "automation" => Permission::Automation,
        _ => return None,
    })
}

/// What the app knows of a recording, for the server (creating it) and the windows (its name, its meeting).
#[derive(Debug, Clone, Default)]
struct Known {
    started_at: String,
    call: Call,
    meeting_id: Option<String>,
    title: Option<String>,
    /// Who recorded it (config.rs, `person`), kept with it by the engine too. None: from before it was kept.
    person: Option<String>,
}

impl Known {
    /// It is sent as whoever recorded it, and shown to nobody else.
    fn belongs_to(&self, p: &Person) -> bool {
        p.now.as_deref() == Some(self.person.as_deref().unwrap_or(&p.first))
    }
}

/// Who is signed in now, and whose the recordings without an owner are.
#[derive(Debug, Clone, Default, PartialEq)]
struct Person {
    now: Option<String>,
    first: String,
}

impl Person {
    fn of(c: &config::Config) -> Person {
        Person { now: c.person(), first: c.first_person.clone() }
    }
}

/// The recording going on.
#[derive(Debug, Clone)]
struct Recorded {
    id: String,
    window_id: String,
    started_at: String,
    live: bool,
    /// Who the call app shows speaking now.
    speaking: Vec<String>,
    /// When to try the server again, until it has the recording (it was out of reach when the call started).
    register_at: Option<u64>,
}

/// The call a card asks about.
#[derive(Debug, Clone)]
struct Asked {
    call: Call,
    /// None while the server is asked.
    matches: Option<Vec<Match>>,
}

/// What a card tells, besides a call and an update. Each is told once, and goes when it's closed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Card {
    Notes { meeting_id: String, title: Option<String> },
    /// Couldn't be recorded or transcribed: trying again is the person's call.
    Failed { recording_id: String, title: Option<String> },
    /// Recorded, with a side of the call missing: "both", "microphone", "system-audio".
    Silent { side: Silent, title: Option<String> },
    /// The sign-in ran out: nothing can be sent until they sign in again.
    SignIn,
    /// Another app takes the dictation shortcut.
    Shortcut,
    /// The engine didn't start.
    Engine,
}

/// The notes card goes by itself, as the meeting is in the panel anyway.
const NOTES_CARD: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
struct Inner {
    recording: Option<Recorded>,
    asked: Option<Asked>,
    cards: Vec<(Card, Instant)>,
    known: HashMap<String, Known>,
    jobs: Jobs,
    /// The recording that ended last, and when: the card of a call right after it says it's safe.
    last: Option<(String, Instant)>,
    recent: Vec<api::Meeting>,
    recent_at: Option<Instant>,
    /// The first setup's download: bytes, of how many.
    models: Option<(u64, u64)>,
    models_error: Option<String>,
    /// Quitting once the recording is closed.
    quitting: bool,
    /// Whose meetings these are.
    person: Person,
}

impl Inner {
    /// Follows the sign-in: what was asked of the server for one person, or tells of their meetings, isn't there for the
    /// next. Their recordings stay (`known`, `jobs`, and the files), out of sight and unsent until they are back.
    fn follow(&mut self, p: Person) {
        if self.person == p {
            return;
        }
        if self.person.now != p.now {
            self.recent.clear();
            self.recent_at = None;
            self.cards.retain(|(c, _)| !matches!(c, Card::Notes { .. } | Card::Failed { .. } | Card::Silent { .. }));
            self.asked = None;
            self.last = None;
        }
        self.person = p;
    }

    fn mine(&self, id: &str) -> bool {
        self.known.get(id).is_some_and(|k| k.belongs_to(&self.person))
    }

    /// What may be shown of a recording's name.
    fn title(&self, id: &str) -> Option<String> {
        self.known.get(id).filter(|k| k.belongs_to(&self.person))?.title.clone()
    }

    /// The server's list, asked for as `person`: too late if it's another by now.
    fn take_recent(&mut self, list: Vec<api::Meeting>, person: &Person) {
        if self.person == *person {
            self.recent = list;
        }
    }
}

#[derive(Default)]
struct AppState {
    inner: Mutex<Inner>,
    engine: OnceLock<Client>,
    models_ready: AtomicBool,
    /// Settings → Speech model: the downloads going on (bytes done, total), and the last one that failed.
    downloads: Mutex<HashMap<String, (u64, u64)>>,
    download_error: Mutex<Option<(String, String)>>,
    perms: Mutex<Vec<PermissionItem>>,
    /// The recording's mic is silence while on (the toggle, or the call's own button); off when a recording starts.
    muted: AtomicBool,
    /// Paused by the person: neither side of the call is recorded until they resume.
    paused: AtomicBool,
    /// A recording is being started: a second click doesn't start another.
    starting: AtomicBool,
    began: OnceLock<Instant>,
}

type Shared = Arc<AppState>;

impl AppState {
    fn recording(&self) -> bool {
        self.inner.lock().unwrap().recording.is_some()
    }

    fn recording_since(&self) -> Option<chrono::DateTime<chrono::Utc>> {
        let i = self.inner.lock().unwrap();
        chrono::DateTime::parse_from_rfc3339(&i.recording.as_ref()?.started_at).ok().map(|t| t.to_utc())
    }

    /// Seconds since the app opened (jobs.rs counts in them).
    fn clock(&self) -> u64 {
        self.began.get_or_init(Instant::now).elapsed().as_secs()
    }
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub(crate) fn engine(app: &AppHandle) -> Result<Client, String> {
    app.state::<Shared>().engine.get().cloned().ok_or_else(|| "the recording engine isn't running".to_string())
}

/// The engine's settings, from the app's.
fn settings(c: &config::Config) -> Settings {
    Settings {
        api_url: Some(c.api_url.clone()),
        data_dir: Some(config::root().to_string_lossy().to_string()),
        languages: Some(c.languages.clone()),
        vocabulary: Some(c.vocabulary.clone()),
        asr_live: Some(c.asr_live.clone()),
        asr_final: Some(c.asr_final.clone()),
        live: Some(c.live),
        mic_device: Some(c.mic_device.clone().unwrap_or_default()),
        voice_hq: Some(c.voice_hq),
        keep_audio: Some(c.keep_audio),
        share_reader_dumps: Some(c.share_reader_dumps),
        self_name: Some(c.account.clone()),
        detect: Some(true),
    }
}

/// The app's state, about whoever is signed in now.
fn inner(s: &AppState) -> std::sync::MutexGuard<'_, Inner> {
    let mut i = s.inner.lock().unwrap();
    i.follow(Person::of(&config::load()));
    i
}

/// Who was signed in when this version came is whose the recordings without an owner are.
fn note_first_person() {
    if config::load().first_person.is_empty()
        && let Some(p) = config::load().person()
        && let Err(e) = config::update(|c| c.first_person = p)
    {
        eprintln!("first person not saved: {e}");
    }
}

/// Something the windows or the menu bar show is different now.
pub(crate) fn changed(app: &AppHandle) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        tray::refresh(&a);
        windows::sync_card(&a, card(&a).is_some());
        let _ = a.emit("changed", ());
    });
}

/// A call is being recorded, transcribed or sent, or one was just noticed: no restart now.
fn busy(app: &AppHandle) -> bool {
    let s = app.state::<Shared>();
    let i = s.inner.lock().unwrap();
    i.recording.is_some() || i.asked.is_some() || i.jobs.working() || s.starting.load(Ordering::Relaxed)
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

/// What goes wrong goes to the log as it is; on the screen, a text that says what to do.
fn failed<E: std::fmt::Display>(key: &'static str) -> impl FnOnce(E) -> String {
    move |e| {
        eprintln!("{key}: {e}");
        t(key)
    }
}

// --- the first setup ------------------------------------------------------------------------------------------------

/// The permissions as the engine last said; asked of it when it hasn't yet.
fn permissions(app: &AppHandle) -> Vec<PermissionItem> {
    let st = app.state::<Shared>();
    let cached = st.perms.lock().unwrap().clone();
    if cached.len() == 4 {
        return cached;
    }
    let fresh = engine(app).ok().and_then(|e| e.permissions().ok()).unwrap_or_default();
    *st.perms.lock().unwrap() = fresh.clone();
    fresh
}

fn can_record(app: &AppHandle) -> bool {
    let all = permissions(app);
    !all.is_empty() && all.iter().filter(|p| p.required).all(|p| p.status == PermissionStatus::Granted)
}

/// The Accessibility permission, while it is missing: nobody else in a call gets a name without it.
fn blind(app: &AppHandle) -> Option<Item> {
    permissions(app).iter().find(|i| i.permission == Permission::Accessibility && i.status != PermissionStatus::Granted).map(item)
}

/// What is left of the setup. The model downloads behind the other two.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Step {
    SignIn,
    Permissions,
    Models,
    Ready,
}

fn step(app: &AppHandle) -> Step {
    let c = config::load();
    if !c.signed_in() {
        Step::SignIn
    } else if !c.onboarded || !can_record(app) {
        Step::Permissions
    } else if !app.state::<Shared>().models_ready.load(Ordering::Relaxed) {
        Step::Models
    } else {
        Step::Ready
    }
}

pub(crate) fn ready(app: &AppHandle) -> bool {
    step(app) == Step::Ready
}

// --- what the windows show ------------------------------------------------------------------------------------------

#[derive(Serialize)]
struct RecordingView {
    title: Option<String>,
    app_name: Option<String>,
    started_at: String,
    /// It ends with its call; one started by hand has none.
    has_call: bool,
    live: bool,
    muted: bool,
    paused: bool,
    speaking: Vec<String>,
}

/// A row of "Recent calls".
#[derive(Serialize)]
struct Row {
    meeting_id: Option<String>,
    recording_id: Option<String>,
    title: Option<String>,
    at: String,
    /// "soon" (its notes are on the way), "waiting" (for the connection), "failed"; none when there is nothing to say.
    state: Option<&'static str>,
}

/// The card on the screen, the most urgent first.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum CardView {
    Call {
        call: Call,
        name: Option<String>,
        matches: Option<Vec<Match>>,
        /// The call that just ended, kept safe: its name, when it has one.
        #[serde(skip_serializing_if = "Option::is_none")]
        saved: Option<Option<String>>,
    },
    Update { version: String },
    #[serde(untagged)]
    Told(Card),
}

fn card(app: &AppHandle) -> Option<CardView> {
    let s = app.state::<Shared>();
    let i = inner(&s);
    if let Some(a) = &i.asked {
        let saved = i.last.as_ref().filter(|(_, t)| i.recording.is_none() && t.elapsed() < Duration::from_secs(15 * 60)).map(|(id, _)| i.title(id));
        return Some(CardView::Call { name: a.call.name(), call: a.call.clone(), matches: a.matches.clone(), saved });
    }
    // The rest waits for the end of the call: nothing in it can't.
    if i.recording.is_some() {
        return None;
    }
    if let Some((c, _)) = i.cards.first() {
        return Some(CardView::Told(c.clone()));
    }
    drop(i);
    update::offered(app).map(|version| CardView::Update { version })
}

/// Puts up a card about a recording, for the one who made it.
fn tell_about(app: &AppHandle, recording_id: &str, c: Card) {
    let s = app.state::<Shared>();
    let mine = inner(&s).mine(recording_id);
    if mine {
        tell(app, c);
    }
}

/// Puts up a card, unless it's already there; what went wrong before what went well.
fn tell(app: &AppHandle, c: Card) {
    let s = app.state::<Shared>();
    let mut i = inner(&s);
    if !i.cards.iter().any(|(x, _)| *x == c) {
        if matches!(c, Card::Notes { .. }) { i.cards.push((c, Instant::now())) } else { i.cards.insert(0, (c, Instant::now())) }
    }
    drop(i);
    changed(app);
}

fn untell(app: &AppHandle, f: impl Fn(&Card) -> bool) {
    app.state::<Shared>().inner.lock().unwrap().cards.retain(|(c, _)| !f(c));
    changed(app);
}

#[derive(Serialize)]
struct View {
    app: &'static str,
    dev: bool,
    version: String,
    /// The interface's language now.
    lang: &'static str,
    step: Step,
    onboarded: bool,
    /// In the setup's order; filled in while it's going on.
    permissions: Vec<Item>,
    models: ModelsState,
    recording: Option<RecordingView>,
    recent: Vec<Row>,
    waiting: usize,
    /// Nobody is signed in, and recordings wait for whoever made them.
    kept: bool,
    blind: Option<Item>,
    card: Option<CardView>,
    /// A newer version, when there is one.
    update: Option<String>,
    dictation: DictationView,
}

#[derive(Serialize)]
struct ModelsState {
    done: u64,
    total: u64,
    error: Option<String>,
}

#[derive(Serialize)]
struct DictationView {
    on: bool,
    shortcut: String,
    problem: Option<dictation::Problem>,
}

#[tauri::command]
async fn state(app: AppHandle) -> View {
    let c = config::load();
    let s = app.state::<Shared>();
    let step = step(&app);
    let blind = blind(&app);
    let permissions = if step == Step::Permissions { permissions(&app).iter().filter(|i| i.required || i.permission == Permission::Accessibility).map(item).collect() } else { vec![] };
    let card = card(&app);
    let i = inner(&s);
    let recording = i.recording.as_ref().map(|r| {
        let k = i.known.get(&r.id);
        RecordingView {
            title: i.title(&r.id),
            app_name: k.and_then(|k| k.call.app_name.clone()),
            started_at: r.started_at.clone(),
            has_call: k.is_some_and(|k| k.call.app_id.is_some()),
            live: r.live && r.register_at.is_none(),
            muted: s.muted.load(Ordering::Relaxed),
            paused: s.paused.load(Ordering::Relaxed),
            speaking: r.speaking.clone(),
        }
    });
    let (done, total) = i.models.unwrap_or_default();
    View {
        app: config::APP,
        dev: DEV,
        version: app.package_info().version.to_string(),
        lang: i18n::locale(),
        step,
        onboarded: c.onboarded,
        permissions,
        models: ModelsState { done, total, error: i.models_error.clone() },
        recording,
        recent: rows(&i),
        waiting: i.jobs.waiting(|id| i.mine(id)),
        // Signed out: whoever signs in should know they are there.
        kept: i.person.now.is_none() && i.jobs.all().any(|(_, s)| matches!(s, Stage::Waiting { .. })),
        blind: blind.filter(|_| !c.unnamed || !c.onboarded),
        card,
        update: update::available(),
        dictation: DictationView { on: c.dictation.on, shortcut: c.dictation.shortcut, problem: dictation::problem() },
    }
}

/// The last calls: the server's, with what is still happening to them, and above them those it doesn't have yet.
fn rows(i: &Inner) -> Vec<Row> {
    let now_recorded = i.recording.as_ref().and_then(|r| i.known.get(&r.id)).and_then(|k| k.meeting_id.clone());
    let jobs: Vec<(&str, &Known, &'static str)> = i
        .jobs
        .all()
        .filter_map(|(id, s)| {
            let state = match s {
                Stage::Failed => "failed",
                Stage::Waiting { tries: 1.., .. } => "waiting",
                _ => "soon",
            };
            Some((id, i.known.get(id).filter(|k| k.belongs_to(&i.person))?, state))
        })
        .collect();
    let mut out: Vec<Row> = jobs
        .iter()
        .filter(|(_, k, _)| k.meeting_id.as_ref().is_none_or(|m| !i.recent.iter().any(|r| r.id == *m)))
        .map(|(id, k, state)| Row { meeting_id: k.meeting_id.clone(), recording_id: Some(id.to_string()), title: k.title.clone(), at: k.started_at.clone(), state: Some(state) })
        .collect();
    out.extend(i.recent.iter().filter(|m| Some(&m.id) != now_recorded.as_ref() && !m.live).map(|m| {
        let job = jobs.iter().find(|(_, k, _)| k.meeting_id.as_ref() == Some(&m.id));
        Row { meeting_id: Some(m.id.clone()), recording_id: job.map(|j| j.0.to_string()), title: m.title.clone(), at: m.starts_at.clone(), state: job.map(|j| j.2) }
    }));
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out.truncate(5);
    out
}

/// The server's list again, when it may have changed and somebody is looking.
fn refresh_recent(app: &AppHandle, older_than: Duration) {
    let s = app.state::<Shared>();
    let c = config::load();
    {
        let mut i = inner(&s);
        if i.recent_at.is_some_and(|t| t.elapsed() < older_than) || !c.signed_in() {
            return;
        }
        i.recent_at = Some(Instant::now());
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match api::recent(&c, 8).await {
            Ok(list) => {
                inner(&app.state::<Shared>()).take_recent(list, &Person::of(&c));
                changed(&app);
            }
            Err(e) => eprintln!("recent meetings: {e}"),
        }
    });
}

/// A window with the recent calls is being looked at.
#[tauri::command]
fn looked(app: AppHandle) {
    refresh_recent(&app, Duration::from_secs(10));
}

#[tauri::command]
async fn app_icon(bundle_id: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || icons::of(&bundle_id)).await.ok().flatten()
}

// --- settings ---------------------------------------------------------------------------------------------------------

#[derive(Serialize)]
struct ConfigView {
    api_url: String,
    auth_url: String,
    web_url: String,
    signed_in: bool,
    account: String,
    ui_language: String,
    languages: Vec<String>,
    keep_audio: bool,
    voice_hq: bool,
    launch_at_login: bool,
    share_reader_dumps: bool,
    on_call: String,
    mic_device: Option<String>,
    vocabulary: String,
    live: bool,
    mics: Vec<String>,
    dictation: config::Dictation,
    permissions: Vec<Item>,
}

#[tauri::command]
async fn get_config(app: AppHandle) -> ConfigView {
    let c = config::load();
    let perms = permissions(&app);
    // Listing the microphones is enough for macOS to ask for one: not before the person allowed it, in its step.
    let allowed = perms.iter().any(|p| p.permission == Permission::Microphone && p.status == PermissionStatus::Granted);
    ConfigView {
        signed_in: c.signed_in(),
        api_url: c.api_url,
        auth_url: c.auth_url,
        web_url: c.web_url,
        account: c.account,
        ui_language: c.ui_language,
        languages: config::languages(&c.languages),
        keep_audio: c.keep_audio,
        share_reader_dumps: c.share_reader_dumps,
        voice_hq: c.voice_hq,
        launch_at_login: c.launch_at_login,
        on_call: c.on_call,
        mic_device: c.mic_device,
        vocabulary: c.vocabulary,
        live: c.live,
        mics: engine(&app).ok().filter(|_| allowed).and_then(|e| e.list_devices().ok()).unwrap_or_default(),
        dictation: c.dictation,
        permissions: perms.iter().map(item).collect(),
    }
}

/// What a click in Settings changed; the rest stays.
#[derive(Deserialize)]
struct Patch {
    api_url: Option<String>,
    auth_url: Option<String>,
    web_url: Option<String>,
    ui_language: Option<String>,
    languages: Option<Vec<String>>,
    keep_audio: Option<bool>,
    share_reader_dumps: Option<bool>,
    voice_hq: Option<bool>,
    launch_at_login: Option<bool>,
    on_call: Option<String>,
    /// Empty: the system's.
    mic_device: Option<String>,
    vocabulary: Option<String>,
    live: Option<bool>,
    dictation: Option<config::Dictation>,
}

/// Points the app at a Recordem server (addresses), forgetting the sign-in when the server changes: tokens belong to
/// one identity provider and one API.
fn set_addresses(c: &mut config::Config, api: &str, auth: &str, web: &str) {
    let clean = |s: &str| s.trim().trim_end_matches('/').to_string();
    let (api, auth) = (clean(api), clean(auth));
    if api != c.api_url || auth != c.auth_url {
        oauth::forget(c);
    }
    c.api_url = api;
    c.auth_url = auth;
    c.web_url = clean(web);
}

/// The engine follows the app's settings (server, languages, mic…).
fn configure_engine(app: &AppHandle, c: &config::Config) {
    if let Ok(e) = engine(app)
        && let Err(err) = e.configure(&settings(c))
    {
        eprintln!("engine settings: {err}");
    }
}

/// Login item on or off, to match the setting (a LaunchAgent in ~/Library/LaunchAgents).
fn apply_autostart(app: &AppHandle, on: bool) {
    let a = app.autolaunch();
    let _ = if on { a.enable() } else { a.disable() };
}

#[tauri::command]
async fn set_config(app: AppHandle, patch: Patch) -> Result<(), String> {
    let login = patch.launch_at_login;
    let c = config::update(|c| {
        if patch.api_url.is_some() || patch.auth_url.is_some() || patch.web_url.is_some() {
            let (api, auth, web) = (patch.api_url.unwrap_or(c.api_url.clone()), patch.auth_url.unwrap_or(c.auth_url.clone()), patch.web_url.unwrap_or(c.web_url.clone()));
            set_addresses(c, &api, &auth, &web);
        }
        macro_rules! take { ($($f:ident),*) => { $(if let Some(v) = patch.$f { c.$f = v; })* } }
        take!(ui_language, keep_audio, share_reader_dumps, voice_hq, launch_at_login, vocabulary, live, dictation);
        if let Some(l) = patch.languages {
            c.languages = config::languages(&l.join(",")).join(",");
        }
        if let Some(v) = patch.on_call {
            c.on_call = if matches!(v.as_str(), "auto" | "off") { v } else { "ask".into() };
        }
        if let Some(m) = patch.mic_device {
            c.mic_device = Some(m).filter(|m| !m.is_empty());
        }
    })
    .map_err(failed("err_generic"))?;
    i18n::pick(&c.ui_language);
    configure_engine(&app, &c);
    if let Some(on) = login {
        apply_autostart(&app, on);
    }
    dictation::send(dictation::In::Settings);
    changed(&app);
    Ok(())
}

// --- signing in -------------------------------------------------------------------------------------------------------

/// "Sign in": opens the identity provider's sign-in in the browser; it comes back through recordem://oauth.
async fn begin_login(app: &AppHandle) -> Result<(), String> {
    let url = oauth::begin().await.map_err(failed("e_server"))?;
    app.opener().open_url(url, None::<&str>).map_err(failed("err_generic"))
}

#[tauri::command]
async fn login(app: AppHandle, api_url: Option<String>, auth_url: Option<String>, web_url: Option<String>) -> Result<(), String> {
    if let (Some(api), Some(auth), Some(web)) = (api_url, auth_url, web_url) {
        let c = config::update(|c| set_addresses(c, &api, &auth, &web)).map_err(failed("err_generic"))?;
        configure_engine(&app, &c);
    }
    untell(&app, |c| *c == Card::SignIn);
    begin_login(&app).await
}

#[tauri::command]
fn logout(app: AppHandle) -> Result<(), String> {
    oauth::sign_out().map_err(failed("err_generic"))?;
    dictation::send(dictation::In::Settings);
    changed(&app);
    Ok(())
}

/// After a sign-in: the token works against the API, and who it is (for the window); then the app is ready.
async fn signed_in(app: &AppHandle) -> anyhow::Result<String> {
    let c = config::load();
    if let Err(e) = api::me(&c).await {
        let _ = oauth::sign_out();
        return Err(e);
    }
    note_first_person();
    let who = oauth::who(&c).await.unwrap_or_default();
    let c = config::update(|c| c.account = who)?;
    configure_engine(app, &c);
    apply_autostart(app, c.launch_at_login);
    untell(app, |c| *c == Card::SignIn);
    let st = app.state::<Shared>();
    let at = st.clock();
    st.inner.lock().unwrap().jobs.hurry(None, at);
    get_models(app);
    resume(app.clone()).await;
    refresh_recent(app, Duration::ZERO);
    dictation::send(dictation::In::Settings);
    Ok(c.account)
}

/// recordem:// links:
///   login?api=…&auth=…&web=…   a server's "Connect the recorder" button: set the addresses and sign in
///   oauth?code=…               the browser coming back from the sign-in
async fn on_link(app: AppHandle, url: tauri::Url) {
    let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
    windows::show_main(&app);
    let result = match url.host_str() {
        Some("login") => {
            if let (Some(api), Some(auth)) = (q.get("api"), q.get("auth"))
                && let Ok(c) = config::update(|c| set_addresses(c, api, auth, q.get("web").map(String::as_str).unwrap_or(api)))
            {
                configure_engine(&app, &c);
            }
            begin_login(&app).await
        }
        Some("oauth") => match oauth::finish(&url).await {
            Ok(()) => signed_in(&app).await.map(drop),
            Err(e) => Err(e),
        }
        .map_err(failed("e_signin")),
        _ => Ok(()),
    };
    if let Err(e) = result {
        let _ = app.emit_to("main", "oops", e);
    }
    changed(&app);
}

// --- updates ----------------------------------------------------------------------------------------------------------

/// Installs the newer version and restarts (not while a call is recorded, transcribed or sent).
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    if busy(&app) {
        return Err(t("m_update_after"));
    }
    update::install(app).await.map_err(failed("m_update_failed"))
}

// --- models -----------------------------------------------------------------------------------------------------------

/// A row of Settings → Speech model.
#[derive(Serialize)]
struct ModelRow {
    #[serde(flatten)]
    info: recordem_desktop::ModelInfo,
    best: bool,
    /// Downloading: bytes so far, of how many.
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<(u64, u64)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
struct ModelsView {
    models: Vec<ModelRow>,
    asr_final: String,
    asr_live: String,
}

/// This Mac's model (hardware.rs), worked out once.
fn best_model() -> &'static str {
    static BEST: OnceLock<&str> = OnceLock::new();
    BEST.get_or_init(|| hardware::best(&hardware::this_mac()))
}

#[tauri::command]
async fn models(app: AppHandle) -> Result<ModelsView, String> {
    let list = engine(&app)?.list_models().map_err(|e| e.to_string())?;
    let st = app.state::<Shared>();
    let downloads = st.downloads.lock().unwrap().clone();
    let gone_wrong = st.download_error.lock().unwrap().clone();
    let c = config::load();
    // Settings written before there was a list: "parakeet:v3" is "parakeet".
    let id = |s: &str| if s == "parakeet:v3" { "parakeet".to_string() } else { s.to_string() };
    Ok(ModelsView {
        models: list
            .into_iter()
            .map(|info| ModelRow {
                best: info.id == best_model(),
                progress: downloads.get(&info.id).copied(),
                error: gone_wrong.as_ref().filter(|(m, _)| *m == info.id).map(|(_, e)| e.clone()),
                info,
            })
            .collect(),
        asr_final: id(&c.asr_final),
        asr_live: id(&c.asr_live),
    })
}

/// What a failed model download says on screen: the engine's error (a URL, an NSError of 15 lines) goes to the log.
fn download_failure(error: &str) -> String {
    eprintln!("downloading a model: {error}");
    let e = error.to_lowercase();
    t(if e.contains("no space") || e.contains("disk full") || e.contains("os error 28") { "e_space" } else { "e_download" })
}

#[tauri::command]
async fn download_model(app: AppHandle, model: String) -> Result<(), String> {
    let st = app.state::<Shared>();
    *st.download_error.lock().unwrap() = None;
    st.downloads.lock().unwrap().insert(model.clone(), (0, 0));
    let r = engine(&app)?.download_model(&model).map_err(|e| {
        st.downloads.lock().unwrap().remove(&model);
        e.to_string()
    });
    changed(&app);
    r
}

#[tauri::command]
async fn cancel_model_download(app: AppHandle, model: String) -> Result<(), String> {
    engine(&app)?.cancel_model_download(&model).map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_model(app: AppHandle, model: String) -> Result<(), String> {
    engine(&app)?.delete_model(&model).map_err(|e| e.to_string())
}

/// Picks the model for the pass after the call (`slot` "final") or the live draft, which also writes dictations
/// ("live"). It has to be downloaded.
#[tauri::command]
async fn use_model(app: AppHandle, slot: String, model: String) -> Result<(), String> {
    let list = engine(&app)?.list_models().map_err(|e| e.to_string())?;
    if !list.iter().any(|m| m.id == model && m.installed) {
        return Err(format!("{model} isn't downloaded yet"));
    }
    let c = config::update(|c| if slot == "live" { c.asr_live = model } else { c.asr_final = model }).map_err(failed("err_generic"))?;
    configure_engine(&app, &c);
    dictation::send(dictation::In::Settings);
    Ok(())
}

/// The first setup's download, by itself once they signed in: it runs while the permissions are given.
fn get_models(app: &AppHandle) {
    let st = app.state::<Shared>();
    {
        let mut i = st.inner.lock().unwrap();
        if st.models_ready.load(Ordering::Relaxed) || (i.models.is_some() && i.models_error.is_none()) {
            return;
        }
        i.models = Some((0, 0));
        i.models_error = None;
    }
    if let Ok(e) = engine(app)
        && let Err(e) = e.download_models()
    {
        st.inner.lock().unwrap().models_error = Some(download_failure(&e.to_string()));
    }
    changed(app);
}

#[tauri::command]
async fn download_models(app: AppHandle) {
    get_models(&app);
}

// --- permissions ------------------------------------------------------------------------------------------------------

/// Asks macOS for one permission (its prompt, or its pane in System Settings once refused).
#[tauri::command]
async fn request_permission(app: AppHandle, id: String) -> Result<(), String> {
    let p = permission(&id).ok_or("no such permission")?;
    let e = engine(&app)?;
    tauri::async_runtime::spawn_blocking(move || e.request_permission(p)).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    // The window asks right after: the answer, not the cache.
    *app.state::<Shared>().perms.lock().unwrap() = vec![];
    changed(&app);
    Ok(())
}

#[tauri::command]
async fn open_permission(app: AppHandle, id: String) {
    if let (Ok(e), Some(p)) = (engine(&app), permission(&id)) {
        let _ = e.open_permission_settings(p);
    }
}

/// "Continue" on the permissions step (the required ones granted), `unnamed` without Accessibility.
#[tauri::command]
async fn finish_onboarding(app: AppHandle, unnamed: bool) -> Result<(), String> {
    *app.state::<Shared>().perms.lock().unwrap() = vec![];
    if !can_record(&app) {
        return Err(t("o_perms_sub"));
    }
    config::update(|c| (c.onboarded, c.unnamed) = (true, unnamed)).map_err(failed("err_generic"))?;
    get_models(&app);
    changed(&app);
    Ok(())
}

// --- recording --------------------------------------------------------------------------------------------------------

/// The call's one clear meeting: the same link, or the only one of yours now.
fn sure(matches: &[Match]) -> Option<Match> {
    match matches {
        [one] => Some(one.clone()),
        [first, ..] if first.matched_by == "link" => Some(first.clone()),
        _ => None,
    }
}

async fn look_up(c: &config::Config, call: &Call) -> anyhow::Result<Vec<Match>> {
    api::context(c, &api::ContextRequest { at: now(), url: call.url.as_deref(), app: call.app.as_deref(), title: call.title.as_deref() }).await
}

/// A call the engine noticed. It says so once per call, so it is asked about whatever else is going on: the last call
/// may still be transcribed behind it. One that starts during a recording is asked about when it surely is a call
/// (a browser also takes the microphone for other things): "Record" ends the first.
fn on_call(app: &AppHandle, window: Window) {
    let on_call = config::load().on_call;
    if on_call == "off" || !ready(app) {
        return;
    }
    let st = app.state::<Shared>();
    {
        let mut i = st.inner.lock().unwrap();
        if i.asked.is_some() || (i.recording.is_some() && window.platform.is_none()) {
            return;
        }
        i.asked = Some(Asked { call: Call::of(&window), matches: None });
    }
    changed(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let call = Call::of(&window);
        let matches = look_up(&config::load(), &call).await.unwrap_or_else(|e| {
            eprintln!("couldn't look up this call: {e}");
            vec![]
        });
        let one = sure(&matches);
        let st = app.state::<Shared>();
        {
            // Only if it's still being asked about.
            let mut i = inner(&st);
            let Some(a) = i.asked.as_mut().filter(|a| a.call.window_id == call.window_id) else { return };
            a.matches = Some(matches);
        }
        changed(&app);
        if let (true, Some(m), false) = (on_call == "auto", one, st.recording()) {
            let title = m.title.clone().unwrap_or_else(|| t("untitled"));
            match begin(&app, call, Some(m)).await {
                Ok(_) => notify(&app, &format!("{}: {title}", t("recording")), &t("o_tell")),
                Err(e) => eprintln!("couldn't record by itself: {e}"),
            }
        }
    });
}

/// "Record" on the card, linked to one of the meetings it offered, or to a new one.
#[tauri::command]
async fn record(app: AppHandle, meeting_id: Option<String>) -> Result<(), String> {
    let asked = app.state::<Shared>().inner.lock().unwrap().asked.clone().ok_or_else(|| t("m_gone"))?;
    let picked = meeting_id.and_then(|id| asked.matches.unwrap_or_default().into_iter().find(|m| m.meeting_id == id));
    begin(&app, asked.call, picked).await.map(drop)
}

/// "Record now", with no call noticed: it starts at once, and lands on the meeting of yours that is now, if one is.
#[tauri::command]
async fn record_now(app: AppHandle) -> Result<(), String> {
    if app.state::<Shared>().inner.lock().unwrap().asked.is_some() {
        // A call is being asked about: that is the one.
        let first = app.state::<Shared>().inner.lock().unwrap().asked.as_ref().and_then(|a| a.matches.as_ref()?.first().map(|m| m.meeting_id.clone()));
        return record(app, first).await;
    }
    begin(&app, Call::default(), None).await.map(drop)
}

async fn begin(app: &AppHandle, call: Call, picked: Option<Match>) -> Result<String, String> {
    let st = app.state::<Shared>();
    if st.starting.swap(true, Ordering::Relaxed) {
        return Err(String::new());
    }
    let r = begin_one(app, call, picked).await.map_err(failed("e_start"));
    st.starting.store(false, Ordering::Relaxed);
    changed(app);
    r
}

async fn begin_one(app: &AppHandle, call: Call, picked: Option<Match>) -> anyhow::Result<String> {
    let st = app.state::<Shared>();
    let e = engine(app).map_err(anyhow::Error::msg)?;
    // Another call is being recorded: that one ends first (its audio is closed in a moment; the rest goes on behind).
    if st.recording() {
        stop(app.clone());
        for _ in 0..200 {
            if !st.recording() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        anyhow::ensure!(!st.recording(), "the last recording didn't stop");
    }
    let cfg = config::load();
    let title = picked.as_ref().and_then(|m| m.title.clone()).or_else(|| call.name());
    let person = cfg.person();
    let now_button = call.window_id.is_none();
    let meeting_id = picked.map(|m| m.meeting_id);
    let id = uuid::Uuid::new_v4().to_string();
    let started_at = now();
    let start = StartRecording {
        window_id: String::new(),
        upload_token: None,
        recording_id: Some(id.clone()),
        metadata: serde_json::json!({ "meeting_id": meeting_id, "title": title, "person": person }),
    };
    // It starts right away, before the server answers: its upload token follows (register), and offline it waits.
    let wanted = call.window_id.clone();
    let window_id = tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<String> {
        // The call's own window when the engine saw it (participants and mute come from it); one of its own otherwise.
        let window_id = match wanted {
            Some(w) => w,
            None => e.prepare_desktop_audio_recording()?,
        };
        e.start_recording(&StartRecording { window_id: window_id.clone(), ..start })?;
        Ok(window_id)
    })
    .await??;
    st.muted.store(false, Ordering::Relaxed);
    st.paused.store(false, Ordering::Relaxed);
    {
        let mut i = st.inner.lock().unwrap();
        i.asked = None;
        i.recording = Some(Recorded { id: id.clone(), window_id, started_at: started_at.clone(), live: cfg.live, speaking: vec![], register_at: Some(u64::MAX) });
        i.known.insert(id.clone(), Known { started_at, call: call.clone(), meeting_id, title, person });
    }
    let (app2, id2) = (app.clone(), id.clone());
    tauri::async_runtime::spawn(async move {
        if now_button
            && let Ok(matches) = look_up(&cfg, &call).await
            && let Some(m) = sure(&matches)
            && let Some(k) = app2.state::<Shared>().inner.lock().unwrap().known.get_mut(&id2)
        {
            (k.meeting_id, k.title) = (Some(m.meeting_id), m.title);
        }
        register_now(&app2, &id2).await;
    });
    Ok(id)
}

/// What is known of a recording; one left by an earlier run is read from the engine, as it may ask for a token before
/// `resume` gets to it. Never made up: without its start, it would land on the calendar at the time it was sent.
async fn known(app: &AppHandle, id: &str) -> anyhow::Result<Known> {
    if let Some(k) = app.state::<Shared>().inner.lock().unwrap().known.get(id).cloned() {
        return Ok(k);
    }
    let e = engine(app).map_err(anyhow::Error::msg)?;
    let pending = tauri::async_runtime::spawn_blocking(move || e.pending()).await??;
    let p = pending.iter().find(|p| p.recording_id == id).ok_or_else(|| anyhow::anyhow!("the recording isn't on this Mac"))?;
    Ok(app.state::<Shared>().inner.lock().unwrap().known.entry(id.to_string()).or_insert_with(|| left_behind(p)).clone())
}

/// A recording an earlier run left behind, as the engine kept it.
fn left_behind(p: &recordem_desktop::Pending) -> Known {
    let s = |k: &str| p.metadata.get(k).and_then(|v| v.as_str()).map(String::from);
    Known { started_at: p.started_at.clone(), call: Call { window_id: None, ..Call::of(&p.window) }, meeting_id: s("meeting_id"), title: s("title"), person: s("person") }
}

/// Creates the recording on the server (idempotent by id) with an upload token, and hands the token to the engine,
/// which sends with it. Also how a recording whose token expired gets a fresh one. Only as the person who recorded it:
/// with someone else signed in it waits (and `api` refuses when that changes on the way).
async fn register(app: &AppHandle, id: &str) -> anyhow::Result<()> {
    let k = known(app, id).await?;
    let cfg = config::load();
    anyhow::ensure!(k.belongs_to(&Person::of(&cfg)), "recorded by someone else: it waits for them to sign in");
    let r = api::create(&cfg, &api::NewRecording {
        id,
        meeting_id: k.meeting_id.as_deref(),
        started_at: &k.started_at,
        url: k.call.url.as_deref(),
        app: k.call.app.as_deref(),
        title: k.title.as_deref(),
        upload: true,
    })
    .await?;
    let named = app.state::<Shared>().inner.lock().unwrap().known.get_mut(id).and_then(|now| {
        now.meeting_id = Some(r.meeting_id.clone());
        now.title.clone().filter(|_| k.title.is_none())
    });
    // Named while it was being created (on_named): the meeting was made without it.
    if let Some(t) = named
        && let Err(e) = api::rename(&cfg, &r.meeting_id, &t).await
    {
        eprintln!("meeting {} not renamed: {e}", r.meeting_id);
    }
    let token = r.upload.ok_or_else(|| anyhow::anyhow!("the server gave no upload token"))?.token;
    let e = engine(app).map_err(anyhow::Error::msg)?;
    let id = id.to_string();
    tauri::async_runtime::spawn_blocking(move || e.set_upload_token(&id, &token)).await??;
    Ok(())
}

/// `register`, and what its failure means: the server out of reach is tried again later, and a sign-in that ran out is
/// said, once.
async fn register_now(app: &AppHandle, id: &str) {
    let r = register(app, id).await;
    let st = app.state::<Shared>();
    let at = st.clock();
    {
        let mut i = st.inner.lock().unwrap();
        match i.recording.as_mut().filter(|rec| rec.id == id) {
            Some(rec) => rec.register_at = r.is_err().then_some(at + 30),
            None if r.is_err() => i.jobs.unsent(id, at),
            None => {}
        }
    }
    if let Err(e) = r {
        eprintln!("recording {id} not on the server yet: {e}");
        if !config::load().signed_in() {
            tell(app, Card::SignIn);
        }
    }
    changed(app);
}

/// Once a second: the time beside the icon, and whatever is due for the recordings behind it.
fn every_second(app: &AppHandle) {
    tray::clock(app);
    let st = app.state::<Shared>();
    let at = st.clock();
    let (due, live) = {
        let mut guard = inner(&st);
        let i = &mut *guard;
        let before = i.cards.len();
        i.cards.retain(|(c, since)| !matches!(c, Card::Notes { .. }) || since.elapsed() < NOTES_CARD);
        if i.cards.len() != before {
            changed(app);
        }
        let mine = |id: &str| i.known.get(id).is_some_and(|k| k.belongs_to(&i.person));
        let live = i.recording.as_mut().filter(|r| r.register_at.is_some_and(|t| t <= at) && mine(&r.id)).map(|r| {
            r.register_at = Some(u64::MAX);
            r.id.clone()
        });
        (i.jobs.due(at, mine), live)
    };
    for id in live.into_iter().chain(due.iter().filter_map(|d| if let Due::Send(id) = d { Some(id.clone()) } else { None })) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { register_now(&app, &id).await });
    }
    for id in due.into_iter().filter_map(|d| if let Due::Notes(id) = d { Some(id) } else { None }) {
        tauri::async_runtime::spawn(look_for_notes(app.clone(), id));
    }
}

async fn look_for_notes(app: AppHandle, id: String) {
    let c = config::load();
    let found = api::notes_ready(&c, &id).await.unwrap_or_else(|e| {
        eprintln!("notes of {id}: {e}");
        false
    });
    let st = app.state::<Shared>();
    let k = {
        let at = st.clock();
        let mut i = st.inner.lock().unwrap();
        i.jobs.looked(&id, found, at);
        i.known.get(&id).cloned().unwrap_or_default()
    };
    if found && let Some(meeting_id) = k.meeting_id {
        let title = api::meeting(&c, &meeting_id).await.ok().and_then(|m| m.title).or(k.title);
        tell_about(&app, &id, Card::Notes { meeting_id, title });
        refresh_recent(&app, Duration::ZERO);
    }
}

#[tauri::command]
async fn toggle_mute(app: AppHandle) {
    let on = !app.state::<Shared>().muted.load(Ordering::Relaxed);
    if let Ok(e) = engine(&app) {
        // The engine says so (mute-status), and then it shows.
        let _ = e.set_muted(on);
    }
}

/// Shown as paused only once the engine says so: nobody should believe it isn't recording when it is.
#[tauri::command]
async fn toggle_pause(app: AppHandle) -> Result<(), String> {
    let st = app.state::<Shared>();
    let Some(r) = st.inner.lock().unwrap().recording.clone() else { return Ok(()) };
    let on = !st.paused.load(Ordering::Relaxed);
    let e = engine(&app)?;
    if on { e.pause_recording(&r.window_id) } else { e.resume_recording(&r.window_id) }.map_err(failed("err_generic"))?;
    st.paused.store(on, Ordering::Relaxed);
    changed(&app);
    Ok(())
}

#[tauri::command]
fn stop(app: AppHandle) {
    let rec = app.state::<Shared>().inner.lock().unwrap().recording.clone();
    if let (Some(r), Ok(e)) = (rec, engine(&app)) {
        std::thread::spawn(move || e.stop_recording(&r.window_id));
    }
}

/// "Try again" on one that failed.
#[tauri::command]
fn retry(app: AppHandle, recording_id: String) {
    let st = app.state::<Shared>();
    let at = st.clock();
    st.inner.lock().unwrap().jobs.hurry(Some(&recording_id), at);
    untell(&app, |c| matches!(c, Card::Failed { recording_id: r, .. } if *r == recording_id));
}

/// ✕ on the card: "not now" for a call or an update, read for the rest.
#[tauri::command]
fn dismiss(app: AppHandle) {
    let shown = card(&app);
    let st = app.state::<Shared>();
    match shown {
        Some(CardView::Call { .. }) => st.inner.lock().unwrap().asked = None,
        Some(CardView::Update { .. }) => update::later(),
        Some(CardView::Told(c)) => st.inner.lock().unwrap().cards.retain(|(x, _)| *x != c),
        None => {}
    }
    changed(&app);
}

// --- opening things ---------------------------------------------------------------------------------------------------

/// The window, on one of its pages: "home", "dictation", "settings", "permissions".
pub(crate) fn show_page(app: &AppHandle, page: &str) {
    windows::show_main(app);
    let _ = app.emit_to("main", "page", page);
}

#[tauri::command]
fn show(app: AppHandle, page: String) {
    windows::hide_panel(&app);
    show_page(&app, &page);
}

#[tauri::command]
fn close_panel(app: AppHandle) {
    windows::close_panel(&app);
}

/// The portal's home: the calendar and the meetings.
#[tauri::command]
fn open_portal(app: AppHandle) -> Result<(), String> {
    windows::hide_panel(&app);
    let c = config::load();
    let url = if c.web_url.is_empty() { c.api_url } else { c.web_url };
    app.opener().open_url(url, None::<&str>).map_err(failed("err_generic"))
}

/// A meeting's page in the portal.
#[tauri::command]
fn open(app: AppHandle, meeting_id: String) -> Result<(), String> {
    windows::hide_panel(&app);
    untell(&app, |c| matches!(c, Card::Notes { meeting_id: m, .. } if *m == meeting_id));
    app.opener().open_url(api::meeting_url(&config::load(), &meeting_id), None::<&str>).map_err(failed("err_generic"))
}

/// The meeting being recorded, in the portal (its transcript grows live there).
#[tauri::command]
fn open_live(app: AppHandle) -> Result<(), String> {
    let id = {
        let st = app.state::<Shared>();
        let i = st.inner.lock().unwrap();
        i.recording.as_ref().and_then(|r| i.known.get(&r.id)).and_then(|k| k.meeting_id.clone())
    };
    open(app, id.ok_or_else(|| t("m_waiting"))?)
}

pub(crate) fn on_menu(app: &AppHandle, id: &str) {
    let say = |r: Result<(), String>| {
        if let Err(e) = r {
            notify(app, config::APP, &e);
        }
    };
    match id {
        "open" => show_page(app, "home"),
        "settings" => show_page(app, "settings"),
        "portal" => say(open_portal(app.clone())),
        "live" => say(open_live(app.clone())),
        "record" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = record_now(app.clone()).await {
                    notify(&app, config::APP, &e);
                }
            });
        }
        "mute" => drop(tauri::async_runtime::spawn(toggle_mute(app.clone()))),
        "pause" => drop(tauri::async_runtime::spawn(toggle_pause(app.clone()))),
        "stop" => stop(app.clone()),
        "update" => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let result = match update::available() {
                    Some(_) => install_update(app.clone()).await,
                    None => update::check(&app).await.map_err(failed("e_server")).map(|v| {
                        if v.is_none() {
                            notify(&app, config::APP, &tf("w_newest", &[("v", &app.package_info().version.to_string())]));
                        }
                    }),
                };
                if let Err(e) = result {
                    notify(&app, config::APP, &e);
                }
            });
        }
        "quit" => quit(app),
        _ => {}
    }
}

/// Never drops a recording on the floor: it is closed first. The engine, a process of its own, transcribes and sends
/// what is left before it goes too.
fn quit(app: &AppHandle) {
    let st = app.state::<Shared>();
    if st.recording() {
        st.inner.lock().unwrap().quitting = true;
        stop(app.clone());
    } else {
        app.exit(0);
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    quit(&app);
}

// --- dictation --------------------------------------------------------------------------------------------------------

/// Another app took the keys: said once, as they were looking at that app and not at ours.
pub(crate) fn shortcut_taken(app: &AppHandle) {
    tell(app, Card::Shortcut);
}

#[tauri::command]
fn dictation_history() -> Vec<dictation::history::Said> {
    dictation::history::all()
}

#[tauri::command]
fn dictation_clear(app: AppHandle) -> Result<(), String> {
    dictation::history::clear().map_err(failed("err_generic"))?;
    let _ = app.emit("dictated", ());
    Ok(())
}

#[tauri::command]
fn copy_text(app: AppHandle, text: String) {
    let _ = app.run_on_main_thread(move || dictation::paste::copy(&text));
}

/// Settings waits for a new shortcut to be pressed, or no longer.
#[tauri::command]
fn choose_shortcut(on: bool) {
    dictation::send(dictation::In::Choosing(on));
}

// --- the engine's events ------------------------------------------------------------------------------------------

/// The recording `id` is closed: it goes on behind, and the app is ready for the next call.
fn closed(app: &AppHandle, id: &str) {
    let st = app.state::<Shared>();
    let quitting = {
        let mut i = st.inner.lock().unwrap();
        if i.recording.as_ref().is_none_or(|r| r.id != id) {
            return;
        }
        i.recording = None;
        i.last = Some((id.into(), Instant::now()));
        i.jobs.ended(id);
        i.quitting
    };
    st.muted.store(false, Ordering::Relaxed);
    st.paused.store(false, Ordering::Relaxed);
    if quitting {
        app.exit(0);
    }
    changed(app);
}

fn on_event(app: &AppHandle, e: Event) {
    let st = app.state::<Shared>();
    match e {
        Event::MeetingDetected { window } => on_call(app, window),
        Event::MeetingUpdated { window } => on_named(app, window),
        Event::MeetingClosed { window } => {
            let mut i = st.inner.lock().unwrap();
            if i.asked.as_ref().is_some_and(|a| a.call.window_id.as_deref() == Some(window.id.as_str())) {
                i.asked = None;
                drop(i);
                changed(app);
            }
        }
        Event::CaptureEnded { recording_id, .. } => closed(app, &recording_id),
        Event::RecordingEnded { recording_id, silent, error, .. } => {
            closed(app, &recording_id);
            let title = inner(&st).title(&recording_id);
            if let Some(e) = error {
                eprintln!("recording {recording_id}: {e}");
                st.inner.lock().unwrap().jobs.failed(&recording_id);
                tell_about(app, &recording_id.clone(), Card::Failed { recording_id, title });
            } else if let Some(side) = silent {
                tell_about(app, &recording_id, Card::Silent { side, title });
            }
        }
        Event::UploadStatus { recording_id, status, error, .. } => on_upload(app, recording_id, status, error),
        Event::MuteStatus { muted, window } => {
            if st.inner.lock().unwrap().recording.as_ref().is_some_and(|r| r.window_id == window.id) {
                st.muted.store(muted, Ordering::Relaxed);
                changed(app);
            }
        }
        Event::RealtimeEvent { recording_id, event, data, .. } if event == "speaker.on" => {
            let names: Vec<String> = data["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect();
            if let Some(r) = st.inner.lock().unwrap().recording.as_mut().filter(|r| r.id == recording_id) {
                r.speaking = names;
            }
            changed(app);
        }
        Event::Dictation { id, state, level, text, took_ms, error, .. } => dictation::send(dictation::In::Engine { id, state, level, text, took_ms, error }),
        Event::ModelDownload { model: Some(model), done, ready, error, total } => {
            if ready || error.is_some() {
                st.downloads.lock().unwrap().remove(&model);
                // Cancelled is what they asked for, not a failure.
                *st.download_error.lock().unwrap() = error.filter(|e| e != "cancelled").map(|e| (model, download_failure(&e)));
            } else {
                st.downloads.lock().unwrap().insert(model, (done, total));
            }
            changed(app);
        }
        Event::ModelDownload { model: None, done, ready, error, total } => {
            {
                let mut i = st.inner.lock().unwrap();
                i.models = Some((done, total));
                i.models_error = error.as_deref().map(download_failure);
            }
            if ready {
                st.models_ready.store(true, Ordering::Relaxed);
                dictation::send(dictation::In::Settings);
            }
            changed(app);
        }
        Event::PermissionStatus { permission, status } => {
            if let Some(p) = st.perms.lock().unwrap().iter_mut().find(|p| p.permission == permission) {
                p.status = status;
            }
            changed(app);
            if permission == Permission::Accessibility {
                dictation::send(dictation::In::Settings);
            }
            // A menu-bar app has no window open to say it: whoever set it up before this was asked for sees it at the start.
            let c = config::load();
            if permission == Permission::Accessibility && status == PermissionStatus::NotRequested && c.onboarded && !c.unnamed {
                show_page(app, "home");
            }
        }
        Event::Error { kind, message } => eprintln!("engine {kind}: {message}"),
        Event::Shutdown { code } => {
            eprintln!("engine stopped ({code:?})");
            engine_gone(app);
        }
        // Started again after it went: what it was told is told again.
        Event::Hello { .. } if st.engine.get().is_some() => {
            let app = app.clone();
            std::thread::spawn(move || {
                // The client gives it the settings first (`init`).
                std::thread::sleep(Duration::from_secs(1));
                dictation::send(dictation::In::Engined);
                tauri::async_runtime::spawn(resume(app));
            });
        }
        _ => {}
    }
}

/// The engine stopped on its own: the recording it was making stopped with it.
fn engine_gone(app: &AppHandle) {
    let rec = {
        let st = app.state::<Shared>();
        let mut i = st.inner.lock().unwrap();
        i.asked = None;
        let rec = i.recording.take();
        if let Some(r) = &rec {
            i.jobs.failed(&r.id);
        }
        rec.map(|r| (i.title(&r.id), r.id))
    };
    if let Some((title, recording_id)) = rec {
        tell_about(app, &recording_id.clone(), Card::Failed { recording_id, title });
    }
    changed(app);
}

/// The call being recorded showed its name after it started: the recording that had none takes it, and so does its
/// meeting once the server has it (`register` names it otherwise).
fn on_named(app: &AppHandle, window: Window) {
    let Some(title) = window.title.as_deref().and_then(recordem_desktop::meeting_title) else { return };
    let meeting_id = {
        let st = app.state::<Shared>();
        let mut i = st.inner.lock().unwrap();
        let Some(id) = i.recording.as_ref().filter(|r| r.window_id == window.id).map(|r| r.id.clone()) else { return };
        let Some(k) = i.known.get_mut(&id).filter(|k| k.title.is_none()) else { return };
        k.title = Some(title.clone());
        k.meeting_id.clone().filter(|_| i.mine(&id))
    };
    changed(app);
    if let Some(m) = meeting_id {
        tauri::async_runtime::spawn(async move {
            if let Err(e) = api::rename(&config::load(), &m, &title).await {
                eprintln!("meeting {m} not renamed: {e}");
            }
        });
    }
}

/// How a recording after its call goes. Only a failure is shown; for the rest the notes card says all there is to say.
fn on_upload(app: &AppHandle, id: String, status: UploadStatus, error: Option<String>) {
    let st = app.state::<Shared>();
    let at = st.clock();
    let (needs_them, moved) = {
        let mut i = st.inner.lock().unwrap();
        let before = i.jobs.stage(&id).cloned();
        let needs_them = i.jobs.status(&id, status, at);
        (needs_them, before != i.jobs.stage(&id).cloned())
    };
    if let Some(e) = error {
        eprintln!("recording {id}: {e}");
    }
    if status == UploadStatus::Done {
        refresh_recent(app, Duration::ZERO);
    }
    if needs_them {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let title = known(&app, &id).await.ok().and_then(|k| k.title);
            tell_about(&app, &id.clone(), Card::Failed { recording_id: id, title });
        });
    } else if moved {
        // Transcribing says how far it is every second: only a change of step is news.
        changed(app);
    }
}

/// Recordings an earlier run left behind: the engine resumes those it can send; those without a usable token (made
/// offline, or waiting longer than a token lives) get one here.
async fn resume(app: AppHandle) {
    let Ok(e) = engine(&app) else { return };
    let pending = tauri::async_runtime::spawn_blocking(move || e.pending()).await.ok().and_then(Result::ok).unwrap_or_default();
    let st = app.state::<Shared>();
    let at = st.clock();
    {
        let mut i = st.inner.lock().unwrap();
        for p in pending.iter().filter(|p| p.ended_at.is_some()) {
            i.known.entry(p.recording_id.clone()).or_insert_with(|| left_behind(p));
            if p.needs_token && !matches!(i.jobs.stage(&p.recording_id), Some(Stage::Transcribing | Stage::Sending { .. })) {
                i.jobs.status(&p.recording_id, UploadStatus::Waiting, at);
            }
        }
    }
    changed(&app);
}

/// Where recordem-desktop is: $RECORDEM_DESKTOP, or next to this app's executable (bundled as a sidecar).
fn engine_path() -> std::path::PathBuf {
    if let Ok(p) = std::env::var("RECORDEM_DESKTOP") {
        return p.into();
    }
    std::env::current_exe().unwrap_or_default().with_file_name("recordem-desktop")
}

/// Starts the engine and gives it the app's settings.
fn start_engine(app: &AppHandle) -> Result<(), String> {
    let h = app.clone();
    let mut opts = recordem_desktop::Options::new(engine_path());
    // A permission prompt waits for the person.
    opts.timeout = Duration::from_secs(150);
    // Events on a thread of their own, in order: what they change in the windows waits for the main thread, which may be
    // waiting for an answer of the engine, and the answers come on the thread that calls this.
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || rx.into_iter().for_each(|e| on_event(&h, e)));
    let client = Client::start(opts, move |e| drop(tx.send(e))).map_err(|e| e.to_string())?;
    let ready = client.init(&settings(&config::load())).map_err(|e| e.to_string())?;
    let st = app.state::<Shared>();
    st.models_ready.store(ready.models_ready, Ordering::Relaxed);
    let _ = st.engine.set(client);
    Ok(())
}

// --- app ----------------------------------------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .manage(Shared::default())
        .setup(|app| {
            let handle = app.handle().clone();
            handle.state::<Shared>().clock();
            // Lives in the menu bar only (no Dock icon).
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            config::first_run(best_model);
            note_first_person();
            let cfg = config::load();
            i18n::pick(&cfg.ui_language);
            tray::build(&handle)?;

            // The engine: calls, recording, transcription, sending. Without it there is nothing to do but say so.
            if let Err(e) = start_engine(&handle) {
                eprintln!("the recording engine didn't start: {e}");
                tell(&handle, Card::Engine);
            }
            dictation::begin(&handle);

            // Login item follows the setting (on by default), also on the very first run.
            if app.autolaunch().is_enabled().unwrap_or(false) != cfg.launch_at_login {
                apply_autostart(&handle, cfg.launch_at_login);
            }
            changed(&handle);
            let h = handle.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    every_second(&h);
                }
            });
            if !ready(&handle) {
                windows::show_main(&handle);
            }
            if cfg.signed_in() {
                get_models(&handle);
            }
            // A recordem:// link, whether it launched the app or arrived while it runs.
            let h = handle.clone();
            app.deep_link().on_open_url(move |ev| {
                for url in ev.urls() {
                    tauri::async_runtime::spawn(on_link(h.clone(), url));
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    tauri::async_runtime::spawn(on_link(handle.clone(), url));
                }
            }
            tauri::async_runtime::spawn(async {
                loop {
                    let c = config::load();
                    if !c.refresh_token.is_empty() {
                        let _ = oauth::bearer(&c).await;
                    }
                    tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
                }
            });
            update::spawn(handle.clone());
            refresh_recent(&handle, Duration::ZERO);
            tauri::async_runtime::spawn(resume(handle));
            Ok(())
        })
        .on_window_event(|w, e| match (e, w.label()) {
            // Closing the window hides it; the app goes on in the menu bar.
            (WindowEvent::CloseRequested { api, .. }, "main") => {
                api.prevent_close();
                let _ = w.hide();
            }
            (WindowEvent::Focused(false), "panel") => windows::hide_panel(w.app_handle()),
            (WindowEvent::ThemeChanged(_), _) => changed(w.app_handle()),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            state, looked, app_icon, get_config, set_config, login, logout, install_update, models, download_model, cancel_model_download, delete_model, use_model, download_models, request_permission, open_permission, finish_onboarding,
            record, record_now, toggle_mute, toggle_pause, stop, retry, dismiss, show, close_panel, open_portal, open, open_live, dictation_history, dictation_clear, copy_text, choose_shortcut, quit_app, windows::fit
        ])
        .build(tauri::generate_context!())
        .expect("error while running the recorder")
        .run(|app, e| {
            // Opened again while it runs (Launchpad, Spotlight): they want to see it.
            if let tauri::RunEvent::Reopen { .. } = e {
                windows::show_main(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn known(title: &str, meeting: Option<&str>, at: &str) -> Known {
        Known { title: Some(title.into()), meeting_id: meeting.map(String::from), started_at: at.into(), ..Default::default() }
    }

    fn meeting(id: &str, at: &str) -> api::Meeting {
        api::Meeting { id: id.into(), title: Some(id.into()), starts_at: at.into(), live: false }
    }

    #[test]
    fn recent_calls_have_each_call_once_with_what_is_happening_to_it() {
        let mut i = Inner { recent: vec![meeting("sent", "2026-12-19T13:00:00Z"), meeting("old", "2026-12-18T09:00:00Z"), meeting("now", "2026-12-19T15:00:00Z")], person: person("ana", "ana"), ..Default::default() };
        i.known.insert("r1".into(), known("Launch review", Some("sent"), "2026-12-19T13:00:00Z"));
        i.known.insert("r2".into(), known("Offline call", None, "2026-12-19T14:00:00Z"));
        i.known.insert("r3".into(), known("Going on", Some("now"), "2026-12-19T15:00:00Z"));
        i.jobs.status("r1", UploadStatus::Done, 0);
        i.jobs.unsent("r2", 0);
        i.recording = Some(Recorded { id: "r3".into(), window_id: "w".into(), started_at: String::new(), live: true, speaking: vec![], register_at: None });
        let got: Vec<_> = rows(&i).into_iter().map(|r| (r.title.unwrap(), r.state)).collect();
        assert_eq!(got, [("Offline call".into(), Some("waiting")), ("sent".into(), Some("soon")), ("old".to_string(), None)]);
    }

    fn person(now: &str, first: &str) -> Person {
        Person { now: Some(now.into()).filter(|n: &String| !n.is_empty()), first: first.into() }
    }

    #[test]
    fn the_next_person_sees_and_sends_nothing_of_the_last() {
        let mut i = Inner::default();
        i.follow(person("ana", "ana"));
        let of = |who: Option<&str>, title: &str, meeting| Known { person: who.map(String::from), ..known(title, meeting, "2026-12-19T13:00:00Z") };
        i.known.insert("sent".into(), of(Some("ana"), "Her review", Some("m1")));
        i.known.insert("waiting".into(), of(Some("ana"), "Her offline call", None));
        i.known.insert("old".into(), of(None, "From before owners were kept", None));
        i.jobs.status("sent", UploadStatus::Done, 0);
        i.jobs.unsent("waiting", 0);
        i.jobs.unsent("old", 0);
        i.last = Some(("sent".into(), Instant::now()));
        i.cards = vec![(Card::Notes { meeting_id: "m1".into(), title: Some("Her review".into()) }, Instant::now()), (Card::SignIn, Instant::now())];
        i.take_recent(vec![meeting("m1", "2026-12-19T13:00:00Z")], &person("ana", "ana"));
        assert_eq!(rows(&i).len(), 3);

        // Signed out, then someone else in, with her last request for the list still on its way.
        for who in ["", "bia"] {
            i.follow(person(who, "ana"));
            i.take_recent(vec![meeting("m1", "2026-12-19T13:00:00Z")], &person("ana", "ana"));
            assert!(rows(&i).is_empty() && i.last.is_none(), "{who}");
            assert_eq!(i.cards.iter().map(|(c, _)| c).collect::<Vec<_>>(), [&Card::SignIn]);
            assert!(i.title("sent").is_none());
            let Inner { jobs, known, person, .. } = &mut i;
            assert!(jobs.due(9000, |id| known[id].belongs_to(person)).is_empty(), "nothing of hers is sent as {who:?}");
        }
        assert_eq!(i.jobs.waiting(|_| true), 2, "and nothing of hers is lost");

        i.follow(person("ana", "ana"));
        assert_eq!(rows(&i).len(), 3);
        let Inner { jobs, known, person, .. } = &mut i;
        assert_eq!(jobs.due(9001, |id| known[id].belongs_to(person)).len(), 3, "back, hers go on");
    }

    #[test]
    fn whose_a_recording_is_survives_a_restart() {
        let p = |metadata| recordem_desktop::Pending { recording_id: "r".into(), window: Window::default(), started_at: String::new(), ended_at: None, needs_token: true, metadata };
        let hers = left_behind(&p(serde_json::json!({ "title": "T", "person": "ana" })));
        assert!(hers.belongs_to(&person("ana", "bia")) && !hers.belongs_to(&person("bia", "bia")) && !hers.belongs_to(&person("", "ana")));
        let old = left_behind(&p(serde_json::json!({ "title": "T" })));
        assert!(old.belongs_to(&person("ana", "ana")) && !old.belongs_to(&person("bia", "ana")));
    }

    #[test]
    fn a_meeting_is_picked_alone_only_when_it_is_clear() {
        let m = |id: &str, by: &str| Match { meeting_id: id.into(), title: None, starts_at: String::new(), matched_by: by.into() };
        assert!(sure(&[]).is_none());
        assert_eq!(sure(&[m("a", "time")]).unwrap().meeting_id, "a");
        assert_eq!(sure(&[m("a", "link"), m("b", "time")]).unwrap().meeting_id, "a");
        assert!(sure(&[m("a", "time"), m("b", "time")]).is_none());
    }
}
