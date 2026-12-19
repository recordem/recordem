// What is done to a dictation before it is written: the person's names and terms spelled their way, and, when they
// want, hesitation sounds left out. Both leave a word alone when in doubt: a word too many is a smaller harm than one
// that changed what was said.

/// Sounds that are no word in any language the app is used in.
const SOUNDS: &[&str] = &["uh", "uhh", "uhm", "uhmm", "umm", "ummm", "hmm", "hmmm", "hm", "mmm", "erm", "ehm", "ahn", "ãh", "ãhn", "hã", "éé", "ééé", "éééé", "eee", "eeee", "ehh", "ahh"];
/// A sound in one language and a word in another: "um" is "a" in Portuguese, "er" is "he" in German.
const ONLY_IN: &[(&str, &[&str])] = &[("en", &["um", "er", "ah"]), ("es", &["eh", "em"]), ("de", &["äh", "ähm", "öh"]), ("fr", &["euh", "heu"])];
/// Common little words, to tell which language a text is in. Only ones the others don't have.
const COMMON: &[(&str, &[&str])] = &[
    ("en", &["the", "and", "is", "are", "to", "of", "i", "you", "it", "that", "this", "for", "we", "with", "was", "my", "so", "yes", "they"]),
    ("pt", &["não", "que", "uma", "é", "eu", "você", "com", "para", "pra", "isso", "está", "tá", "mas", "na", "do", "da", "os", "sim", "ele", "ela", "são", "um"]),
    ("es", &["que", "el", "la", "los", "es", "una", "un", "con", "para", "pero", "yo", "está", "y", "sí", "del", "las", "lo", "muy"]),
    ("fr", &["le", "la", "les", "est", "une", "un", "et", "je", "vous", "pas", "que", "pour", "avec", "mais", "oui", "des", "il"]),
    ("de", &["der", "die", "das", "und", "ist", "ich", "nicht", "ein", "eine", "wir", "mit", "aber", "ja", "er", "es", "zu"]),
];

fn bare(word: &str) -> String {
    word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()
}

/// The language a text is in, among the ones the person speaks; None when it can't be told. The speech model doesn't
/// always say, so it is read from the text.
fn language<'a>(text: &str, spoken: &'a [String]) -> Option<&'a str> {
    if let [one] = spoken {
        return Some(one);
    }
    let words: Vec<String> = text.split_whitespace().map(bare).collect();
    let mut scores: Vec<(usize, &str)> = spoken
        .iter()
        .filter_map(|l| COMMON.iter().find(|(c, _)| c == l).map(|(_, common)| (words.iter().filter(|w| common.contains(&w.as_str())).count(), l.as_str())))
        .collect();
    scores.sort_by(|a, b| b.0.cmp(&a.0));
    match scores[..] {
        [(a, l), (b, _), ..] if a > b => Some(l),
        _ => None,
    }
}

/// Leaves out "um", "uh", "ééé"… with the commas that held them.
pub fn without_sounds(text: &str, spoken: &[String]) -> String {
    let here = language(text, spoken);
    let sound = |w: &str| {
        let w = bare(w);
        SOUNDS.contains(&w.as_str()) || ONLY_IN.iter().any(|(l, list)| here == Some(l) && list.contains(&w.as_str()))
    };
    let mut out: Vec<String> = vec![];
    // The sound that was left out opened a sentence: the next word opens it now.
    let mut opens = false;
    for w in text.split_whitespace() {
        let starts = out.last().is_none_or(|p: &String| p.ends_with(['.', '?', '!', '…']));
        if sound(w) {
            opens |= starts && w.chars().find(|c| c.is_alphabetic()).is_some_and(char::is_uppercase);
            // "I went, um. Then": the sentence still ends.
            if let (Some(end), Some(last)) = (w.chars().last().filter(|c| matches!(c, '.' | '?' | '!')), out.last_mut())
                && !last.ends_with(['.', '?', '!', '…'])
            {
                *last = format!("{}{end}", last.trim_end_matches([',', ';', ':']));
            }
            continue;
        }
        let mut w = w.to_string();
        if std::mem::take(&mut opens)
            && let Some(first) = w.chars().next()
        {
            w = first.to_uppercase().chain(w.chars().skip(1)).collect();
        }
        out.push(w);
    }
    out.join(" ")
}

fn distance(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let change = diagonal + usize::from(x != y);
            diagonal = row[j + 1];
            row[j + 1] = change.min(row[j] + 1).min(diagonal + 1);
        }
    }
    row[b.len()]
}

/// Letters and digits only, lower case: how a name sounds, not how it is written ("Next.js", "next JS").
fn key(s: &str) -> Vec<char> {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Spells the person's names and terms (one per line) the way they wrote them: "recorden" → "Recordem", "cuber netes"
/// → "Kubernetes". A near miss counts only in a long word, one letter in six.
pub fn with_names(text: &str, names: &str) -> String {
    let names: Vec<(&str, Vec<char>)> = names.lines().map(str::trim).map(|n| (n, key(n))).filter(|(_, k)| !k.is_empty()).collect();
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut out: Vec<String> = vec![];
    let mut i = 0;
    while i < words.len() {
        // The longest stretch first, so "Ana Souza" wins over "Ana".
        let found = (1..=4.min(words.len() - i)).rev().find_map(|n| {
            let span = &words[i..i + n];
            // Across a comma or a full stop it isn't one name.
            if span[..n - 1].iter().any(|w| w.ends_with(|c: char| c.is_ascii_punctuation())) {
                return None;
            }
            let far = |words: &[&str], name: &[char]| distance(&key(&words.concat()), name);
            let (name, want) = names.iter().filter(|(_, want)| far(span, want) * 6 <= want.len()).min_by_key(|(_, want)| far(span, want))?;
            // With a word less it fits as well: that word isn't part of the name ("a next js").
            if n > 1 && (far(&span[1..], want) <= far(span, want) || far(&span[..n - 1], want) <= far(span, want)) {
                return None;
            }
            let edge = |c: char| !c.is_alphanumeric();
            let before: String = span[0].chars().take_while(|c| edge(*c)).collect();
            let after = &span[n - 1][span[n - 1].trim_end_matches(edge).len()..];
            // A name that ends in punctuation of its own ("Yahoo!") doesn't get it twice.
            let after = after.strip_prefix(name.trim_start_matches(|c| !edge(c))).unwrap_or(after);
            Some((n, format!("{before}{name}{after}")))
        });
        match found {
            Some((n, name)) => {
                out.push(name);
                i += n;
            }
            None => {
                out.push(words[i].into());
                i += 1;
            }
        }
    }
    out.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn langs(l: &str) -> Vec<String> {
        l.split(',').map(String::from).collect()
    }

    #[test]
    fn hesitation_goes_and_the_sentence_stays() {
        for (said, written) in [
            ("Um, I think the export is ready.", "I think the export is ready."),
            ("Yes, uh, we can send it to them.", "Yes, we can send it to them."),
            ("The test, umm. Then we ship it.", "The test. Then we ship it."),
            ("I was going to, um. Then you called.", "I was going to. Then you called."),
            ("Uhm.", ""),
            ("It's done. Uh, the rest is yours.", "It's done. The rest is yours."),
        ] {
            assert_eq!(without_sounds(said, &langs("en,pt")), written, "{said}");
        }
    }

    #[test]
    fn a_sound_in_one_language_is_a_word_in_another() {
        let both = langs("pt,en");
        assert_eq!(without_sounds("Eu preciso de um teste, e um só.", &both), "Eu preciso de um teste, e um só.");
        assert_eq!(without_sounds("Ééé, eu acho que não.", &both), "Eu acho que não.");
        assert_eq!(without_sounds("Um", &both), "Um", "can't tell: it stays");
        assert_eq!(without_sounds("Um, hello", &langs("en")), "Hello");
        assert_eq!(without_sounds("Eh, yo creo que sí.", &langs("es,en")), "Yo creo que sí.");
        assert_eq!(without_sounds("É isso, é.", &both), "É isso, é.");
    }

    #[test]
    fn names_are_spelled_as_the_person_wrote_them() {
        let names = "Recordem\nKubernetes\nAna Souza\nAna\nNext.js\nYahoo!";
        for (heard, written) in [
            ("I use recordem, every day.", "I use Recordem, every day."),
            ("Deploy it to cuber netes.", "Deploy it to Kubernetes."),
            ("(ana sousa) wrote it", "(Ana Souza) wrote it"),
            ("Ask ana.", "Ask Ana."),
            ("Any and all of them", "Any and all of them"),
            ("a next js app", "a Next.js app"),
            ("Is it yahoo?", "Is it Yahoo!?"),
            ("Ana, Souza is here", "Ana, Souza is here"),
        ] {
            assert_eq!(with_names(heard, names), written, "{heard}");
        }
        assert_eq!(with_names("nothing to change here", ""), "nothing to change here");
    }
}
