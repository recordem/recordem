// The menu-bar icon: a click opens the panel, a right click the menu (what the panel has, and updating and quitting).
// While recording it is a red dot with the time beside it.
use crate::i18n::{t, tf};
use crate::{DEV, Shared, config, update, windows};
use std::sync::Mutex;
use std::sync::atomic::Ordering;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

/// A template (macOS tints it for light and dark bars), and the red dot while recording.
const IDLE: &[u8] = include_bytes!("../icons/tray.png");
// A dev build records in violet (icons/dev, scripts/icons.py), and says "DEV" next to its icon.
const REC: &[u8] = if DEV { include_bytes!("../icons/dev/tray-rec.png") } else { include_bytes!("../icons/tray-rec.png") };

/// What the icon and its menu show now, to change them only when they would show something else: replacing the menu
/// closes it if it's open.
static SHOWN: Mutex<String> = Mutex::new(String::new());
static TITLE: Mutex<String> = Mutex::new(String::new());

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(IDLE)?)
        .icon_as_template(true)
        .tooltip(config::APP)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, ev| match ev {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } => {
                let app = tray.app_handle();
                windows::icon_is_at(rect);
                // Before the setup is done the panel would have nothing to say.
                if crate::ready(app) || app.state::<Shared>().recording() { windows::toggle_panel(app) } else { windows::show_main(app) }
            }
            TrayIconEvent::Enter { rect, .. } => windows::icon_is_at(rect),
            _ => {}
        })
        .on_menu_event(|app, ev| crate::on_menu(app, ev.id.as_ref()))
        .build(app)?;
    Ok(())
}

fn menu(app: &AppHandle, recording: bool, paused: bool, muted: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: String| MenuItem::with_id(app, id, text, true, None::<&str>);
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::new(app)?;
    if recording {
        menu.append_items(&[&item("mute", t(if muted { "m_unmute" } else { "m_mute" }))?, &item("pause", t(if paused { "m_resume" } else { "m_pause" }))?, &item("stop", t("m_stop"))?, &line()?])?;
        if crate::can_follow(app) {
            menu.append(&item("live", t("m_live"))?)?;
        }
    } else if crate::ready(app) {
        menu.append_items(&[&item("record", t("m_record_now"))?, &line()?])?;
    }
    menu.append_items(&[&item("portal", t("m_in_browser"))?, &item("open", t("m_open"))?, &item("settings", t("nav_settings"))?, &line()?])?;
    if !DEV && !recording {
        menu.append(&item("update", update::available().map_or_else(|| t("w_check"), |v| tf("w_update_to", &[("v", &v)])))?)?;
    }
    menu.append(&item("quit", t("m_quit"))?)?;
    Ok(menu)
}

/// The icon as things are now: its colour, its menu, the time beside it (main thread).
pub fn refresh(app: &AppHandle) {
    let s = app.state::<Shared>();
    let Some(tray) = app.tray_by_id("main") else { return };
    let (recording, muted, paused) = (s.recording(), s.muted.load(Ordering::Relaxed), s.paused.load(Ordering::Relaxed));
    let shown = format!("{recording} {paused} {muted} {} {} {} {:?}", crate::can_follow(app), crate::ready(app), crate::i18n::locale(), update::available());
    if std::mem::replace(&mut *SHOWN.lock().unwrap(), shown.clone()) != shown {
        let dot = recording && !paused;
        let _ = tray.set_icon(Image::from_bytes(if dot { REC } else { IDLE }).ok());
        let _ = tray.set_icon_as_template(!dot);
        if let Ok(m) = menu(app, recording, paused, muted) {
            let _ = tray.set_menu(Some(m));
            let _ = tray.set_show_menu_on_left_click(false);
        }
        let what = match (recording, paused) {
            (false, _) => config::APP.to_string(),
            (true, true) => format!("{}: {}", config::APP, t("m_paused")),
            (true, false) => format!("{}: {}", config::APP, t("recording")),
        };
        let _ = tray.set_tooltip(Some(what));
    }
    clock(app);
}

/// Beside the icon: how long the call has been recorded, or that it's paused; nothing when there is no recording.
pub fn clock(app: &AppHandle) {
    let s = app.state::<Shared>();
    let text = s.recording_since().map(|since| {
        let secs = (chrono::Utc::now() - since).num_seconds().max(0);
        match (s.paused.load(Ordering::Relaxed), secs / 3600) {
            (true, _) => t("m_paused"),
            (_, 0) => format!("{}:{:02}", secs / 60, secs % 60),
            (_, h) => format!("{h}:{:02}:{:02}", secs / 60 % 60, secs % 60),
        }
    });
    let title = [DEV.then(|| "DEV".to_string()), text].into_iter().flatten().collect::<Vec<_>>().join(" ");
    if std::mem::replace(&mut *TITLE.lock().unwrap(), title.clone()) != title
        && let Some(tray) = app.tray_by_id("main")
    {
        let _ = tray.set_title(Some(&title));
        even_digits(&tray, &title);
    }
}

/// The time beside the icon in digits of one width, as the system's clock: the icons next to it would move every second.
fn even_digits(t: &tauri::tray::TrayIcon, title: &str) {
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    let title = std::ffi::CString::new(title).unwrap_or_default();
    let _ = t.with_inner_tray_icon(move |t| {
        let Some(item) = t.ns_status_item() else { return };
        // SAFETY: on the main thread (with_inner_tray_icon); every object is checked or returned non-null by its class.
        unsafe {
            let button: Option<Retained<AnyObject>> = msg_send![&*item, button];
            let font: Option<Retained<AnyObject>> = msg_send![class!(NSFont), menuBarFontOfSize: 0.0f64];
            let (Some(button), Some(font)) = (button, font) else { return };
            let size: f64 = msg_send![&*font, pointSize];
            let font: Retained<AnyObject> = msg_send![class!(NSFont), monospacedDigitSystemFontOfSize: size, weight: 0.0f64];
            let key: Retained<AnyObject> = msg_send![class!(NSString), stringWithUTF8String: c"NSFont".as_ptr()];
            let text: Retained<AnyObject> = msg_send![class!(NSString), stringWithUTF8String: title.as_ptr()];
            let attributes: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionaryWithObject: &*font, forKey: &*key];
            let blank: objc2::rc::Allocated<AnyObject> = msg_send![class!(NSAttributedString), alloc];
            let styled: Retained<AnyObject> = msg_send![blank, initWithString: &*text, attributes: &*attributes];
            let _: () = msg_send![&*button, setAttributedTitle: &*styled];
        }
    });
}
