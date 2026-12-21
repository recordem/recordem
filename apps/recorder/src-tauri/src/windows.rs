// The app's windows: the panel under the menu-bar icon, the cards in the corner, the pill of dictation, and the one
// real window. The first three float: no frame, on every desktop, and as tall as what is in them (`fit`).
use crate::{DEV, changed};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::utils::config::WindowEffectsConfig;
use tauri::{AppHandle, LogicalSize, Manager, Rect, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const PANEL_W: f64 = 344.0;
const CARD_W: f64 = 380.0;
const PILL: (f64, f64) = (420.0, 64.0);
const RADIUS: f64 = 16.0;

/// When the panel closed: a click on the icon while it is open closes it (it loses the focus) before the click gets
/// here, and would open it again.
static PANEL_CLOSED: Mutex<Option<Instant>> = Mutex::new(None);
/// Where the menu-bar icon is.
static ICON: Mutex<Option<Rect>> = Mutex::new(None);

/// A window with no frame. macOS draws its rounded corners and shadow from the material under the page.
fn floating<'a>(app: &'a AppHandle, label: &str, page: &str, w: f64, h: f64) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title("Recordem")
        .inner_size(w, h)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        // The first click is on the button, not only on the window: these never have the focus when it comes.
        .accept_first_mouse(true)
        .visible(false)
}

fn material() -> WindowEffectsConfig {
    WindowEffectsConfig { effects: vec![tauri::window::Effect::Popover], state: Some(tauri::window::EffectState::Active), radius: Some(RADIUS), color: None }
}

/// On screen without taking the focus from the app in front, over full-screen apps too.
fn show_quietly(w: &WebviewWindow) {
    use objc2::{msg_send, runtime::AnyObject};
    let w2 = w.clone();
    let _ = w.run_on_main_thread(move || {
        let Ok(ns) = w2.ns_window() else { return };
        const ALL_SPACES: usize = 1 << 0;
        const STATIONARY: usize = 1 << 4;
        const IGNORES_CYCLE: usize = 1 << 6;
        const OVER_FULL_SCREEN: usize = 1 << 8;
        const STATUS_LEVEL: isize = 25;
        // SAFETY: the window's own NSWindow, on the main thread.
        unsafe {
            let ns = ns.cast::<AnyObject>();
            let _: () = msg_send![ns, setCollectionBehavior: ALL_SPACES | STATIONARY | IGNORES_CYCLE | OVER_FULL_SCREEN];
            let _: () = msg_send![ns, setLevel: STATUS_LEVEL];
            let _: () = msg_send![ns, orderFrontRegardless];
        }
    });
}

/// A page says how tall it is; a card or the panel is shown once it has (no empty window first).
#[tauri::command]
pub fn fit(window: WebviewWindow, height: f64) {
    let width = match window.label() {
        "panel" => PANEL_W,
        "card" => CARD_W,
        _ => return,
    };
    let _ = window.set_size(LogicalSize::new(width, height.clamp(40.0, 900.0)));
    if window.label() == "card" && !window.is_visible().unwrap_or(true) {
        show_quietly(&window);
    }
}

// --- the panel --------------------------------------------------------------------------------------------------------

pub fn icon_is_at(rect: Rect) {
    *ICON.lock().unwrap() = Some(rect);
}

pub fn toggle_panel(app: &AppHandle) {
    if PANEL_CLOSED.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_millis(250)) {
        return;
    }
    let w = match app.get_webview_window("panel") {
        Some(w) => w,
        None => match floating(app, "panel", "panel.html", PANEL_W, 300.0).effects(material()).shadow(true).build() {
            Ok(w) => w,
            Err(e) => return eprintln!("panel: {e}"),
        },
    };
    if w.is_visible().unwrap_or(false) {
        return close_panel(app);
    }
    place_panel(app, &w);
    changed(app);
    let _ = w.show();
    let _ = w.set_focus();
}

/// Under the icon, inside the screen the icon is on.
fn place_panel(app: &AppHandle, w: &WebviewWindow) {
    let Some(rect) = *ICON.lock().unwrap() else { return };
    let (at, size) = (rect.position.to_physical::<f64>(1.0), rect.size.to_physical::<f64>(1.0));
    let screen = app.available_monitors().unwrap_or_default().into_iter().find(|m| {
        let (p, s) = (m.position(), m.size());
        at.x >= p.x as f64 && at.x < p.x as f64 + s.width as f64
    });
    let Some(m) = screen.or_else(|| app.primary_monitor().ok().flatten()) else { return };
    let k = m.scale_factor();
    let (left, right) = (m.position().x as f64, m.position().x as f64 + m.size().width as f64);
    let width = PANEL_W * k;
    let x = (at.x + size.width / 2.0 - width / 2.0).clamp(left + 8.0 * k, right - width - 8.0 * k);
    let _ = w.set_position(tauri::PhysicalPosition::new(x, at.y + size.height + 4.0 * k));
}

/// Closed by the person (Esc, the icon): the app they were in gets the keyboard back.
pub fn close_panel(app: &AppHandle) {
    hide_panel(app);
    give_back_focus(app);
}

/// To the app that had it before one of our floating windows was clicked, unless our own window is open.
fn give_back_focus(app: &AppHandle) {
    if !app.get_webview_window("main").is_some_and(|m| m.is_visible().unwrap_or(false)) {
        let _ = app.hide();
        // That took every window of the app; what floats stays.
        for label in ["card", "pill"] {
            if let Some(w) = app.get_webview_window(label).filter(|w| w.is_visible().unwrap_or(false)) {
                show_quietly(&w);
            }
        }
    }
}

/// It lost the focus: they clicked elsewhere.
pub fn hide_panel(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("panel").filter(|w| w.is_visible().unwrap_or(false)) {
        *PANEL_CLOSED.lock().unwrap() = Some(Instant::now());
        let _ = w.hide();
    }
}

// --- cards ------------------------------------------------------------------------------------------------------------

/// There is a card to show, or there isn't: the window follows (main thread).
pub fn sync_card(app: &AppHandle, want: bool) {
    match (app.get_webview_window("card"), want) {
        (None, true) => {
            // Out of screen sharing: what is recorded is nobody else's business. A dev build can be told to let itself
            // be photographed.
            let seen = DEV && std::env::var_os("RECORDEM_SEEN").is_some();
            let b = floating(app, "card", "card.html", CARD_W, 72.0).effects(material()).shadow(true).content_protected(!seen);
            // Under the menu bar, at the right edge of the screen the call is on (the main one). A dev build's card sits
            // one card lower, so with the release also running both stay readable.
            let b = match app.primary_monitor() {
                Ok(Some(m)) => {
                    let k = m.scale_factor();
                    let (size, pos) = (m.size().to_logical::<f64>(k), m.position().to_logical::<f64>(k));
                    b.position(pos.x + size.width - CARD_W - 12.0, pos.y + 34.0 + if DEV { 84.0 } else { 0.0 })
                }
                _ => b,
            };
            if let Err(e) = b.build() {
                eprintln!("card: {e}");
            }
        }
        (Some(w), false) => {
            // A click on the card took the keyboard from the call.
            let clicked = w.is_focused().unwrap_or(false);
            let _ = w.close();
            if clicked {
                give_back_focus(app);
            }
        }
        _ => {}
    }
}

// --- dictation's pill ---------------------------------------------------------------------------------------------------

/// Made ahead, hidden: it has to be there the moment the key goes down.
pub fn make_pill(app: &AppHandle) {
    if app.get_webview_window("pill").is_none() {
        match floating(app, "pill", "pill.html", PILL.0, PILL.1).shadow(false).build() {
            Ok(w) => drop(w.set_ignore_cursor_events(true)),
            Err(e) => eprintln!("pill: {e}"),
        }
    }
}

/// At the foot of the screen the pointer is on.
pub fn show_pill(app: &AppHandle) {
    let Some(w) = app.get_webview_window("pill") else { return };
    if w.is_visible().unwrap_or(false) {
        return;
    }
    let pointer = app.cursor_position().ok();
    let screen = pointer.and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten()).or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = screen {
        let k = m.scale_factor();
        let area = m.work_area();
        let x = m.position().x as f64 + (m.size().width as f64 - PILL.0 * k) / 2.0;
        let y = area.position.y as f64 + area.size.height as f64 - (PILL.1 + 14.0) * k;
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    show_quietly(&w);
}

pub fn hide_pill(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("pill") {
        let _ = w.hide();
    }
}

// --- the window ---------------------------------------------------------------------------------------------------------

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        changed(app);
    }
}
