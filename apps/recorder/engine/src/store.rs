// What is kept of each recording on the disk: recordings/<id>/meta.json, next to its audio.
use crate::api;
use recordem_desktop::Window;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

/// The call as meta.json keeps it (the recorder app's format since 0.1, so its unsent recordings still read).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct Call {
    pub(crate) app_id: Option<String>,
    pub(crate) app_name: Option<String>,
    pub(crate) app: Option<String>, // google_meet | zoom | microsoft_teams | … for the API
    pub(crate) title: Option<String>,
    pub(crate) url: Option<String>,
}

impl Call {
    pub(crate) fn of(w: &Window) -> Call {
        Call { app_id: w.app_id.clone(), app_name: w.app_name.clone(), app: w.platform.clone(), title: w.title.clone(), url: w.url.clone() }
    }

    pub(crate) fn window(&self, id: &str) -> Window {
        Window { id: id.into(), title: self.title.clone(), url: self.url.clone(), platform: self.app.clone(), app_id: self.app_id.clone(), app_name: self.app_name.clone() }
    }
}

/// What a recording knows before it has a transcript; saved as meta.json next to the audio.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Meta {
    pub(crate) id: String,
    /// Kept from recordings the app made before the engine: the meeting it picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) meeting_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    pub(crate) call: Call,
    pub(crate) started_at: String,
    pub(crate) ended_at: Option<String>,
    pub(crate) language: String, // the languages its turns may be in ("pt,en")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) window_id: Option<String>,
    /// The token it is sent with; a fresh one replaces it (`set_upload_token`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) upload_token: Option<String>,
    /// The server that gave it: it is sent nowhere else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) token_server: Option<String>,
    /// Who was signed in to the host when it started (Settings::owner).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) owner: Option<String>,
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    pub(crate) metadata: serde_json::Value,
}

impl Meta {
    pub(crate) fn pass(&self) -> api::Pass {
        api::Pass { owner: self.owner.clone(), server: self.token_server.clone(), token: self.upload_token.clone() }
    }
}

/// Whole or not at all: a crash in the middle of a write leaves the file that was there.
pub(crate) fn write_json<T: Serialize>(p: &Path, v: &T) -> anyhow::Result<()> {
    let part = p.with_extension("json.part");
    std::fs::write(&part, serde_json::to_vec_pretty(v)?)?;
    std::fs::rename(&part, p)?;
    Ok(())
}

/// Changes a recording's meta.json. Its end and its token can arrive at the same time, from two threads: one change at
/// a time, or one of them would be lost (and without its end, a recording is never sent).
pub(crate) fn update_meta(dir: &Path, f: impl FnOnce(&mut Meta)) -> anyhow::Result<Meta> {
    try_update_meta(dir, |m| {
        f(m);
        Ok(())
    })
}

/// `update_meta`, with nothing changed when `f` refuses.
pub(crate) fn try_update_meta(dir: &Path, f: impl FnOnce(&mut Meta) -> anyhow::Result<()>) -> anyhow::Result<Meta> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap();
    let path = dir.join("meta.json");
    let mut meta: Meta = read_json(&path)?;
    f(&mut meta)?;
    write_json(&path, &meta)?;
    Ok(meta)
}

pub(crate) fn read_json<T: for<'a> Deserialize<'a>>(p: &Path) -> anyhow::Result<T> {
    Ok(serde_json::from_slice(&std::fs::read(p)?)?)
}
