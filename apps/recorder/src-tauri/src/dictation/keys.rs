// What the shortcut means: held, it listens until it goes up; tapped, until the next tap. Esc gives up.
use std::time::{Duration, Instant};

/// A dictation this long was forgotten on.
const LONGEST: Duration = Duration::from_secs(10 * 60);
/// The engine should have answered by then, even with a long one on a slow Mac.
const ANSWER: Duration = Duration::from_secs(90);
/// Held shorter than this, it was a tap.
const HOLD: Duration = Duration::from_millis(350);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Do {
    Start,
    /// Write what was said.
    Stop,
    /// Forget it.
    Cancel,
}

/// What went on for too long.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Late {
    Listening,
    Writing,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Keys {
    #[default]
    Idle,
    /// Listening, the key still down since then.
    Held(Instant),
    /// Listening until the next tap.
    Tapped,
    /// Writing. The next dictation, when the key went down again meanwhile: down since then, or already tapped.
    Writing(Option<Next>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Next {
    Held(Instant),
    Tapped,
}

impl Keys {
    pub fn listening(&self) -> bool {
        matches!(self, Keys::Held(_) | Keys::Tapped)
    }

    /// Whether the step that began `ago` should have ended by now. Asked after everything that happens, not only when
    /// nothing does: while listening, the voice's level comes many times a second.
    pub fn late(&self, ago: Duration) -> Option<Late> {
        match self {
            Keys::Idle => None,
            Keys::Writing(_) => (ago > ANSWER).then_some(Late::Writing),
            _ => (ago > LONGEST).then_some(Late::Listening),
        }
    }

    pub fn press(&mut self, now: Instant) -> Option<Do> {
        let (next, act) = match *self {
            Keys::Idle => (Keys::Held(now), Some(Do::Start)),
            Keys::Tapped => (Keys::Writing(None), Some(Do::Stop)),
            // The key repeating.
            Keys::Held(since) => (Keys::Held(since), None),
            Keys::Writing(None) => (Keys::Writing(Some(Next::Held(now))), None),
            Keys::Writing(Some(Next::Tapped)) => (Keys::Writing(None), None),
            held => (held, None),
        };
        *self = next;
        act
    }

    pub fn release(&mut self, now: Instant) -> Option<Do> {
        let (next, act) = match *self {
            Keys::Held(since) if now.duration_since(since) < HOLD => (Keys::Tapped, None),
            Keys::Held(_) => (Keys::Writing(None), Some(Do::Stop)),
            Keys::Writing(Some(Next::Held(since))) if now.duration_since(since) < HOLD => (Keys::Writing(Some(Next::Tapped)), None),
            // Held and let go before the last one was written: it was never heard.
            Keys::Writing(Some(Next::Held(_))) => (Keys::Writing(None), None),
            same => (same, None),
        };
        *self = next;
        act
    }

    pub fn esc(&mut self) -> Option<Do> {
        let act = (*self != Keys::Idle).then_some(Do::Cancel);
        *self = Keys::Idle;
        act
    }

    /// It ran as long as it may: as a tap would.
    pub fn enough(&mut self) -> Option<Do> {
        if !self.listening() {
            return None;
        }
        *self = Keys::Writing(None);
        Some(Do::Stop)
    }

    /// The last one is written (or failed).
    pub fn written(&mut self) -> Option<Do> {
        let Keys::Writing(next) = *self else {
            // It failed while still listening.
            *self = Keys::Idle;
            return None;
        };
        *self = match next {
            Some(Next::Held(since)) => Keys::Held(since),
            Some(Next::Tapped) => Keys::Tapped,
            None => Keys::Idle,
        };
        next.map(|_| Do::Start)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Plays presses (p), releases (r), Esc (e) and "written" (w) at given ms, and says what came of each.
    fn play(script: &[(u64, char)]) -> (Vec<Option<Do>>, Keys) {
        let t0 = Instant::now();
        let mut k = Keys::default();
        let out = script
            .iter()
            .map(|&(ms, what)| {
                let now = t0 + Duration::from_millis(ms);
                match what {
                    'p' => k.press(now),
                    'r' => k.release(now),
                    'e' => k.esc(),
                    _ => k.written(),
                }
            })
            .collect();
        (out, k)
    }

    #[test]
    fn held_it_stops_on_release() {
        let (did, k) = play(&[(0, 'p'), (30, 'p'), (2000, 'r'), (2300, 'w')]);
        assert_eq!(did, [Some(Do::Start), None, Some(Do::Stop), None]);
        assert_eq!(k, Keys::Idle);
    }

    #[test]
    fn tapped_it_stops_on_the_next_tap() {
        let (did, k) = play(&[(0, 'p'), (120, 'r'), (5000, 'p'), (5100, 'r'), (5400, 'w')]);
        assert_eq!(did, [Some(Do::Start), None, Some(Do::Stop), None, None]);
        assert_eq!(k, Keys::Idle);
    }

    #[test]
    fn esc_forgets_it_held_tapped_or_being_written() {
        for script in [&[(0, 'p'), (900, 'e'), (950, 'r')][..], &[(0, 'p'), (90, 'r'), (900, 'e')], &[(0, 'p'), (900, 'r'), (950, 'e'), (990, 'w')]] {
            let (did, k) = play(script);
            assert_eq!(did.iter().flatten().filter(|d| **d == Do::Cancel).count(), 1);
            assert_eq!(k, Keys::Idle);
        }
        assert_eq!(play(&[(0, 'e')]).0, [None], "with nothing going on, Esc isn't ours");
    }

    #[test]
    fn one_forgotten_on_ends_by_itself() {
        let s = Duration::from_secs;
        for k in [Keys::Tapped, Keys::Held(Instant::now())] {
            assert_eq!((k.late(s(600)), k.late(s(601))), (None, Some(Late::Listening)));
        }
        assert_eq!((Keys::Writing(None).late(s(90)), Keys::Writing(None).late(s(91))), (None, Some(Late::Writing)));
        assert_eq!(Keys::Idle.late(s(100_000)), None);
    }

    #[test]
    fn the_next_one_waits_for_the_last_to_be_written() {
        // Down again while writing, and still down when it's written: it starts, and stops on release.
        let (did, _) = play(&[(0, 'p'), (1000, 'r'), (1100, 'p'), (1300, 'w'), (3000, 'r')]);
        assert_eq!(did, [Some(Do::Start), Some(Do::Stop), None, Some(Do::Start), Some(Do::Stop)]);
        // Held and let go meanwhile: nothing was heard, so nothing starts by surprise.
        let (did, k) = play(&[(0, 'p'), (1000, 'r'), (1100, 'p'), (1900, 'r'), (2000, 'w')]);
        assert_eq!(did.last(), Some(&None));
        assert_eq!(k, Keys::Idle);
        // Tapped: it listens once it can.
        let (did, k) = play(&[(0, 'p'), (1000, 'r'), (1100, 'p'), (1150, 'r'), (1300, 'w')]);
        assert_eq!(did.last(), Some(&Some(Do::Start)));
        assert_eq!(k, Keys::Tapped);
    }
}
