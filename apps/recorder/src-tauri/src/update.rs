// Updates: the app asks the newest GitHub release (its latest.json, whose package is signed with the release key that
// tauri.conf.json's public key checks) at start and every few hours. A newer version is offered in
// a card at the corner of the screen (the call prompt's), and shows in the menu and the window's footer; installing it downloads it, checks the signature, puts it in place and restarts. Never while a call
// is being recorded or processed. Dev builds never update themselves.
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

/// The newer version found, if any.
static AVAILABLE: Mutex<Option<String>> = Mutex::new(None);

pub fn available() -> Option<String> {
    AVAILABLE.lock().unwrap().clone()
}

/// The version they said "later" to, and until when it isn't offered again (the menu and the footer still have it).
static LATER: Mutex<Option<(String, SystemTime)>> = Mutex::new(None);
const LATER_FOR: Duration = Duration::from_secs(24 * 3600);

/// The version to offer in the card now: none during a call, or after a "later".
pub fn offered(app: &AppHandle) -> Option<String> {
    let v = available()?;
    let later = LATER.lock().unwrap().as_ref().is_some_and(|(l, until)| *l == v && SystemTime::now() < *until);
    (!later && !crate::busy(app)).then_some(v)
}

pub fn later() {
    *LATER.lock().unwrap() = available().map(|v| (v, SystemTime::now() + LATER_FOR));
}

/// Asks once; the newer version, if there is one.
pub async fn check(app: &AppHandle) -> anyhow::Result<Option<String>> {
    let version = app.updater()?.check().await?.map(|u| u.version);
    let changed = *AVAILABLE.lock().unwrap() != version;
    *AVAILABLE.lock().unwrap() = version.clone();
    if changed {
        crate::refresh_tray(app);
    }
    Ok(version)
}

pub fn spawn(app: AppHandle) {
    if crate::DEV {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        loop {
            if let Err(e) = check(&app).await {
                eprintln!("update check: {e}");
            }
            // Every minute in between: a version found during a call is offered once the call is over and sent.
            for _ in 0..6 * 60 {
                if offered(&app).is_some() {
                    crate::show_prompt(&app);
                }
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        }
    });
}

/// Downloads the newer version, checks its signature, installs it and restarts.
pub async fn install(app: AppHandle) -> anyhow::Result<()> {
    if crate::DEV {
        anyhow::bail!("a dev build doesn't update itself");
    }
    if crate::busy(&app) {
        anyhow::bail!("finish the call first: Recordem updates once the recording is sent");
    }
    let Some(u) = app.updater()?.check().await? else {
        *AVAILABLE.lock().unwrap() = None;
        crate::refresh_tray(&app);
        anyhow::bail!("Recordem is up to date");
    };
    let package = u.download(|_, _| {}, || {}).await?;
    // A call may have started while it downloaded.
    if crate::busy(&app) {
        anyhow::bail!("a call started: Recordem updates after it");
    }
    u.install(package)?;
    app.restart();
}
