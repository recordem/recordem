// Dictation: hold the shortcut (or tap it), speak, and the text is where the cursor is. The engine listens and writes
// (engine/src/dictation.rs); here are the shortcut, the pill at the foot of the screen, and putting the text in place.
// One thread runs it all, from one queue: keys, what the engine says, changes in the settings.
pub mod history;
pub mod hotkey;
mod keys;
pub mod outbox;
pub mod paste;
mod text;

use crate::i18n::t;
use crate::{config, windows};
use hotkey::{HotKey, Key, Refused, Shortcut};
use keys::{Do, Keys, Late};
use recordem_desktop::{DictationState, StartDictation};
use serde::Serialize;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub enum In {
    Key(Key),
    Engine { id: u64, state: DictationState, level: Option<f32>, text: Option<String>, language: Option<String>, took_ms: Option<u64>, error: Option<String>, model: Option<String>, audio: Option<String> },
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
    std::thread::spawn(move || Desk { app, keys: Keys::Idle, id: Current::default(), since: Instant::now(), until: None, hotkey: None, shortcut: None, ready: None, esc: None, choosing: false, pressed: None, others: None, stopped: None, said: None }.run(rx));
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
    id: Current,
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
    /// The dictation going on, as the account will know it: its id, and when it started.
    said: Option<Said>,
}

struct Said {
    id: String,
    at: chrono::DateTime<chrono::Utc>,
    began: Instant,
}

/// Runs `each` on everything that comes, or on None when nothing did for as long as `wait` says, and `always` after
/// every one of them: something that keeps coming doesn't put off what is due.
fn attend<S, T>(queue: &Receiver<T>, s: &mut S, wait: impl Fn(&S) -> Duration, each: impl Fn(&mut S, Option<T>), always: impl Fn(&mut S)) {
    loop {
        match queue.recv_timeout(wait(s)) {
            Ok(x) => each(s, Some(x)),
            Err(RecvTimeoutError::Timeout) => each(s, None),
            Err(RecvTimeoutError::Disconnected) => return,
        }
        always(s);
    }
}

/// What the engine said about how it was written.
struct Heard {
    language: Option<String>,
    model: Option<String>,
    /// The audio was written, to go with the text.
    audio: bool,
}

/// Which dictation an answer may be about: the last one, until it is given up on.
#[derive(Default)]
struct Current(u64);

impl Current {
    fn next(&mut self) -> u64 {
        self.0 += 1;
        self.0
    }

    /// Whatever is still on its way about it comes too late: it would be written wherever the cursor is by then.
    fn give_up(&mut self) {
        self.0 += 1;
    }

    fn is(&self, id: u64) -> bool {
        self.0 == id
    }
}

impl Desk {
    fn run(mut self, queue: Receiver<In>) {
        attend(&queue, &mut self, Desk::wait, Desk::take, Desk::late);
    }

    fn take(&mut self, what: Option<In>) {
        match what {
            Some(In::Key(k)) => self.key(k),
            Some(In::Engine { id, state, level, text, language, took_ms, error, model, audio }) if self.id.is(id) => match state {
                DictationState::Listening if self.keys.listening() => self.pill(Pill::Listening { level: level.unwrap_or(0.0) }),
                DictationState::Listening => {}
                DictationState::Done => self.write(text.unwrap_or_default(), took_ms, Heard { language, model, audio: audio.is_some() }),
                DictationState::Failed => {
                    self.forget_audio();
                    eprintln!("dictation: {}", error.unwrap_or_default());
                    self.say(t("err_generic"));
                    self.over();
                }
            },
            // Too late for the cursor: its audio, if any, has no text to go with.
            Some(In::Engine { audio: Some(path), .. }) => drop(std::fs::remove_file(path)),
            Some(In::Engine { .. }) => {}
            Some(In::Settings) => self.settle(),
            Some(In::Choosing(on)) => {
                self.choosing = on;
                self.settle();
            }
            Some(In::Engined) => {
                self.ready = None;
                if self.keys != Keys::Idle {
                    self.id.give_up();
                    self.say(t("err_generic"));
                    self.over();
                }
                self.settle();
            }
            None => self.tick(),
        }
    }

    /// Ends what went on for too long.
    fn late(&mut self) {
        match self.keys.late(self.since.elapsed()) {
            None => {}
            Some(Late::Listening) => {
                let act = self.keys.enough();
                self.act(act);
            }
            Some(Late::Writing) => {
                let id = self.id.0;
                self.id.give_up();
                if let Ok(e) = crate::engine(&self.app) {
                    let _ = e.cancel_dictation(id);
                }
                self.say(t("err_generic"));
                self.over();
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
        if self.keys == Keys::Idle {
            self.look_for_others();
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
        // Turned on in the first setup, it may still be downloading: settled again when it is here.
        let model = (usable && crate::models_ready(&self.app)).then(|| c.asr_live.clone());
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
                let id = self.id.0;
                if let Err(e) = crate::engine(&self.app).and_then(|e| e.stop_dictation(id).map_err(|e| e.to_string())) {
                    eprintln!("dictation: {e}");
                    self.say(t("err_generic"));
                    self.over();
                }
            }
            Some(Do::Cancel) => {
                if let Ok(e) = crate::engine(&self.app) {
                    let _ = e.cancel_dictation(self.id.0);
                }
                self.id.give_up();
                self.forget_audio();
                self.rest();
                windows::hide_pill(&self.app);
            }
        }
    }

    fn start(&mut self) {
        self.since = Instant::now();
        self.until = None;
        let id = self.id.next();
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
        let c = config::load();
        self.forget_audio();
        let said = Said { id: uuid::Uuid::new_v4().to_string(), at: chrono::Utc::now(), began: Instant::now() };
        // The audio is kept only to go to the account with the text.
        let audio_to = (c.signed_in() && c.dictation.send && c.dictation.send_audio).then(|| outbox::audio_path(&said.id).to_string_lossy().to_string());
        if audio_to.is_some() {
            let _ = std::fs::create_dir_all(outbox::audio_path(&said.id).parent().expect("a folder"));
        }
        self.said = Some(said);
        let d = StartDictation { id, vocabulary: c.dictation.words, audio_to };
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

    /// An audio file that won't go anywhere: the dictation it was for ended without a text.
    fn forget_audio(&mut self) {
        if let Some(s) = self.said.take() {
            outbox::drop_audio(&s.id);
        }
    }

    /// The text is here: cleaned, put where the cursor is, kept in the history and, when the person keeps their
    /// dictations in their account, on its way there (outbox.rs).
    fn write(&mut self, said: String, took_ms: Option<u64>, heard: Heard) {
        let c = config::load();
        let mut text = text::with_names(&said, &c.dictation.words);
        if c.dictation.fillers {
            text = text::without_sounds(&text, &config::languages(&c.languages));
        }
        let text = text.trim().to_string();
        if text.is_empty() {
            self.forget_audio();
            self.say(t("dc_nothing"));
            return self.over();
        }
        history::add(&text);
        if let Some(s) = self.said.take() {
            match c.person().filter(|_| c.dictation.send) {
                Some(person) => {
                    let ms = self.stopped.map_or(s.began.elapsed(), |at| at.saturating_duration_since(s.began)).as_millis() as u64;
                    let app = self.on_main(paste::frontmost);
                    let dictation = crate::api::Dictation { started_at: s.at.to_rfc3339(), duration_ms: ms, text: text.clone(), language: heard.language, model: heard.model, app };
                    outbox::keep(&outbox::Pending { id: s.id.clone(), person, dictation });
                    if !heard.audio {
                        outbox::drop_audio(&s.id);
                    }
                    outbox::send();
                }
                None => outbox::drop_audio(&s.id),
            }
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_due_isnt_put_off_by_what_keeps_coming() {
        // A level every 2 ms, never a quiet moment for the timeout; the limit is 40 ms.
        let (tx, rx) = channel();
        std::thread::spawn(move || (0..200).try_for_each(|n| {
            std::thread::sleep(Duration::from_millis(2));
            tx.send(n)
        }));
        let (began, mut ended) = (Instant::now(), None);
        attend(&rx, &mut ended, |_| Duration::from_secs(1), |_, x| assert!(x.is_some(), "never idle"), |ended| {
            if ended.is_none() && began.elapsed() > Duration::from_millis(40) {
                *ended = Some(began.elapsed());
            }
        });
        assert!(ended.expect("it ended") < Duration::from_millis(200));
    }

    #[test]
    fn an_answer_that_comes_too_late_is_about_nothing() {
        let mut c = Current::default();
        let first = c.next();
        assert!(c.is(first));
        c.give_up();
        assert!(!c.is(first), "timed out: its text must not be written");
        let second = c.next();
        assert!(c.is(second) && !c.is(first));
    }
}
