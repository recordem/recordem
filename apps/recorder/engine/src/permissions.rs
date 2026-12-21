// What macOS must allow before the engine can do its job, checked and asked for in one place (for the app hosting it:
// macOS asks in the name of the app the engine ships in). The host's onboarding asks for the required ones:
//   microphone      your voice                                   required
//   system_audio    the call's audio (Core Audio tap)            required
//   accessibility   who is in the call, who speaks, its title      recommended: names on the voices
//   automation      the call's URL from the browser tab          recommended: the full link, not just the code
// (Notifications aren't listed: on macOS the notification plugin can't tell whether they're allowed.)
use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Granted,
    Denied,
    /// Never asked yet: asking shows the system prompt.
    NotAsked,
    /// Can't tell now (automation: the browser isn't running).
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    pub id: &'static str,
    pub status: Status,
    pub required: bool,
}

impl Item {
    /// As the protocol says it.
    pub fn public(self) -> recordem_desktop::PermissionItem {
        use recordem_desktop::{Permission as P, PermissionStatus as S};
        let permission = match self.id {
            "microphone" => P::Microphone,
            "system_audio" => P::SystemAudio,
            "accessibility" => P::Accessibility,
            _ => P::Automation,
        };
        let status = match self.status {
            Status::Granted => S::Granted,
            Status::Denied => S::Denied,
            Status::NotAsked => S::NotRequested,
            Status::Unknown => S::Unknown,
        };
        recordem_desktop::PermissionItem { permission, status, required: self.required }
    }
}

/// A protocol permission's id here.
pub fn id(p: recordem_desktop::Permission) -> &'static str {
    use recordem_desktop::Permission as P;
    match p {
        P::Microphone => "microphone",
        P::SystemAudio => "system_audio",
        P::Accessibility => "accessibility",
        P::Automation => "automation",
    }
}

pub fn microphone() -> Status {
    use objc2_av_foundation::{AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio};
    let s = unsafe { AVCaptureDevice::authorizationStatusForMediaType(AVMediaTypeAudio.expect("AVMediaTypeAudio")) };
    match s {
        AVAuthorizationStatus::Authorized => Status::Granted,
        AVAuthorizationStatus::NotDetermined => Status::NotAsked,
        _ => Status::Denied,
    }
}

fn request_microphone() {
    use objc2_av_foundation::{AVCaptureDevice, AVMediaTypeAudio};
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let done = block2::RcBlock::new(move |granted: objc2::runtime::Bool| {
        let _ = tx.send(granted.as_bool());
    });
    unsafe { AVCaptureDevice::requestAccessForMediaType_completionHandler(AVMediaTypeAudio.expect("AVMediaTypeAudio"), &done) };
    let _ = rx.recv_timeout(std::time::Duration::from_secs(120));
}

pub fn system_audio() -> Status {
    match anlg_tcc::audio_capture_permission_status() {
        anlg_tcc::GRANTED => Status::Granted,
        anlg_tcc::NEVER_ASKED => Status::NotAsked,
        anlg_tcc::DENIED => Status::Denied,
        _ => Status::Unknown,
    }
}

/// There is no prompt API for the audio tap: opening one is what makes macOS ask.
fn request_system_audio() {
    use futures_util::StreamExt;
    if let Ok(mut s) = anlg_audio_actual::AudioInput::from_speaker_capture(16_000, 1600) {
        if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
            let _ = rt.block_on(async { tokio::time::timeout(std::time::Duration::from_secs(2), s.next()).await });
        }
    }
}

/// Accessibility has no "denied": not trusted is all macOS says. Once its prompt was shown (this run), the next step is
/// System Settings — also when the switch there is already on for an older build of the app, which no longer counts.
pub fn accessibility() -> Status {
    if macos_accessibility_client::accessibility::application_is_trusted() {
        Status::Granted
    } else if ASKED_AX.load(std::sync::atomic::Ordering::Relaxed) {
        Status::Denied
    } else {
        Status::NotAsked
    }
}

static ASKED_AX: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The browsers whose tabs the recorder reads for the call's link (AppleScript): those running now.
pub const BROWSERS: &[(&str, &str)] = &[
    ("com.google.Chrome", "Google Chrome"),
    ("company.thebrowser.Browser", "Arc"),
    ("com.microsoft.edgemac", "Microsoft Edge"),
    ("com.brave.Browser", "Brave Browser"),
    ("com.apple.Safari", "Safari"),
];

#[repr(C)]
struct AEDesc {
    descriptor_type: u32,
    data_handle: *mut std::ffi::c_void,
}

#[link(name = "CoreServices", kind = "framework")]
unsafe extern "C" {
    fn AECreateDesc(type_code: u32, data: *const std::ffi::c_void, size: isize, result: *mut AEDesc) -> i16;
    fn AEDisposeDesc(desc: *mut AEDesc) -> i16;
    fn AEDeterminePermissionToAutomateTarget(target: *const AEDesc, event_class: u32, event_id: u32, ask: u8) -> i32;
}

const TYPE_BUNDLE_ID: u32 = u32::from_be_bytes(*b"bund");
const WILDCARD: u32 = u32::from_be_bytes(*b"****");

/// May this app send Apple Events to `bundle_id`? With `ask`, macOS shows its prompt when it never asked before
/// (blocks until answered). Not running → Unknown: macOS can only tell for a running app.
fn automate(bundle_id: &str, ask: bool) -> Status {
    let mut desc = AEDesc { descriptor_type: 0, data_handle: std::ptr::null_mut() };
    let err = unsafe { AECreateDesc(TYPE_BUNDLE_ID, bundle_id.as_ptr().cast(), bundle_id.len() as isize, &mut desc) };
    if err != 0 {
        return Status::Unknown;
    }
    let r = unsafe { AEDeterminePermissionToAutomateTarget(&desc, WILDCARD, WILDCARD, ask as u8) };
    unsafe { AEDisposeDesc(&mut desc) };
    match r {
        0 => Status::Granted,
        -1743 => Status::Denied,  // errAEEventNotPermitted
        -1744 => Status::NotAsked, // errAEEventWouldRequireUserConsent
        _ => Status::Unknown,      // procNotFound (-600): not running
    }
}

/// macOS's answer, if it comes within `limit`. While its prompt about another app wanting the same browser is open, even a
/// question that shows nothing waits for the person: a call went unnoticed for 2 min 36 s behind one (2026-12-21).
fn soon(limit: std::time::Duration, check: impl FnOnce() -> Status + Send + 'static) -> Option<Status> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(check());
    });
    rx.recv_timeout(limit).ok()
}

/// Whether the browser can't be read now because of a prompt: macOS has yet to ask about it (it does so now, on its own
/// time: the prompt waits for the person), or another prompt is open and it won't say.
pub fn asks_first(bundle_id: &str) -> bool {
    static ASKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering::Relaxed;
    let id = bundle_id.to_string();
    let Some(status) = soon(std::time::Duration::from_secs(1), move || automate(&id, false)) else {
        eprintln!("call url: a permission prompt is open, {bundle_id} not read");
        return true;
    };
    let first = status == Status::NotAsked;
    if first && !ASKING.swap(true, Relaxed) {
        let id = bundle_id.to_string();
        std::thread::spawn(move || {
            automate(&id, true);
            ASKING.store(false, Relaxed);
        });
    }
    first
}

/// Automation, for the browsers that are running: granted if any of them allows it (the one with the call is what
/// matters, and people use one), else the first one's answer.
pub fn automation() -> Status {
    let all: Vec<Status> = BROWSERS.iter().map(|(id, _)| automate(id, false)).filter(|s| *s != Status::Unknown).collect();
    if all.contains(&Status::Granted) { Status::Granted } else { all.first().copied().unwrap_or(Status::Unknown) }
}

/// The required ones: without them a recording is silence.
pub fn ready() -> bool {
    microphone() == Status::Granted && system_audio() == Status::Granted
}

/// All of them, required first.
pub fn all() -> Vec<Item> {
    vec![
        Item { id: "microphone", status: microphone(), required: true },
        Item { id: "system_audio", status: system_audio(), required: true },
        Item { id: "accessibility", status: accessibility(), required: false },
        Item { id: "automation", status: automation(), required: false },
    ]
}

/// Shows the system prompt; when macOS won't ask again (refused before), opens the right pane of System Settings.
pub fn request(id: &str) {
    let before = all().into_iter().find(|i| i.id == id).map(|i| i.status);
    if before == Some(Status::Denied) {
        open_settings(id);
        return;
    }
    match id {
        "microphone" => request_microphone(),
        // The tap shows macOS's prompt only when it was never decided; otherwise nothing happens, so the pane opens.
        "system_audio" => {
            request_system_audio();
            // Just refused: the host says what to do about it, before System Settings covers it.
            if !matches!(system_audio(), Status::Granted | Status::Denied) {
                open_settings(id);
            }
        }
        "accessibility" => {
            ASKED_AX.store(true, std::sync::atomic::Ordering::Relaxed);
            macos_accessibility_client::accessibility::application_is_trusted_with_prompt();
        }
        "automation" => {
            // The prompt for the first running browser that hasn't been answered yet.
            for (b, _) in BROWSERS {
                if automate(b, false) == Status::NotAsked {
                    automate(b, true);
                    break;
                }
            }
        }
        _ => {}
    }
}

/// The pane of System Settings for one permission. "Screen & System Audio Recording" is one pane, under the screen
/// capture anchor. Newer and older Settings URLs are tried in turn; `open` fails on one it can't resolve.
pub fn open_settings(id: &str) {
    let anchor = match id {
        "microphone" => "Privacy_Microphone",
        "system_audio" => "Privacy_ScreenCapture",
        "accessibility" => "Privacy_Accessibility",
        "automation" => "Privacy_Automation",
        _ => "",
    };
    let urls = [
        format!("x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?{anchor}"),
        format!("x-apple.systempreferences:com.apple.preference.security?{anchor}"),
        "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension".to_string(),
    ];
    for url in urls {
        match std::process::Command::new("/usr/bin/open").arg(&url).status() {
            Ok(st) if st.success() => return,
            r => eprintln!("open {url}: {r:?}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn an_answer_that_waits_for_a_person_is_not_waited_for() {
        let (_open, prompt) = std::sync::mpsc::channel::<()>();
        let waits = move || {
            let _ = prompt.recv();
            Status::Granted
        };
        assert_eq!(soon(Duration::from_millis(50), waits), None);
        assert_eq!(soon(Duration::from_secs(5), || Status::NotAsked), Some(Status::NotAsked));
    }
}
