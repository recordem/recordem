// The interface's texts, from the same dictionaries the windows use (ui/gen/strings.js, made from packages/i18n by
// scripts/ui.ts): the menu, the tooltip, notifications and errors a person can act on. The language follows the
// system's unless Settings says otherwise.
use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};

type Dictionaries = HashMap<String, HashMap<String, String>>;

static STRINGS: LazyLock<Dictionaries> = LazyLock::new(|| {
    let js = include_str!("../../ui/gen/strings.js");
    let json = &js[js.find('{').expect("strings.js")..=js.rfind('}').expect("strings.js")];
    serde_json::from_str(json).expect("strings.js")
});

/// The setting: empty follows the system.
static PICKED: RwLock<String> = RwLock::new(String::new());

pub fn pick(language: &str) {
    *PICKED.write().unwrap() = language.into();
}

/// The first language of the system's list that the interface has.
fn choose(picked: &str, preferred: &[String]) -> &'static str {
    let have = |l: &str| ["en", "pt", "es"].into_iter().find(|h| l.get(..2).is_some_and(|p| p.eq_ignore_ascii_case(h)));
    have(picked).or_else(|| preferred.iter().find_map(|l| have(l))).unwrap_or("en")
}

fn preferred() -> Vec<String> {
    objc2_foundation::NSLocale::preferredLanguages().iter().map(|l| l.to_string()).collect()
}

pub fn locale() -> &'static str {
    choose(&PICKED.read().unwrap(), &preferred())
}

/// The system's, whatever Settings says: what macOS's own prompts and panes are in.
pub fn system() -> &'static str {
    choose("", &preferred())
}

pub fn t(key: &str) -> String {
    STRINGS[locale()].get(key).cloned().unwrap_or_else(|| key.into())
}

pub fn tf(key: &str, values: &[(&str, &str)]) -> String {
    values.iter().fold(t(key), |s, (name, value)| s.replace(&format!("{{{name}}}"), value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_the_system_unless_told() {
        let list = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(choose("", &list(&["fr-CA", "pt-BR", "en-US"])), "pt");
        assert_eq!(choose("es", &list(&["pt-BR"])), "es");
        assert_eq!(choose("", &list(&["de-DE"])), "en");
        assert_eq!(choose("", &[]), "en");
    }

    #[test]
    fn every_text_the_app_says_is_in_the_dictionaries() {
        let sources = [include_str!("lib.rs"), include_str!("tray.rs"), include_str!("update.rs"), include_str!("windows.rs"), include_str!("dictation/mod.rs")];
        let mut seen = 0;
        for src in sources {
            for call in ["t(\"", "tf(\""] {
                for at in src.match_indices(call).filter(|(i, _)| !src[..*i].ends_with(|c: char| c.is_alphanumeric() || c == '_')).map(|(i, c)| i + c.len()) {
                    let key = &src[at..at + src[at..].find('"').unwrap()];
                    seen += 1;
                    for l in ["en", "pt", "es"] {
                        assert!(STRINGS[l].contains_key(key), "{l}: {key}");
                    }
                }
            }
        }
        assert!(seen > 20, "{seen}");
    }
}
