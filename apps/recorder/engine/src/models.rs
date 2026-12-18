// The speech models a person can pick (Settings → Model), downloaded into models/ when they ask, and the Silero VAD
// (885 KB) every Whisper model needs. The VAD runs inside whisper.cpp: silence is cut before decoding, which keeps
// Whisper from inventing text there. Whisper models are single ggml files fetched here; Parakeet models are CoreML
// bundles the recordem-parakeet helper fetches (FluidAudio), so it is also the one that says whether one is there.
use futures_util::StreamExt;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tokio_util::sync::CancellationToken;

pub struct File {
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
}

pub enum Kind {
    Whisper(File),
    /// The helper's --model name, and the folder FluidAudio keeps it in (next to models/parakeet).
    Parakeet { model: &'static str, dir: &'static str },
}

/// A model in the list. `id` is the setting (`asr_live`, `asr_final`) that picks it.
pub struct Asr {
    pub id: &'static str,
    pub name: &'static str,
    /// The languages first, then what it is good for: the list shows it as is.
    pub about: &'static str,
    /// On disk, about.
    pub size: u64,
    /// 1 (slowest) to 5 (fastest), from the time a call takes on an Apple Silicon Mac: measured for Whisper Large v3
    /// Turbo (4.5 min an hour) and Parakeet v3 (20 s), the others estimated by their size. Only a bar: the real time
    /// depends on the Mac.
    pub speed: u8,
    pub kind: Kind,
}

pub const CATALOG: &[Asr] = &[
    Asr {
        id: "parakeet",
        name: "Parakeet v3",
        about: "25 European languages. Fast, a good pick overall",
        size: 481_000_000,
        speed: 5,
        kind: Kind::Parakeet { model: "v3", dir: "parakeet-tdt-0.6b-v3" },
    },
    Asr {
        id: "parakeet:ultra",
        name: "Parakeet Ultra",
        about: "25 European languages. The most accurate Parakeet",
        size: 630_000_000,
        speed: 5,
        kind: Kind::Parakeet { model: "ultra", dir: "parakeet-ultra" },
    },
    Asr {
        id: "parakeet:v2",
        name: "Parakeet v2",
        about: "English only. Fast and accurate in English",
        size: 463_000_000,
        speed: 5,
        kind: Kind::Parakeet { model: "v2", dir: "parakeet-tdt-0.6b-v2" },
    },
    Asr {
        id: "whisper:small",
        name: "Whisper Small",
        about: "99 languages. Small and quick, less accurate",
        size: 190_085_487,
        speed: 4,
        kind: Kind::Whisper(File { file: "ggml-small-q5_1.bin", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin", size: 190_085_487 }),
    },
    Asr {
        id: "whisper:medium",
        name: "Whisper Medium",
        about: "99 languages. Good accuracy, a bit slow",
        size: 539_212_467,
        speed: 3,
        kind: Kind::Whisper(File { file: "ggml-medium-q5_0.bin", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium-q5_0.bin", size: 539_212_467 }),
    },
    Asr {
        id: "whisper",
        name: "Whisper Large v3 Turbo",
        about: "99 languages. Accurate, the default",
        size: WHISPER.size,
        speed: 2,
        kind: Kind::Whisper(WHISPER),
    },
    Asr {
        id: "whisper:large-v3",
        name: "Whisper Large v3",
        about: "99 languages. The most accurate Whisper, the slowest",
        size: 1_081_140_203,
        speed: 1,
        kind: Kind::Whisper(File { file: "ggml-large-v3-q5_0.bin", url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-q5_0.bin", size: 1_081_140_203 }),
    },
];

/// The default model, the one the first setup downloads.
pub const WHISPER: File = File {
    file: "ggml-large-v3-turbo-q5_0.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
    size: 574_041_195,
};
pub const VAD: File = File {
    file: "ggml-silero-v5.1.2.bin",
    url: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin",
    size: 885_098,
};

/// The model a setting picks: "whisper" and "parakeet" are the defaults of each, "parakeet:v3" is "parakeet".
pub fn find(setting: &str) -> Option<&'static Asr> {
    let id = if setting == "parakeet:v3" { "parakeet" } else if setting.is_empty() { "whisper" } else { setting };
    CATALOG.iter().find(|m| m.id == id)
}

pub fn path(m: &File) -> PathBuf {
    crate::config::models_dir().join(m.file)
}

fn on_disk(f: &File) -> bool {
    std::fs::metadata(path(f)).map(|x| x.len() == f.size).unwrap_or(false)
}

/// Parakeet models found by the helper, until one is downloaded or deleted.
static PARAKEET: OnceLock<Mutex<HashMap<&'static str, bool>>> = OnceLock::new();

pub fn installed(m: &Asr) -> bool {
    match &m.kind {
        Kind::Whisper(f) => on_disk(f),
        Kind::Parakeet { model, .. } => {
            let cache = PARAKEET.get_or_init(Default::default);
            if let Some(&known) = cache.lock().unwrap().get(model) {
                return known;
            }
            let found = crate::asr::parakeet_installed(model);
            cache.lock().unwrap().insert(model, found);
            found
        }
    }
}

fn forget(m: &Asr) {
    if let Kind::Parakeet { model, .. } = &m.kind {
        PARAKEET.get_or_init(Default::default).lock().unwrap().remove(model);
    }
}

/// The settings' models, unknown ones as the default.
fn chosen() -> Vec<&'static Asr> {
    let c = crate::config::load();
    let mut out: Vec<&'static Asr> = vec![];
    for s in [&c.asr_final, &c.asr_live] {
        let m = find(s).or_else(|| find("whisper")).unwrap();
        if !out.iter().any(|o| o.id == m.id) {
            out.push(m);
        }
    }
    out
}

/// What recording needs is here: the VAD and the models the settings pick.
pub fn ready() -> bool {
    on_disk(&VAD) && chosen().into_iter().all(installed)
}

/// Bytes the first setup downloads: what `ready` misses.
pub fn total() -> u64 {
    (!on_disk(&VAD)).then_some(VAD.size).unwrap_or(0) + chosen().into_iter().filter(|m| !installed(m)).map(|m| m.size).sum::<u64>()
}

/// Downloads what `ready` misses; `done` counts bytes across all of it.
pub async fn download(done: Arc<AtomicU64>) -> anyhow::Result<()> {
    fetch(&VAD, &done, &CancellationToken::new()).await?;
    for m in chosen() {
        if !installed(m) {
            download_one(m, done.clone(), CancellationToken::new()).await?;
        }
    }
    Ok(())
}

/// One model of the list; `done` counts its bytes. Stops, leaving nothing behind, when `cancel` fires.
pub async fn download_one(m: &'static Asr, done: Arc<AtomicU64>, cancel: CancellationToken) -> anyhow::Result<()> {
    std::fs::create_dir_all(crate::config::models_dir())?;
    let r = match &m.kind {
        Kind::Whisper(f) => {
            fetch(&VAD, &Arc::new(AtomicU64::new(0)), &cancel).await?;
            fetch(f, &done, &cancel).await
        }
        Kind::Parakeet { model, dir } => {
            let size = m.size;
            let progress = move |fraction: f64| done.store((fraction * size as f64) as u64, Ordering::Relaxed);
            let r = crate::asr::parakeet_download(model, progress, cancel).await;
            // Half a CoreML bundle would pass for a whole one.
            if r.is_err() {
                let _ = std::fs::remove_dir_all(crate::config::models_dir().join(dir));
            }
            r
        }
    };
    forget(m);
    r
}

/// Deletes a model's files. The ones the settings pick stay: recording would need them.
pub fn delete(m: &'static Asr) -> anyhow::Result<()> {
    anyhow::ensure!(!chosen().iter().any(|c| c.id == m.id), "{} is in use: pick another model first", m.name);
    match &m.kind {
        Kind::Whisper(f) => {
            let _ = std::fs::remove_file(path(f).with_extension("part"));
            match std::fs::remove_file(path(f)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
        }
        Kind::Parakeet { dir, .. } => {
            let at = crate::config::models_dir().join(dir);
            if at.exists() {
                std::fs::remove_dir_all(at)?;
            }
        }
    }
    forget(m);
    Ok(())
}

/// One file, to *.part and renamed once whole. A file already whole counts as done.
async fn fetch(f: &File, done: &AtomicU64, cancel: &CancellationToken) -> anyhow::Result<()> {
    let dest = path(f);
    if on_disk(f) {
        done.fetch_add(f.size, Ordering::Relaxed);
        return Ok(());
    }
    std::fs::create_dir_all(crate::config::models_dir())?;
    let part = dest.with_extension("part");
    let r = async {
        let res = reqwest::get(f.url).await?.error_for_status()?;
        let mut file = tokio::fs::File::create(&part).await?;
        let mut stream = res.bytes_stream();
        loop {
            let chunk = tokio::select! {
                _ = cancel.cancelled() => anyhow::bail!("cancelled"),
                c = stream.next() => match c { Some(c) => c?, None => break },
            };
            tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await?;
            done.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        }
        tokio::io::AsyncWriteExt::flush(&mut file).await?;
        let got = tokio::fs::metadata(&part).await?.len();
        anyhow::ensure!(got == f.size, "{}: downloaded {got} of {} bytes", f.file, f.size);
        tokio::fs::rename(&part, &dest).await?;
        Ok(())
    }
    .await;
    if r.is_err() {
        let _ = tokio::fs::remove_file(&part).await;
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_find_their_model() {
        assert_eq!(find("whisper").unwrap().name, "Whisper Large v3 Turbo");
        assert_eq!(find("").unwrap().id, "whisper");
        assert_eq!(find("parakeet:v3").unwrap().id, "parakeet");
        assert_eq!(find("parakeet:ultra").unwrap().name, "Parakeet Ultra");
        assert!(find("parakeet:redux").is_none());
        let ids: Vec<_> = CATALOG.iter().map(|m| m.id).collect();
        assert_eq!(ids.len(), 7);
        assert!(ids.iter().enumerate().all(|(i, id)| !ids[..i].contains(id)));
    }
}
