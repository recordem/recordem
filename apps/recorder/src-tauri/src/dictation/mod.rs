// Dictation: hold the shortcut (or tap it), speak, and the text is where the cursor is. The engine listens and writes
// (engine/src/dictation.rs); here are the shortcut, the pill at the foot of the screen, and putting the text in place.
// One thread runs it all, from one queue: keys, what the engine says, changes in the settings.
pub mod history;
pub mod hotkey;
mod keys;
pub mod paste;
mod text;

use crate::i18n::t;
use crate::{config, windows};
use hotkey::{HotKey, Key, Refused, Shortcut};
use keys::{Do, Keys};
use recordem_desktop::{DictationState, StartDictation};
use serde::Serialize;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// A dictation this long was forgotten on.
const LONGEST: Duration = Duration::from_secs(10 * 60);
/// The engine should have answered by then, even with a long one on a slow Mac.
const ANSWER: Duration = Duration::from_secs(90);

pub enum In {
    Key(Key),
    Engine { id: u64, state: DictationState, level: Option<f32>, text: Option<String>, took_ms: Option<u64>, error: Option<String> },
    /// The settings changed, or a permission did.
    Settings,
    /// Settings is waiting for a new shortcut to be pressed: ours lets go of the keyboard.
    Choosing(bool),
    /// The engine started again: it forgot what it was told.
    Engined,
}

/// What stands between the person and dictating.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// Accessibility is off: the text couldn't be put anywhere.
    Access,
    /// Another app has the shortcut.
    Taken,
}

static QUEUE: OnceLock<Sender<In>> = OnceLock::new();
static PROBLEM: Mutex<Option<Problem>> = Mutex::new(None);

pub fn send(what: In) {
    if let Some(q) = QUEUE.get() {
        let _ = q.send(what);
    }
}

pub fn problem() -> Option<Problem> {
    *PROBLEM.lock().unwrap()
}

/// At the start, on the main thread.
pub fn begin(app: &AppHandle) {
    let (tx, rx) = channel();
    let (keys, heard) = channel();
    hotkey::listen(keys);
    let _ = QUEUE.set(tx.clone());
    std::thread::spawn(move || heard.into_iter().try_for_each(|k| tx.send(In::Key(k))));
    let app = app.clone();
    std::thread::spawn(move || Desk { app, keys: Keys::Idle, id: 0, since: Instant::now(), until: None, hotkey: None, shortcut: None, ready: None, esc: None, choosing: false, pressed: None, others: None, stopped: None }.run(rx));
    send(In::Settings);
}

/// What the pill shows.
#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum Pill {
    Listening { level: f32 },
    Writing,
    Says { text: String },
}

struct Desk {
    app: AppHandle,
    keys: Keys,
    /// The dictation going on; answers about an older one are dropped.
    id: u64,
    /// When the current step began.
    since: Instant,
    /// The pill goes away by itself then.
    until: Option<Instant>,
    hotkey: Option<HotKey>,
    /// The shortcut as set, to know when it changes.
    shortcut: Option<String>,
    /// The model the engine keeps loaded for this.
    ready: Option<String>,
    esc: Option<HotKey>,
    choosing: bool,
    pressed: Option<Instant>,
    /// Whether another app takes keys first, and when that was last looked at.
    others: Option<(Instant, bool)>,
    stopped: Option<Instant>,
}

impl Desk {
    fn run(mut self, queue: Receiver<In>) {
        loop {
            match queue.recv_timeout(self.wait()) {
                Ok(In::Key(k)) => self.key(k),
                Ok(In::Engine { id, state, level, text, took_ms, error }) if id == self.id => match state {
                    DictationState::Listening if self.keys.listening() => self.pill(Pill::Listening { level: level.unwrap_or(0.0) }),
                    DictationState::Listening => {}
                    DictationState::Done => self.write(text.unwrap_or_default(), took_ms),
                    DictationState::Failed => {
                        eprintln!("dictation: {}", error.unwrap_or_default());
                        self.say(t("err_generic"));
                        self.over();
                    }
                },
                Ok(In::Engine { .. }) => {}
                Ok(In::Settings) => self.settle(),
                Ok(In::Choosing(on)) => {
                    self.choosing = on;
                    self.settle();
                }
                Ok(In::Engined) => {
                    self.ready = None;
                    if self.keys != Keys::Idle {
                        self.say(t("err_generic"));
                        self.over();
                    }
                    self.settle();
                }
                Err(RecvTimeoutError::Timeout) => self.tick(),
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    /// How long until `tick` has something to look at.
    fn wait(&self) -> Duration {
        if let Some(at) = self.until {
            return at.saturating_duration_since(Instant::now());
        }
        match self.keys {
            // Only while another app takes keys first: is ours among them?
            Keys::Idle if self.hotkey.is_some() && self.others.is_some_and(|(_, yes)| yes) => Duration::from_millis(100),
            Keys::Idle if self.hotkey.is_some() => Duration::from_secs(20),
            Keys::Idle => Duration::from_secs(3600),
            _ => Duration::from_secs(1),
        }
    }

    fn tick(&mut self) {
        if self.until.is_some_and(|at| Instant::now() >= at) {
            self.until = None;
            if self.keys == Keys::Idle {
                windows::hide_pill(&self.app);
            }
        }
        match self.keys {
            Keys::Idle => self.look_for_others(),
            Keys::Writing(_) if self.since.elapsed() > ANSWER => {
                self.say(t("err_generic"));
                self.over();
            }
            _ if self.since.elapsed() > LONGEST => {
                let act = self.keys.enough();
                self.act(act);
            }
            _ => {}
        }
    }

    fn look_for_others(&mut self) {
        if self.hotkey.is_none() {
            return;
        }
        if self.others.is_none_or(|(at, _)| at.elapsed() > Duration::from_secs(20)) {
            self.others = Some((Instant::now(), hotkey::others_take_keys()));
        }
        let Some(s) = self.shortcut.as_deref().and_then(|s| Shortcut::parse(s).ok()) else { return };
        if self.others.is_some_and(|(_, yes)| yes) && s.swallowed() {
            // Ours may only be a moment behind.
            std::thread::sleep(Duration::from_millis(120));
            if s.swallowed() && problem() != Some(Problem::Taken) {
                self.trouble(Some(Problem::Taken));
                crate::shortcut_taken(&self.app);
            }
        }
    }

    fn trouble(&self, p: Option<Problem>) {
        if std::mem::replace(&mut *PROBLEM.lock().unwrap(), p) != p {
            crate::changed(&self.app);
        }
    }

    /// The shortcut, the model and the pill as the settings want them.
    fn settle(&mut self) {
        let c = config::load();
        let usable = c.signed_in() && c.onboarded && c.dictation.on;
        let want = (usable && !self.choosing).then(|| c.dictation.shortcut.clone());
        let access = paste::allowed();
        if want.is_none() || want != self.shortcut || self.hotkey.is_none() {
            self.drop_hotkey();
            self.shortcut = want.clone();
            let taken = want.is_some_and(|w| match Shortcut::parse(&w) {
                Ok(s) => {
                    let got = self.on_main(move || s.register());
                    let refused = matches!(got, Err(Refused::Taken));
                    self.hotkey = got.ok();
                    refused
                }
                Err(_) => true,
            });
            self.others = None;
            if usable {
                self.trouble(if !access { Some(Problem::Access) } else { taken.then_some(Problem::Taken) });
                // Now, not in twenty seconds.
                self.look_for_others();
            } else {
                self.trouble(None);
            }
        } else if !access {
            self.trouble(Some(Problem::Access));
        } else if problem() == Some(Problem::Access) {
            self.trouble(None);
        }
        if usable {
            windows::make_pill(&self.app);
        }
        // Loaded while dictation is on (some hundred MB), so a phrase comes back in a moment; let go when it's off.
        let model = usable.then(|| c.asr_live.clone());
        if model != self.ready
            && let Ok(e) = crate::engine(&self.app)
        {
            match e.prepare_dictation(model.as_deref()) {
                Ok(()) => self.ready = model,
                Err(e) => eprintln!("dictation model: {e}"),
            }
        }
        if !usable && self.keys != Keys::Idle {
            let act = self.keys.esc();
            self.act(act);
        }
    }

    /// Carbon and AppKit want the main thread.
    fn on_main<T: Send + 'static>(&self, f: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = channel();
        let _ = self.app.run_on_main_thread(move || drop(tx.send(f())));
        rx.recv().expect("the main thread")
    }

    fn drop_hotkey(&mut self) {
        if let Some(h) = self.hotkey.take() {
            self.on_main(move || drop(h));
        }
    }

    fn key(&mut self, k: Key) {
        let act = match k {
            Key::Press(at) => {
                self.pressed = Some(at);
                if problem() == Some(Problem::Taken) {
                    self.trouble(None);
                }
                self.keys.press(at)
            }
            Key::Release(at) => self.keys.release(at),
            Key::Esc => self.keys.esc(),
        };
        self.act(act);
    }

    fn act(&mut self, what: Option<Do>) {
        match what {
            None => {}
            Some(Do::Start) => self.start(),
            Some(Do::Stop) => {
                self.since = Instant::now();
                self.stopped = Some(self.since);
                self.pill(Pill::Writing);
                let id = self.id;
                if let Err(e) = crate::engine(&self.app).and_then(|e| e.stop_dictation(id).map_err(|e| e.to_string())) {
                    eprintln!("dictation: {e}");
                    self.say(t("err_generic"));
                    self.over();
                }
            }
            Some(Do::Cancel) => {
                if let Ok(e) = crate::engine(&self.app) {
                    let _ = e.cancel_dictation(self.id);
                }
                // Whatever is still on its way is about an older one.
                self.id += 1;
                self.rest();
                windows::hide_pill(&self.app);
            }
        }
    }

    fn start(&mut self) {
        self.since = Instant::now();
        self.until = None;
        self.id += 1;
        if !paste::allowed() {
            self.keys = Keys::Idle;
            self.trouble(Some(Problem::Access));
            crate::show_page(&self.app, "dictation");
            return;
        }
        // A password field: nothing is listened to, and nothing could be written.
        if hotkey::secure_input() {
            self.keys = Keys::Idle;
            return self.say(t("dc_secure"));
        }
        let d = StartDictation { id: self.id, vocabulary: config::load().dictation.words };
        if let Err(e) = crate::engine(&self.app).and_then(|e| e.start_dictation(&d).map_err(|e| e.to_string())) {
            eprintln!("dictation: {e}");
            self.keys = Keys::Idle;
            return self.say(t("err_generic"));
        }
        self.pill(Pill::Listening { level: 0.0 });
        if self.esc.is_none() {
            self.esc = self.on_main(hotkey::esc);
        }
    }

    /// The text is here: cleaned, put where the cursor is, and kept in the history.
    fn write(&mut self, said: String, took_ms: Option<u64>) {
        let c = config::load();
        let mut text = text::with_names(&said, &c.dictation.words);
        if c.dictation.fillers {
            text = text::without_sounds(&text, &config::languages(&c.languages));
        }
        let text = text.trim().to_string();
        if text.is_empty() {
            self.say(t("dc_nothing"));
            return self.over();
        }
        history::add(&text);
        if hotkey::secure_input() {
            self.say(t("dc_secure"));
            return self.over();
        }
        let app = self.app.clone();
        let pasted = self.on_main(move || {
            // Two dictations in a row, or one after a word: a space between them.
            let space = paste::before_cursor().is_some_and(|b| !b.is_whitespace() && !"([{\"'“‘¿¡/@#-".contains(b));
            paste::paste(&app, &if space && !text.starts_with([',', '.', '?', '!']) { format!(" {text}") } else { text })
        });
        if let Some(t0) = self.stopped.take() {
            eprintln!("dictation: {} ms from the key to the text ({} in the model)", t0.elapsed().as_millis(), took_ms.unwrap_or(0));
        }
        if pasted {
            windows::hide_pill(&self.app);
        } else {
            self.say(t("err_generic"));
        }
        let _ = self.app.emit("dictated", ());
        self.over();
    }

    /// This one is done; the next may already be waiting.
    fn over(&mut self) {
        let next = self.keys.written();
        if next.is_some() {
            self.act(next);
        } else {
            self.rest();
        }
    }

    /// Esc goes back to whoever it belongs to.
    fn rest(&mut self) {
        if let Some(e) = self.esc.take() {
            self.on_main(move || drop(e));
        }
    }

    fn pill(&self, p: Pill) {
        windows::show_pill(&self.app);
        let _ = self.app.emit_to("pill", "pill", p);
    }

    /// A word on the pill, for a moment.
    fn say(&mut self, text: String) {
        self.pill(Pill::Says { text });
        self.until = Some(Instant::now() + Duration::from_millis(2200));
    }
}
