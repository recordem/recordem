// The last dictations, in case one is needed again. Only in this file, on this Mac, readable by this user.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const KEEP: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Said {
    pub at: String,
    pub text: String,
}

fn path() -> PathBuf {
    crate::config::root().join("dictations.json")
}

/// Newest first.
pub fn all() -> Vec<Said> {
    std::fs::read(path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn add(text: &str) {
    let mut list = all();
    list.insert(0, Said { at: chrono::Utc::now().to_rfc3339(), text: text.into() });
    list.truncate(KEEP);
    if let Err(e) = crate::config::write_private(&path(), &serde_json::to_vec(&list).unwrap_or_default()) {
        eprintln!("dictation history: {e}");
    }
}

pub fn clear() -> std::io::Result<()> {
    match std::fs::remove_file(path()) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
