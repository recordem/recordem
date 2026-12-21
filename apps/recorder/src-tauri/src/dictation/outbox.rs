// Dictations on their way to the account (PUT /v1/dictations/{id}, then its audio), like a call's recording: each waits
// in a folder until it gets there, so one dictated offline, or while the server was away, arrives later (at the next
// dictation, or the next start). Each belongs to who was signed in when it was dictated and goes only to their account:
// while someone else is signed in, it waits.
use crate::{api, config};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pending {
    pub id: String,
    /// `Config::person()` when it was dictated.
    pub person: String,
    pub dictation: api::Dictation,
}

fn dir() -> PathBuf {
    config::root().join("dictations-unsent")
}

/// Where the engine writes a dictation's audio, when it goes with the text.
pub fn audio_path(id: &str) -> PathBuf {
    dir().join(format!("{id}.wav"))
}

fn text_path(id: &str) -> PathBuf {
    dir().join(format!("{id}.json"))
}

/// Ready to go: it goes on the next `send`.
pub fn keep(p: &Pending) {
    let r = std::fs::create_dir_all(dir()).map_err(anyhow::Error::from).and_then(|()| config::write_private(&text_path(&p.id), &serde_json::to_vec(p)?));
    if let Err(e) = r {
        eprintln!("dictation not kept to send: {e}");
    }
}

/// An audio file with no dictation to go with (given up on, or nothing was heard).
pub fn drop_audio(id: &str) {
    let _ = std::fs::remove_file(audio_path(id));
}

fn waiting() -> Vec<Pending> {
    let Ok(rd) = std::fs::read_dir(dir()) else { return vec![] };
    let mut all: Vec<(std::time::SystemTime, Pending)> = rd
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| {
            let at = e.metadata().and_then(|m| m.modified()).ok()?;
            Some((at, serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok()?))
        })
        .collect();
    all.sort_by_key(|(at, _)| *at);
    all.into_iter().map(|(_, p)| p).collect()
}

static SENDING: AtomicBool = AtomicBool::new(false);

/// Sends what waits, oldest first, in the background; stops at the first that doesn't get through (the server is away),
/// to try again next time. One at a time.
pub fn send() {
    if SENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async {
        let c = config::load();
        for p in waiting() {
            if c.person().as_deref() != Some(p.person.as_str()) {
                continue;
            }
            match deliver(&c, &p).await {
                Ok(()) => {
                    let _ = std::fs::remove_file(text_path(&p.id));
                    drop_audio(&p.id);
                }
                // The server understood and said no: asking again gives the same answer.
                Err(e) if e.is::<api::Refused>() => {
                    eprintln!("dictation {} refused: {e}", p.id);
                    let _ = std::fs::remove_file(text_path(&p.id));
                    drop_audio(&p.id);
                }
                Err(e) => {
                    eprintln!("dictation {} not sent yet: {e}", p.id);
                    break;
                }
            }
        }
        SENDING.store(false, Ordering::SeqCst);
    });
}

async fn deliver(c: &config::Config, p: &Pending) -> anyhow::Result<()> {
    api::put_dictation(c, &p.id, &p.dictation).await?;
    // The setting as it is now: turned off meanwhile, the audio stays home.
    let wav = audio_path(&p.id);
    if c.dictation.send_audio && wav.exists() {
        let m4a = tokio::task::spawn_blocking(move || compress(&wav)).await??;
        api::put_dictation_audio(c, &p.id, m4a).await?;
    }
    Ok(())
}

/// The WAV the engine wrote as AAC, 16 kHz at 32 kbps (~4 KB a second, an eighth of it): what a call without the voice
/// track uses, PESQ ~4.1 on speech. Here and not in the engine, so the text never waits for it.
fn compress(wav: &std::path::Path) -> anyhow::Result<Vec<u8>> {
    let m4a = wav.with_extension("m4a");
    let st = std::process::Command::new("/usr/bin/afconvert").args(["-f", "m4af", "-d", "aac", "-b", "32000"]).arg(wav).arg(&m4a).status()?;
    anyhow::ensure!(st.success(), "afconvert failed ({st})");
    let bytes = std::fs::read(&m4a)?;
    let _ = std::fs::remove_file(&m4a);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_dictation_goes_as_an_eighth_of_its_wav() {
        let dir = std::env::temp_dir().join(format!("outbox-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let wav = dir.join("d.wav");
        // Five seconds of a voice-like tone at 16 kHz, as the engine writes it.
        let spec = hound::WavSpec { channels: 1, sample_rate: 16_000, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(&wav, spec).unwrap();
        for i in 0..80_000 {
            let t = i as f32 / 16_000.0;
            w.write_sample(((t * 220.0 * std::f32::consts::TAU).sin() * (t * 3.0).sin().abs() * 12_000.0) as i16).unwrap();
        }
        w.finalize().unwrap();
        let m4a = super::compress(&wav).unwrap();
        let size = std::fs::metadata(&wav).unwrap().len() as usize;
        assert!(m4a.len() < size / 6 && &m4a[4..8] == b"ftyp", "{} of {size} bytes", m4a.len());
        assert!(!dir.join("d.m4a").exists(), "the m4a in between is removed");
        let _ = std::fs::remove_dir_all(dir);
    }
}
