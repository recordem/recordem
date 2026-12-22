// Noticing calls: which apps take the microphone, and which call it is for (the app's window, the browser's tabs).
use crate::{Engine, STOP_GRACE_SECS, callurl};
use recordem_desktop::{Event, Window};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Apps whose mic use means "probably a call": browsers (Meet, Teams and Zoom on the web) and the native clients.
const MEETING_APPS: &[(&str, Option<&str>)] = &[
    ("us.zoom.xos", Some("zoom")),
    ("com.microsoft.teams2", Some("microsoft_teams")),
    ("com.microsoft.teams", Some("microsoft_teams")),
    ("com.cisco.webexmeetingsapp", Some("webex")),
    ("com.google.Chrome", None),
    ("com.apple.Safari", None),
    ("company.thebrowser.Browser", None),
    ("com.microsoft.edgemac", None),
    ("com.brave.Browser", None),
    ("org.mozilla.firefox", None),
];

/// Apps that took a microphone since `before`, and apps that let theirs go.
fn mic_changes(before: &[anlg_detect::InstalledApp], now: &[anlg_detect::InstalledApp]) -> (Vec<anlg_detect::InstalledApp>, Vec<anlg_detect::InstalledApp>) {
    let had = |list: &[anlg_detect::InstalledApp], a: &anlg_detect::InstalledApp| list.iter().any(|b| b.id == a.id);
    (now.iter().filter(|a| !had(before, a)).cloned().collect(), before.iter().filter(|a| !had(now, a)).cloned().collect())
}

/// Local time for a log line.
fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn meeting_app(id: &str) -> Option<Option<&'static str>> {
    MEETING_APPS.iter().find(|(a, _)| *a == id).map(|(_, kind)| *kind)
}

/// Window title and platform from the Accessibility tree (needs that permission; without it we go by time only).
fn inspect(app_id: &str) -> (Option<String>, Option<String>) {
    for i in anlg_detect::inspect_meeting_accessibility() {
        if i.app.id == app_id {
            let platform = match i.platform {
                anlg_detect::MeetingPlatform::GoogleMeet => Some("google_meet"),
                anlg_detect::MeetingPlatform::Zoom => Some("zoom"),
                anlg_detect::MeetingPlatform::MicrosoftTeams => Some("microsoft_teams"),
                anlg_detect::MeetingPlatform::Webex => Some("webex"),
                _ => None,
            };
            return (i.window_title, platform.map(String::from));
        }
    }
    (None, None)
}

impl Engine {
    pub(crate) fn windows_of(&self, app_id: &str) -> Vec<Window> {
        self.0.windows.lock().unwrap().values().filter(|w| w.app_id.as_deref() == Some(app_id)).cloned().collect()
    }

    pub(crate) fn close_window(&self, id: &str) {
        self.0.tabs.lock().unwrap().remove(id);
        if let Some(w) = self.0.windows.lock().unwrap().remove(id) {
            self.emit(Event::MeetingClosed { window: w });
        }
    }

    /// Every second, which apps hold a microphone, whichever it is. anlg_detect's Detector only looks while the *default*
    /// input runs, so a call on AirPods or a webcam that isn't the default was never seen (2026-12-21). Lives as long as
    /// the engine.
    pub(crate) fn detect(&self) {
        let e = self.clone();
        std::thread::Builder::new()
            .name("mic-watch".into())
            .spawn(move || {
                let mut before: Vec<anlg_detect::InstalledApp> = Vec::new();
                // This engine records too: it is on the list while it does, by its path (or its app's bundle id).
                let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                loop {
                    match anlg_detect::list_mic_using_apps() {
                        Ok(mut now) => {
                            now.retain(|a| a.id != me && !a.id.starts_with("dev.recordem."));
                            let (started, stopped) = mic_changes(&before, &now);
                            if !stopped.is_empty() {
                                eprintln!("{} mic: let go by {:?}", stamp(), stopped.iter().map(|a| &a.id).collect::<Vec<_>>());
                                e.on_detect(anlg_detect::DetectEvent::MicStopped(stopped));
                            }
                            if !started.is_empty() {
                                eprintln!("{} mic: taken by {:?}", stamp(), started.iter().map(|a| &a.id).collect::<Vec<_>>());
                                e.on_detect(anlg_detect::DetectEvent::MicStarted(started));
                            }
                            before = now;
                        }
                        Err(err) => eprintln!("{} mic: apps not listed: {err}", stamp()),
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            })
            .expect("mic-watch thread");
    }

    fn on_detect(&self, ev: anlg_detect::DetectEvent) {
        match ev {
            anlg_detect::DetectEvent::MicStarted(apps) => {
                for a in apps {
                    // The call app picked the mic up again: don't stop. Unless what it picked it up for is another call.
                    let back = self.0.rec.lock().unwrap().as_mut().filter(|r| r.window.app_id.as_ref() == Some(&a.id) && !r.stop.is_cancelled()).and_then(|r| r.stop_timer.take().map(|t| (t, r.window.clone())));
                    if let Some((timer, window)) = back {
                        timer.cancel();
                        let (e, app) = (self.clone(), a.clone());
                        self.0.rt.spawn_blocking(move || e.another_call(app, window));
                        continue;
                    }
                    let Some(kind) = meeting_app(&a.id) else { continue };
                    if !self.windows_of(&a.id).is_empty() {
                        continue;
                    }
                    let w = self.new_window(Window { app_id: Some(a.id.clone()), app_name: Some(a.name.clone()), platform: kind.map(String::from), ..Default::default() });
                    let e = self.clone();
                    self.0.rt.spawn_blocking(move || {
                        let mut w = w;
                        let (title, platform) = inspect(&a.id);
                        w.title = title;
                        w.platform = w.platform.or(platform);
                        // In a browser, the meeting tab has the call's whole link (and sometimes its name). The window
                        // may say only the call code while the tab says its name ("Meet - NEAL Standup"): the one with
                        // a name wins.
                        if kind.is_none() {
                            let tabs = callurl::all(&a.id);
                            e.0.tabs.lock().unwrap().insert(w.id.clone(), tabs.iter().map(|(u, _)| callurl::key(u)).collect());
                            if let Some((url, tab)) = tabs.into_iter().next() {
                                w.platform = w.platform.or_else(|| callurl::platform(&a.id, &url).filter(|p| !p.is_empty()));
                                if w.title.as_deref().and_then(recordem_desktop::meeting_title).is_none() && !tab.is_empty() {
                                    w.title = Some(tab);
                                }
                                w.url = Some(url);
                            }
                        }
                        e.detected(w);
                    });
                }
            }
            anlg_detect::DetectEvent::MicStopped(apps) => {
                for w in apps.iter().flat_map(|a| self.windows_of(&a.id)) {
                    let mut rec = self.0.rec.lock().unwrap();
                    match rec.as_mut() {
                        Some(r) if r.window.id == w.id => {
                            let timer = CancellationToken::new();
                            r.stop_timer = Some(timer.clone());
                            let (stop, e, id) = (r.stop.clone(), self.clone(), w.id.clone());
                            self.0.rt.spawn(async move {
                                tokio::select! {
                                    _ = timer.cancelled() => {}
                                    _ = tokio::time::sleep(Duration::from_secs(STOP_GRACE_SECS)) => {
                                        stop.cancel();
                                        e.close_window(&id);
                                    }
                                }
                            });
                        }
                        _ => {
                            drop(rec);
                            self.close_window(&w.id);
                        }
                    }
                }
            }
        }
    }

    /// A call to tell the host about, once it is known which.
    pub(crate) fn detected(&self, w: Window) {
        // Gone while it was looked at: nothing to say.
        let mut windows = self.0.windows.lock().unwrap();
        let Some(slot) = windows.get_mut(&w.id) else { return };
        *slot = w.clone();
        drop(windows);
        // The recorded call's app let go of the mic and a call started in another one: that is the next call, not a
        // reconnection, so the recording ends now instead of going on over it.
        let over = self.0.rec.lock().unwrap().as_ref().filter(|r| w.platform.is_some() && r.stop_timer.is_some() && r.window.id != w.id).map(|r| r.window.id.clone());
        if let Some(over) = over {
            let _ = self.stop_recording(&over);
        }
        self.emit(Event::MeetingDetected { window: w });
    }

    /// The recorded call's browser took the mic again, seconds after letting go: the same call (a reconnection, another
    /// headset), or the next one, when a tab has a call that wasn't there before. With the recorded call's own tab gone
    /// its recording ends; with it still open nobody can tell for sure, so the recording goes on and the host asks.
    fn another_call(&self, app: anlg_detect::InstalledApp, old: Window) {
        let known = self.0.tabs.lock().unwrap().get(&old.id).cloned().unwrap_or_default();
        let Some(was) = old.url.as_deref().map(callurl::key) else { return };
        let tabs = callurl::all(&app.id);
        let Some((url, tab)) = tabs.iter().find(|(u, _)| { let k = callurl::key(u); k != was && !known.contains(&k) }).cloned() else { return };
        if !tabs.iter().any(|(u, _)| callurl::key(u) == was) {
            let _ = self.stop_recording(&old.id);
            self.close_window(&old.id);
        }
        let platform = callurl::platform(&app.id, &url).filter(|p| !p.is_empty());
        let w = self.new_window(Window { app_id: Some(app.id), app_name: Some(app.name), title: Some(tab).filter(|t| !t.is_empty()), platform, url: Some(url), ..Default::default() });
        self.0.tabs.lock().unwrap().insert(w.id.clone(), tabs.iter().map(|(u, _)| callurl::key(u)).collect());
        self.detected(w);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mic_changes_are_by_app() {
        let app = |id: &str| anlg_detect::InstalledApp { id: id.into(), name: id.into() };
        let ids = |l: Vec<anlg_detect::InstalledApp>| l.into_iter().map(|a| a.id).collect::<Vec<_>>();
        let (started, stopped) = mic_changes(&[app("com.apple.Music"), app("com.google.Chrome")], &[app("com.google.Chrome"), app("us.zoom.xos")]);
        assert_eq!((ids(started), ids(stopped)), (vec!["us.zoom.xos".to_string()], vec!["com.apple.Music".to_string()]));
    }
}
