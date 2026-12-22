// After a call: its recording is transcribed, its voices named, and it is sent; what couldn't be stays on the disk and is
// picked up again at the next start.
use crate::store::{Meta, read_json, update_meta, write_json};
use crate::{Engine, api, asr, capture, config, diarize, dumps, now, participants, transcribe};
use recordem_desktop::{Event, Pending, UploadStatus};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

/// Audio nobody has written to for this long is of a recording that is over, however it ended.
const QUIET: Duration = Duration::from_secs(6 * capture::SAVE_EVERY.as_secs());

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

impl Engine {
    fn status(&self, id: &str, status: UploadStatus, progress: Option<u32>, error: Option<String>) {
        self.emit(Event::UploadStatus { recording_id: id.into(), status, progress, error });
    }

    /// Tells the server the recording failed for good (best effort: with no usable token, only the host knows).
    pub(crate) async fn report(&self, dir: &Path, reason: &str, message: &str) {
        let Ok(meta) = read_json::<Meta>(&dir.join("meta.json")) else { return };
        let Ok(target) = meta.pass().target() else { return };
        if let Err(e) = api::report_failure(&target, &meta.id, reason, message).await {
            eprintln!("failure of {} not reported: {e}", meta.id);
        }
    }

    /// Transcribe (unless already done) and send one recording directory. One at a time.
    pub(crate) async fn process(&self, dir: PathBuf) {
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
        match self.transcribe_and_send(id, dir).await {
            Ok(waiting) => waiting,
            // Another engine was at it too (the app closed and opened again while its last one was finishing), and sent it.
            Err(_) if dir.join("sent").exists() => {
                self.status(id, UploadStatus::Done, Some(1000), None);
                None
            }
            Err(e) => {
                self.status(id, UploadStatus::Failed, None, Some(format!("{e:#}")));
                None
            }
        }
    }

    async fn transcribe_and_send(&self, id: &str, dir: &Path) -> anyhow::Result<Option<Option<String>>> {
        let meta: Meta = read_json(&dir.join("meta.json")).map_err(|e| anyhow::anyhow!("unreadable recording: {e}"))?;
        let transcript = match read_json(&dir.join("transcript.json")) {
            Ok(t) => t,
            Err(_) => self.transcript(id, dir, &meta).await?,
        };
        // From the disk again: transcribing takes minutes, and the token often arrives meanwhile.
        let pass = read_json(&dir.join("meta.json")).unwrap_or(meta).pass();
        if let Err(held) = pass.target() {
            self.status(id, UploadStatus::Waiting, None, Some(held.to_string()));
            return Ok(Some(pass.token));
        }
        self.status(id, UploadStatus::Uploading, Some(1000), None);
        let cfg = config::load();
        match send(&pass, id, dir, &transcript, &cfg).await {
            Ok(()) => {
                let _ = std::fs::write(dir.join("sent"), now());
                if !cfg.keep_audio {
                    let f = capture::files(dir);
                    for p in [f.mic, f.system, f.mic_hq, dir.join("call.m4a"), dir.join("voice.m4a")] {
                        let _ = std::fs::remove_file(p);
                    }
                }
                self.status(id, UploadStatus::Done, Some(1000), None);
                Ok(None)
            }
            Err(e) if e.is::<api::Unauthorized>() || e.is::<api::Held>() => {
                self.status(id, UploadStatus::Waiting, None, Some(e.to_string()));
                Ok(Some(pass.token))
            }
            Err(e) => anyhow::bail!("couldn't send it ({e}); it stays on this computer and is tried again at the next start"),
        }
    }

    /// The whole call as text, with a name on each line; kept in transcript.json, so it is made once.
    async fn transcript(&self, id: &str, dir: &Path, meta: &Meta) -> anyhow::Result<api::Transcript> {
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
        let (d, languages, cfg) = (dir.to_path_buf(), meta.language.clone(), config::load());
        let model = format!("{} + silero vad + pyannote", asr::describe(&cfg.asr_final));
        let segments = tokio::task::spawn_blocking(move || {
            let f = capture::files(&d);
            transcribe::run(&capture::read(&f.mic)?, &capture::read(&f.system)?, diarize::found(&d), &languages, &cfg.vocabulary, &cfg.asr_final, &progress)
        })
        .await;
        ticker.abort();
        let mut segments = match segments.map_err(anyhow::Error::from).and_then(|r| r) {
            Ok(s) => s,
            Err(e) => {
                let m = format!("transcription failed: {e}");
                self.report(dir, "transcription_failed", &m).await;
                anyhow::bail!(m);
            }
        };
        // Names for the lines, from who the call app showed speaking.
        let speakers = participants::name_lines(&participants::read(dir), &mut segments);
        let t = api::Transcript { ended_at: meta.ended_at.clone().unwrap_or_else(now), language: Some(spoken(&segments)), model: Some(model), segments, speakers };
        write_json(&dir.join("transcript.json"), &t)?;
        Ok(t)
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

    /// Recordings the app never got to end (it crashed, the Mac went off) end where their audio does, and are then like
    /// any other. Not one that is still being written: another engine may be at it.
    pub(crate) fn recover(&self) -> Vec<PathBuf> {
        let ended = |dir: &PathBuf| -> Option<()> {
            let meta = read_json::<Meta>(&dir.join("meta.json")).ok().filter(|m| m.ended_at.is_none())?;
            let written = std::fs::metadata(capture::files(dir).system).ok()?.modified().ok()?;
            let length = capture::length(dir);
            if written.elapsed().ok()? < QUIET || length.is_zero() {
                return None;
            }
            let end = chrono::DateTime::parse_from_rfc3339(&meta.started_at).ok()? + length;
            update_meta(dir, |m| m.ended_at = Some(end.to_rfc3339())).ok()?;
            eprintln!("recording {} was cut short: kept, {} s of it", meta.id, length.as_secs());
            Some(())
        };
        self.unsent().into_iter().filter(|d| ended(d).is_some()).collect()
    }

    /// At `init`: finish whatever an earlier run left behind (quit mid-transcription, offline, cut short…).
    pub(crate) async fn resume(&self) {
        self.recover();
        let (over, open): (Vec<_>, Vec<_>) = self.unsent().into_iter().partition(|d| read_json::<Meta>(&d.join("meta.json")).is_ok_and(|m| m.ended_at.is_some()));
        for dir in over {
            self.process(dir).await;
        }
        // Opened again right after a crash: too soon to tell what was cut short from what is being recorded.
        if !open.is_empty() {
            tokio::time::sleep(QUIET).await;
            for dir in self.recover() {
                self.process(dir).await;
            }
        }
    }
}

/// The text first (the part that matters), then the audio: the whole call, and your own voice in high quality, unless
/// the person sends no audio (`send_audio`). All idempotent, so a retry resends everything. Each asks again whether it
/// may go: uploading an hour of audio takes minutes, and someone else can have signed in meanwhile.
async fn send(pass: &api::Pass, id: &str, dir: &Path, transcript: &api::Transcript, cfg: &config::Config) -> anyhow::Result<()> {
    api::deliver(&pass.target()?, id, transcript).await?;
    if cfg.send_audio {
        let d = dir.to_path_buf();
        let (mix, voice) = tokio::task::spawn_blocking(move || anyhow::Ok((capture::call_m4a(&d)?, capture::voice_m4a(&d)?))).await??;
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
    Ok(())
}
