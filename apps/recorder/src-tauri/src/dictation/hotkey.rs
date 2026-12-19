// Global shortcuts, through Carbon's hot keys: they need no permission, work in every app, also while a password field
// has the keyboard, and the app never sees any other key (an event tap would see them all).
//
// Two apps can ask for the same shortcut. macOS says so only when the other one asked for it alone, as this does; then
// `register` answers `Taken`. An app that takes keys with an event tap gets it first and nobody is told: `unheard` finds
// that out, from the key being down on the keyboard and not in the session.
use std::ffi::c_void;
use std::sync::OnceLock;
use std::sync::mpsc::Sender;
use std::time::Instant;

type Ref = *mut c_void;

#[repr(C)]
struct EventType {
    class: u32,
    kind: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct HotKeyId {
    signature: u32,
    id: u32,
}

#[repr(C)]
struct TapInfo {
    id: u32,
    point: u32,
    options: u32,
    events: u64,
    tapping: i32,
    tapped: i32,
    enabled: bool,
    min_us: f32,
    avg_us: f32,
    max_us: f32,
}

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn GetApplicationEventTarget() -> Ref;
    fn InstallEventHandler(target: Ref, handler: extern "C" fn(Ref, Ref, Ref) -> i32, n: usize, types: *const EventType, data: Ref, out: *mut Ref) -> i32;
    fn RegisterEventHotKey(code: u32, modifiers: u32, id: HotKeyId, target: Ref, options: u32, out: *mut Ref) -> i32;
    fn UnregisterEventHotKey(hotkey: Ref) -> i32;
    fn GetEventKind(event: Ref) -> u32;
    fn GetEventParameter(event: Ref, name: u32, kind: u32, actual: *mut u32, size: usize, actual_size: *mut usize, out: *mut c_void) -> i32;
    fn CopySymbolicHotKeys(out: *mut Ref) -> i32;
    fn IsSecureEventInputEnabled() -> u8;
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    fn CGEventSourceFlagsState(state: i32) -> u64;
    fn CGGetEventTapList(max: u32, list: *mut TapInfo, count: *mut u32) -> i32;
}

/// Where the cursor is, what is typed is hidden (a password): macOS lets no other app read the keys.
pub fn secure_input() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Key {
    Press(Instant),
    Release(Instant),
    Esc,
}

static HEARD: OnceLock<Sender<Key>> = OnceLock::new();
const DICTATE: u32 = 1;
const ESC: u32 = 2;

extern "C" fn on_key(_: Ref, event: Ref, _: Ref) -> i32 {
    const PARAM_DIRECT_OBJECT: u32 = u32::from_be_bytes(*b"----");
    const TYPE_HOT_KEY_ID: u32 = u32::from_be_bytes(*b"hkid");
    let mut id = HotKeyId { signature: 0, id: 0 };
    // SAFETY: the event is Carbon's, and what is asked for is what `id` is.
    let (kind, r) = unsafe {
        let r = GetEventParameter(event, PARAM_DIRECT_OBJECT, TYPE_HOT_KEY_ID, std::ptr::null_mut(), size_of::<HotKeyId>(), std::ptr::null_mut(), (&raw mut id).cast());
        (GetEventKind(event), r)
    };
    let key = match (r, id.id, kind) {
        (0, DICTATE, 5) => Key::Press(Instant::now()),
        (0, DICTATE, 6) => Key::Release(Instant::now()),
        (0, ESC, 5) => Key::Esc,
        _ => return 0,
    };
    if let Some(tx) = HEARD.get() {
        let _ = tx.send(key);
    }
    0
}

/// Where the keys go. Once, on the main thread.
pub fn listen(tx: Sender<Key>) {
    if HEARD.set(tx).is_ok() {
        let class = u32::from_be_bytes(*b"keyb");
        let types = [EventType { class, kind: 5 }, EventType { class, kind: 6 }];
        // SAFETY: on the main thread; `types` is only read during the call.
        unsafe { InstallEventHandler(GetApplicationEventTarget(), on_key, types.len(), types.as_ptr(), std::ptr::null_mut(), std::ptr::null_mut()) };
    }
}

/// A registered shortcut; dropping it gives it back. Main thread only.
pub struct HotKey(Ref);
// SAFETY: made and dropped on the main thread (dictation/mod.rs), only carried by others.
unsafe impl Send for HotKey {}

impl Drop for HotKey {
    fn drop(&mut self) {
        unsafe { UnregisterEventHotKey(self.0) };
    }
}

fn register(code: u16, modifiers: u32, id: u32) -> Option<HotKey> {
    const EXCLUSIVE: u32 = 1;
    let mut out: Ref = std::ptr::null_mut();
    let r = unsafe { RegisterEventHotKey(code as u32, modifiers, HotKeyId { signature: u32::from_be_bytes(*b"rcdm"), id }, GetApplicationEventTarget(), EXCLUSIVE, &mut out) };
    (r == 0 && !out.is_null()).then_some(HotKey(out))
}

/// Esc, only while dictating: the rest of the time it belongs to the app in front.
pub fn esc() -> Option<HotKey> {
    register(53, 0, ESC)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Refused {
    /// Not a shortcut: no ⌘, ⌥ or ⌃ with it, or a key this doesn't know.
    Unfit,
    Taken,
}

/// A shortcut as the settings keep it: the names of the web's KeyboardEvent, modifiers first ("Alt+Space",
/// "Control+Shift+KeyD").
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shortcut {
    code: u16,
    /// Carbon's: ⌘ 0x100, ⇧ 0x200, ⌥ 0x800, ⌃ 0x1000.
    modifiers: u32,
}

impl Shortcut {
    pub fn parse(s: &str) -> Result<Shortcut, Refused> {
        let mut parts: Vec<&str> = s.split('+').collect();
        let code = parts.pop().and_then(code).ok_or(Refused::Unfit)?;
        let mut modifiers = 0;
        for m in parts {
            modifiers |= match m {
                "Meta" => 0x100,
                "Shift" => 0x200,
                "Alt" => 0x800,
                "Control" => 0x1000,
                _ => return Err(Refused::Unfit),
            };
        }
        // Shift alone types a capital. The F keys do nothing by themselves.
        let function = matches!(s.as_bytes(), [b'F', n, ..] if n.is_ascii_digit());
        if modifiers & !0x200 == 0 && !function { Err(Refused::Unfit) } else { Ok(Shortcut { code, modifiers }) }
    }

    /// Takes it, on the main thread.
    pub fn register(self) -> Result<HotKey, Refused> {
        if self.is_the_systems() {
            return Err(Refused::Taken);
        }
        register(self.code, self.modifiers, DICTATE).ok_or(Refused::Taken)
    }

    /// One of macOS's own (System Settings → Keyboard → Keyboard Shortcuts), turned on.
    fn is_the_systems(self) -> bool {
        use objc2::{msg_send, rc::Retained, runtime::AnyObject};
        let mut list: Ref = std::ptr::null_mut();
        // SAFETY: CopySymbolicHotKeys gives an array (ours to release) of dictionaries with numbers under these names;
        // CF and Foundation types are the same objects.
        unsafe {
            if CopySymbolicHotKeys(&mut list) != 0 {
                return false;
            }
            let Some(list) = Retained::from_raw(list.cast::<AnyObject>()) else { return false };
            let name = |s: &std::ffi::CStr| -> Retained<AnyObject> { msg_send![objc2::class!(NSString), stringWithUTF8String: s.as_ptr()] };
            let (enabled, code, modifiers) = (name(c"kHISymbolicHotKeyEnabled"), name(c"kHISymbolicHotKeyCode"), name(c"kHISymbolicHotKeyModifiers"));
            let count: usize = msg_send![&*list, count];
            (0..count).any(|i| {
                let one: Retained<AnyObject> = msg_send![&*list, objectAtIndex: i];
                let number = |key: &AnyObject| -> i64 {
                    let n: Option<Retained<AnyObject>> = msg_send![&*one, objectForKey: key];
                    n.map_or(-1, |n| msg_send![&*n, longLongValue])
                };
                number(&enabled) == 1 && number(&code) == self.code as i64 && number(&modifiers) == self.modifiers as i64
            })
        }
    }

    /// It is down on the keyboard, but the session never got it: another app took it on the way.
    pub fn swallowed(self) -> bool {
        const SESSION: i32 = 0;
        const KEYBOARD: i32 = 1;
        let flags = unsafe { CGEventSourceFlagsState(KEYBOARD) };
        let held = [(0x100, 1 << 20), (0x200, 1 << 17), (0x800, 1 << 19), (0x1000, 1 << 18)].iter().all(|(ours, theirs)| (self.modifiers & ours != 0) == (flags & theirs != 0));
        held && unsafe { CGEventSourceKeyState(KEYBOARD, self.code) && !CGEventSourceKeyState(SESSION, self.code) }
    }
}

/// Another app takes keys before they get to anyone (an active event tap on the keyboard).
pub fn others_take_keys() -> bool {
    const KEY_DOWN: u64 = 1 << 10;
    let me = std::process::id() as i32;
    let mut count = 0u32;
    unsafe {
        if CGGetEventTapList(0, std::ptr::null_mut(), &mut count) != 0 || count == 0 {
            return false;
        }
        let mut list: Vec<TapInfo> = Vec::with_capacity(count as usize);
        if CGGetEventTapList(count, list.as_mut_ptr(), &mut count) != 0 {
            return false;
        }
        list.set_len((count as usize).min(list.capacity()));
        list.iter().any(|t| t.enabled && t.options == 0 && t.events & KEY_DOWN != 0 && t.tapping != me)
    }
}

/// The Mac's number for a key, by its place on the keyboard (KeyboardEvent.code).
fn code(name: &str) -> Option<u16> {
    const LETTERS: [u16; 26] = [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6];
    const DIGITS: [u16; 10] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
    const F: [u16; 20] = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90];
    if let Some(l) = name.strip_prefix("Key") {
        let [c @ b'A'..=b'Z'] = l.as_bytes() else { return None };
        return Some(LETTERS[(c - b'A') as usize]);
    }
    if let Some(d) = name.strip_prefix("Digit") {
        let [c @ b'0'..=b'9'] = d.as_bytes() else { return None };
        return Some(DIGITS[(c - b'0') as usize]);
    }
    if let Some(n) = name.strip_prefix('F').and_then(|n| n.parse::<usize>().ok()) {
        return F.get(n.checked_sub(1)?).copied();
    }
    Some(match name {
        "Space" => 49,
        "Enter" => 36,
        "Tab" => 48,
        "Backquote" => 50,
        "Minus" => 27,
        "Equal" => 24,
        "BracketLeft" => 33,
        "BracketRight" => 30,
        "Backslash" => 42,
        "Semicolon" => 41,
        "Quote" => 39,
        "Comma" => 43,
        "Period" => 47,
        "Slash" => 44,
        "IntlBackslash" => 10,
        "ArrowLeft" => 123,
        "ArrowRight" => 124,
        "ArrowDown" => 125,
        "ArrowUp" => 126,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_read_from_the_settings() {
        assert_eq!(Shortcut::parse("Alt+Space"), Ok(Shortcut { code: 49, modifiers: 0x800 }));
        assert_eq!(Shortcut::parse("Control+Shift+KeyD"), Ok(Shortcut { code: 2, modifiers: 0x1200 }));
        assert_eq!(Shortcut::parse("F5"), Ok(Shortcut { code: 96, modifiers: 0 }));
        for unfit in ["", "KeyD", "Shift+KeyD", "Space", "Alt", "Alt+Nothing", "Hyper+KeyD", "Alt+Escape"] {
            assert_eq!(Shortcut::parse(unfit), Err(Refused::Unfit), "{unfit}");
        }
    }
}
