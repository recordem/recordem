// The call's link, read from the browser's tabs (AppleScript; macOS asks once to let the recorder "control" the
// browser). The window title gives the Meet code at best; the tab gives the whole link — and Zoom or Teams on the web.
// Only tabs whose URL is a meeting are used; nothing else from the browser is kept.

/// (url, tab title) of the meeting tabs in the browser `bundle_id`. None the first time: macOS asks the person then, and a
/// call can't wait for the answer to be noticed. It is matched by time, as when they refuse.
pub fn all(bundle_id: &str) -> Vec<(String, String)> {
    if crate::permissions::asks_first(bundle_id) {
        return vec![];
    }
    let (url, title) = if bundle_id == "com.apple.Safari" { ("URL", "name") } else { ("URL", "title") };
    // `character id 9`: inside `tell`, `tab` is the browser's own word for a tab, and comes out as "tab".
    let script = format!(
        r#"if application id "{bundle_id}" is running then
  tell application id "{bundle_id}"
    set out to ""
    repeat with w in windows
      repeat with t in tabs of w
        set out to out & ({url} of t) & (character id 9) & ({title} of t) & linefeed
      end repeat
    end repeat
    return out
  end tell
end if"#
    );
    let Ok(o) = std::process::Command::new("/usr/bin/osascript").args(["-e", &script]).output() else { return vec![] };
    if !o.status.success() {
        eprintln!("call url: {}", String::from_utf8_lossy(&o.stderr).trim());
        return vec![];
    }
    String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| {
        let (u, t) = l.split_once('\t').unwrap_or((l, ""));
        is_meeting(bundle_id, u).then(|| (u.to_string(), t.to_string()))
    }).collect()
}

/// Which call a link is, whatever else is in it: its number when it has one (Zoom, under more than one path), or the
/// address without what follows "?" and "#".
pub fn key(url: &str) -> String {
    let plain = url.split(['?', '#']).next().unwrap_or(url).trim_end_matches('/');
    let number = plain.split('/').find(|p| p.len() >= 9 && p.chars().all(|c| c.is_ascii_digit()));
    number.unwrap_or(plain).to_lowercase()
}

/// A call's link, by the reader profiles of this browser: the platform it is on ("google_meet", "zoom"…).
pub fn platform(bundle_id: &str, u: &str) -> Option<String> {
    let all = crate::profiles::current();
    all.for_app(bundle_id, None).into_iter().find(|p| p.links.iter().any(|l| l.is_match(u))).map(|p| p.platform.clone().unwrap_or_default())
}

fn is_meeting(bundle_id: &str, u: &str) -> bool {
    platform(bundle_id, u).is_some()
}

#[cfg(test)]
mod tests {
    use super::key;

    #[test]
    fn the_same_call_under_another_link() {
        assert_eq!(key("https://meet.google.com/abc-defg-hij?authuser=1#x"), key("https://meet.google.com/abc-defg-hij"));
        assert_ne!(key("https://meet.google.com/abc-defg-hij"), key("https://meet.google.com/xyz-defg-hij"));
        assert_eq!(key("https://app.zoom.us/wc/81234567890/join?pwd=1"), key("https://app.zoom.us/wc/81234567890/start"));
    }
}
