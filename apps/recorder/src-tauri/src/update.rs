// Updates: the app asks the newest GitHub release (its latest.json, whose package is signed with the release key that
// tauri.conf.json's public key checks) at start and every few hours. A newer version shows in the menu and in the
// window's footer; installing it downloads it, checks the signature, puts it in place and restarts. Never while a call
// is being recorded or processed. Dev builds never update themselves.
use std::sync::Mutex;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

/// The newer version found, if any.
static AVAILABLE: Mutex<Option<String>> = Mutex::new(None);

pub fn available() -> Option<String> {
    AVAILABLE.lock().unwrap().clone()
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
            tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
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
    u.download_and_install(|_, _| {}, || {}).await?;
    app.restart();
}
