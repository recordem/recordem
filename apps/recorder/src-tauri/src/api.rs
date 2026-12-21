// The app's side of the Recordem API (packages/contract), as the person signed in: ask what a call is, and create the
// recording with an upload token for the engine, which sends everything else with it (like any Desktop SDK host's
// backend would). Creating is idempotent by the recording id the app picked, and asked again it gives a fresh token.
use crate::config::Config;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Match {
    pub meeting_id: String,
    pub title: Option<String>,
    pub starts_at: String,
    pub matched_by: String, // link | time
}

#[derive(Debug, Serialize)]
pub struct ContextRequest<'a> {
    pub at: String,
    pub url: Option<&'a str>,
    pub app: Option<&'a str>,
    pub title: Option<&'a str>,
}

#[derive(Debug, Serialize)]
pub struct NewRecording<'a> {
    pub id: &'a str,
    pub meeting_id: Option<&'a str>,
    pub started_at: &'a str,
    pub url: Option<&'a str>,
    pub app: Option<&'a str>,
    pub title: Option<&'a str>,
    /// Also an upload token, for the engine to send the recording with.
    pub upload: bool,
    /// What to capture (RecordingConfig): `{"tracks": []}` when no audio will be sent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct Upload {
    pub token: String,
}

#[derive(Debug, Deserialize)]
pub struct Recording {
    pub meeting_id: String,
    pub upload: Option<Upload>,
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(60)).build().expect("http client")
}

fn url(c: &Config, path: &str) -> String {
    format!("{}/v1{}", c.api_url.trim_end_matches('/'), path)
}

/// The server understood and said no: asking again gives the same answer.
#[derive(Debug)]
pub struct Refused(String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refused {}

async fn check(r: reqwest::Response) -> anyhow::Result<reqwest::Response> {
    if r.status().is_success() {
        return Ok(r);
    }
    let status = r.status();
    let body: serde_json::Value = r.json().await.unwrap_or_default();
    let msg = body.get("message").or_else(|| body.get("error")).and_then(|e| e.as_str()).unwrap_or("").to_string();
    if status == reqwest::StatusCode::FORBIDDEN {
        return Err(Refused(format!("403 {msg}")).into());
    }
    anyhow::bail!("{} {}", status.as_u16(), msg)
}

/// Checks the token works against this API (right audience, a workspace).
pub async fn me(c: &Config) -> anyhow::Result<()> {
    let r = client().get(url(c, "/me")).bearer_auth(crate::oauth::bearer(c).await?).send().await?;
    check(r).await?;
    Ok(())
}

pub async fn context(c: &Config, req: &ContextRequest<'_>) -> anyhow::Result<Vec<Match>> {
    #[derive(Deserialize)]
    struct Res {
        matches: Vec<Match>,
    }
    let r = client().post(url(c, "/meetings/context")).bearer_auth(crate::oauth::bearer(c).await?).json(req).send().await?;
    Ok(check(r).await?.json::<Res>().await?.matches)
}

/// Creates the recording (and its meeting, when it isn't linked to one). The same id again returns the same recording.
pub async fn create(c: &Config, r: &NewRecording<'_>) -> anyhow::Result<Recording> {
    let res = client().post(url(c, "/recordings")).bearer_auth(crate::oauth::bearer(c).await?).json(r).send().await?;
    Ok(check(res).await?.json().await?)
}

#[derive(Debug, Clone, Deserialize)]
pub struct Meeting {
    pub id: String,
    pub title: Option<String>,
    pub starts_at: String,
    pub live: bool,
}

/// The last meetings, newest first; what the calendar has for later isn't one of them.
pub async fn recent(c: &Config, limit: u8) -> anyhow::Result<Vec<Meeting>> {
    #[derive(Deserialize)]
    struct Page {
        items: Vec<Meeting>,
    }
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let r = client().get(url(c, "/meetings")).query(&[("limit", limit.to_string()), ("to", now)]).bearer_auth(crate::oauth::bearer(c).await?).send().await?;
    Ok(check(r).await?.json::<Page>().await?.items)
}

pub async fn meeting(c: &Config, id: &str) -> anyhow::Result<Meeting> {
    let r = client().get(url(c, &format!("/meetings/{id}"))).bearer_auth(crate::oauth::bearer(c).await?).send().await?;
    Ok(check(r).await?.json().await?)
}

/// Whether a recording's notes are written.
pub async fn notes_ready(c: &Config, recording_id: &str) -> anyhow::Result<bool> {
    let r = client().get(url(c, &format!("/recordings/{recording_id}/notes"))).bearer_auth(crate::oauth::bearer(c).await?).send().await?;
    if r.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(false);
    }
    check(r).await.map(|_| true)
}

/// Names a meeting.
pub async fn rename(c: &Config, meeting_id: &str, title: &str) -> anyhow::Result<()> {
    let body = serde_json::json!({ "title": title });
    let r = client().patch(url(c, &format!("/meetings/{meeting_id}"))).bearer_auth(crate::oauth::bearer(c).await?).json(&body).send().await?;
    check(r).await?;
    Ok(())
}

/// A meeting's page in the portal.
pub fn meeting_url(c: &Config, meeting_id: &str) -> String {
    format!("{}/m/{meeting_id}", c.web_url.trim_end_matches('/'))
}

/// A dictation as the account keeps it (PutDictation).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dictation {
    pub started_at: String,
    pub duration_ms: u64,
    pub text: String,
    pub language: Option<String>,
    pub model: Option<String>,
    pub app: Option<String>,
}

/// Keeps a dictation in the account; the same id again changes nothing new.
pub async fn put_dictation(c: &Config, id: &str, d: &Dictation) -> anyhow::Result<()> {
    let r = client().put(url(c, &format!("/dictations/{id}"))).bearer_auth(crate::oauth::bearer(c).await?).json(d).send().await?;
    check(r).await?;
    Ok(())
}

/// Its audio, after it (16 kHz WAV).
pub async fn put_dictation_audio(c: &Config, id: &str, wav: Vec<u8>) -> anyhow::Result<()> {
    let r = client().put(url(c, &format!("/dictations/{id}/audio"))).bearer_auth(crate::oauth::bearer(c).await?).header("content-type", "audio/wav").body(wav).send().await?;
    check(r).await?;
    Ok(())
}
