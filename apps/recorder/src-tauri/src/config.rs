// Where the recorder keeps its state: ~/Library/Application Support/Recordem/ ("Recordem Dev/" for a dev build)
//   config.json            the server's addresses, the sign-in tokens, languages, call behaviour, mic, vocabulary
//   dictations.json        the last dictations (dictation/history.rs)
//   icons/                 call apps' icons for the card
//   models/, recordings/   the engine's (recordem-desktop), which gets this folder as its data dir
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    /// The Recordem API (resource server); also the audience of the tokens.
    #[serde(default = "default_api")]
    pub api_url: String,
    /// The identity provider that signs people in (OAuth 2.1).
    #[serde(default = "default_auth")]
    pub auth_url: String,
    /// The portal, for links people open (a meeting's page).
    #[serde(default = "default_web")]
    pub web_url: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub token_expires_at: i64,
    /// Who is signed in, for the window.
    #[serde(default)]
    pub account: String,
    /// The languages calls may be in, comma-separated ("pt,en"): each turn is transcribed in the one it sounds like.
    #[serde(default = "default_languages")]
    pub languages: String,
    /// Keep a local copy of the audio after it is sent (off: the server's copy is the only one).
    #[serde(default)]
    pub keep_audio: bool,
    /// Send a call's audio after its transcript, to play it back on the web (off: only the transcript goes).
    #[serde(default = "yes")]
    pub send_audio: bool,
    /// Also record your own microphone at 48 kHz, without echo cancellation, as its own track: to hear yourself
    /// (pronunciation, pace) months later. The call's own mix stays 16 kHz.
    #[serde(default = "yes")]
    pub voice_hq: bool,
    #[serde(default = "yes")]
    pub launch_at_login: bool,
    /// Send, after a call, what the call app's window looked like when reading it broke (dumps.rs): only its stage,
    /// to fix the reader profile. Off unless chosen; on in a dev build.
    #[serde(default = "dev_build")]
    pub share_reader_dumps: bool,
    /// When a call starts: ask (default), auto (record right away when it matches a meeting), off.
    #[serde(default = "default_on_call")]
    pub on_call: String,
    /// Input device by name; None = the system default.
    #[serde(default)]
    pub mic_device: Option<String>,
    /// Transcribe while the call goes on too (the live transcript in the portal), not only after it.
    #[serde(default = "yes")]
    pub live: bool,
    /// Extra words for Whisper (one per line).
    #[serde(default)]
    pub vocabulary: String,
    /// Speech recognition engine for the live draft and for the pass after the call (asr.rs): "whisper", "parakeet",
    /// "parakeet:ultra". Whisper reads Portuguese best in our tests; Parakeet is faster and leaves CPU and GPU to the
    /// call. A new install starts with the one that suits the Mac (hardware.rs); a file that doesn't say is from before
    /// there was a choice, when it was always Whisper.
    #[serde(default = "default_asr")]
    pub asr_live: String,
    #[serde(default = "default_asr")]
    pub asr_final: String,
    /// The permissions step was seen through once (it comes back by itself if a required permission goes missing).
    #[serde(default)]
    pub onboarded: bool,
    /// They chose to go on without the Accessibility permission: nobody else in a call gets a name.
    #[serde(default)]
    pub unnamed: bool,
    /// The interface's language: "en", "pt", "es"; empty = the system's.
    #[serde(default)]
    pub ui_language: String,
    /// Who was signed in as the version that keeps whose a recording is first opened: the older ones are theirs, once the
    /// engine wrote it down (then, and when nobody was, it is ""). None: that version hasn't opened yet.
    #[serde(default)]
    pub older_are: Option<String>,
    #[serde(default)]
    pub dictation: Dictation,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Dictation {
    /// Off until they turn it on: it needs Accessibility, and a shortcut other apps may want.
    pub on: bool,
    /// As dictation/hotkey.rs reads it.
    pub shortcut: String,
    /// Leave out hesitation sounds.
    pub fillers: bool,
    /// Names and terms, one per line; apart from the calls' vocabulary.
    pub words: String,
    /// Keep each dictation in the account too, like the calls (dictation/outbox.rs): to find it, play it back and let
    /// agents read it.
    pub send: bool,
    /// With its audio (off: only the text).
    pub send_audio: bool,
}

impl Default for Dictation {
    fn default() -> Self {
        Dictation { on: false, shortcut: "Alt+Space".into(), fillers: true, words: String::new(), send: true, send_audio: true }
    }
}

/// Where the server lives; a build for a deployment sets RECORDEM_API_URL / RECORDEM_AUTH_URL / RECORDEM_WEB_URL.
fn default_api() -> String {
    option_env!("RECORDEM_API_URL").unwrap_or("https://api.recordem.dev").into()
}

fn default_auth() -> String {
    option_env!("RECORDEM_AUTH_URL").unwrap_or("https://auth.recordem.dev").into()
}

fn default_web() -> String {
    option_env!("RECORDEM_WEB_URL").unwrap_or("https://app.recordem.dev").into()
}

/// English and Portuguese unless the person picks otherwise.
const DEFAULT_LANGUAGES: &str = "en,pt";

fn default_languages() -> String {
    DEFAULT_LANGUAGES.into()
}

/// "pt,en" → ["pt", "en"]; nothing usable → the default pair. Codes are Whisper's (pt, en, es, …): the engine drops
/// one it doesn't know.
pub fn languages(s: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for l in s.split(',').map(|l| l.trim().to_lowercase()) {
        let code = (2..=3).contains(&l.len()) && l.chars().all(|c| c.is_ascii_lowercase());
        if code && !out.contains(&l) {
            out.push(l);
        }
    }
    if out.is_empty() { languages(DEFAULT_LANGUAGES) } else { out }
}

fn default_asr() -> String {
    "whisper".into()
}

fn default_on_call() -> String {
    "ask".into()
}

fn yes() -> bool {
    true
}

fn dev_build() -> bool {
    option_env!("RECORDEM_APP").is_some()
}

/// Which app this is: "Recordem", or "Recordem Dev" from scripts/dev-build.sh. The dev build is an app of its own
/// next to the release: its own folder (config, sign-in, recordings) and its own links (recordem-dev://), so testing
/// local code never touches the release's account or data.
pub const APP: &str = match option_env!("RECORDEM_APP") { Some(a) => a, None => "Recordem" };
pub const SCHEME: &str = match option_env!("RECORDEM_SCHEME") { Some(s) => s, None => "recordem" };

/// Also the engine's data dir (models/, recordings/, profiles.json): it keeps them where the app always has.
pub fn root() -> PathBuf {
    dirs::data_dir().expect("no data dir").join(APP)
}

fn path() -> PathBuf {
    root().join("config.json")
}

pub fn load() -> Config {
    std::fs::read(path())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| serde_json::from_str("{}").expect("defaults"))
}

/// The very first run: the model is picked for this Mac. Any file that is there already is someone's choice.
pub fn first_run(model: impl FnOnce() -> &'static str) {
    if !path().exists() {
        let model = model();
        let r = update(|c| (c.asr_final, c.asr_live) = (model.into(), model.into()));
        if let Err(e) = r {
            eprintln!("first settings not saved: {e}");
        }
    }
}

impl Config {
    pub fn signed_in(&self) -> bool {
        !self.api_url.is_empty() && !self.refresh_token.is_empty()
    }

    /// Who is signed in, where: the server, the workspace and the user the access token is for. Read from the token
    /// itself, so it is known offline and after it expired. None when nobody is.
    pub fn person(&self) -> Option<String> {
        if !self.signed_in() {
            return None;
        }
        let claims = recordem_desktop::token_claims(&self.access_token).unwrap_or_default();
        let claim = |k: &str| claims.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let who = match claim("sub") {
            s if s.is_empty() => self.account.clone(),
            s => s,
        };
        Some(format!("{} {} {who}", self.api_url.trim_end_matches('/'), claim("workspace")))
    }
}

/// At every start, before anyone can sign in: who the recordings without an owner belong to is decided the first time,
/// and never guessed from who signs in later.
pub fn note_older() {
    if load().older_are.is_none()
        && let Err(e) = update(decide_older)
    {
        eprintln!("settings not saved: {e}");
    }
}

fn decide_older(c: &mut Config) {
    if c.older_are.is_none() {
        c.older_are = Some(c.person().unwrap_or_default());
    }
}

/// Changes the settings. The tokens renew on their own while the window saves what was clicked: one change at a time,
/// each on top of the last, or a renewed token would be lost and the person signed out.
pub fn update(f: impl FnOnce(&mut Config)) -> anyhow::Result<Config> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut c = load();
    f(&mut c);
    write_private(&path(), &serde_json::to_vec_pretty(&c)?)?;
    Ok(c)
}

/// A file only this user can read, written whole or not at all.
pub fn write_private(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::create_dir_all(root())?;
    let part = path.with_extension("part");
    let _ = std::fs::remove_file(&part);
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&part)?.write_all(bytes)?;
    std::fs::rename(&part, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What 0.3.6 wrote, and what older versions did: nothing a person chose changes with the update.
    #[test]
    fn the_settings_of_older_versions_stay() {
        let old: Config = serde_json::from_str(r#"{"api_url":"https://a","refresh_token":"r","languages":"pt","on_call":"auto","asr_live":"whisper","asr_final":"parakeet:ultra","onboarded":true,"unnamed":true,"keep_audio":true}"#).unwrap();
        assert!(old.signed_in() && old.onboarded && old.unnamed && old.keep_audio && old.send_audio && old.live && old.voice_hq && old.launch_at_login);
        assert_eq!((old.asr_live.as_str(), old.asr_final.as_str(), old.on_call.as_str(), old.languages.as_str()), ("whisper", "parakeet:ultra", "auto", "pt"));
        assert_eq!(old.ui_language, "");
        assert_eq!(old.dictation, Dictation { on: false, shortcut: "Alt+Space".into(), fillers: true, words: String::new(), send: true, send_audio: true });
        let older: Config = serde_json::from_str(r#"{"refresh_token":"r"}"#).unwrap();
        assert_eq!(older.asr_final, "whisper", "from before there was a choice");
    }

    #[test]
    fn a_person_is_a_user_of_a_workspace_of_a_server() {
        use base64::Engine;
        let token = |sub: &str, ws: &str, exp: i64| format!("x.{}.x", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(format!(r#"{{"sub":"{sub}","workspace":"{ws}","exp":{exp}}}"#)));
        let at = |api: &str, access: String| serde_json::from_value::<Config>(serde_json::json!({ "api_url": api, "refresh_token": "r", "access_token": access })).unwrap();
        let ana = at("https://a", token("ana", "w", 1)).person();
        assert_eq!(at("https://a/", token("ana", "w", 2)).person(), ana, "the same with a renewed token");
        assert_ne!(at("https://a", token("bia", "w", 1)).person(), ana);
        assert_ne!(at("https://a", token("ana", "other", 1)).person(), ana);
        assert_ne!(at("https://b", token("ana", "w", 1)).person(), ana);
        // Updated while she was signed in: the older recordings are hers, whoever comes next. Updated signed out: nobody's.
        let mut c = at("https://a", token("ana", "w", 1));
        decide_older(&mut c);
        c.access_token = token("bia", "w", 1);
        decide_older(&mut c);
        assert_eq!(c.older_are, ana);
        let mut c = at("https://a", String::new());
        c.refresh_token.clear();
        decide_older(&mut c);
        (c.refresh_token, c.access_token) = ("r".into(), token("bia", "w", 1));
        decide_older(&mut c);
        assert_eq!(c.older_are.as_deref(), Some(""));
        let mut out = at("https://a", token("ana", "w", 1));
        crate::oauth::forget(&mut out);
        assert_eq!(out.person(), None);
    }
}
