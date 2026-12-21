// What happens to each recording after its call, behind the person's back: transcribed and sent by the engine, sent
// again when the connection is back, and then its notes awaited. Nothing here shows on the screen while it goes well;
// the app asks `due` every second what to do now. Times are seconds, from any start.
use recordem_desktop::UploadStatus;

/// Between tries at sending: the connection usually comes back soon, or after a while.
const RETRY: [u64; 6] = [15, 30, 60, 120, 300, 600];
/// Between looks for the notes once the transcript is there (most take under a minute), 40 minutes in all. A server
/// without a language model never has any: it ends without a word.
const NOTES: [u64; 12] = [4, 4, 6, 10, 15, 20, 30, 60, 120, 300, 600, 1200];
/// A try that hasn't said how it went by then is made again.
const LOST: u64 = 180;

fn wait(tries: usize) -> u64 {
    RETRY[(tries - 1).min(RETRY.len() - 1)]
}

#[derive(Debug, Clone, PartialEq)]
pub enum Stage {
    Transcribing,
    /// Once more after `tries` that failed: how long the next wait is depends on it.
    Sending { tries: usize },
    /// It needs a token from the server: with the server out of reach, it waits for the next try.
    Waiting { tries: usize, next: u64 },
    /// Needs the person: trying again by itself would fail the same way.
    Failed,
    /// On the server, its notes being written.
    Sent { looks: usize, next: u64 },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Due {
    /// Ask the server for a token, for the engine to send it with.
    Send(String),
    /// See whether the notes are ready.
    Notes(String),
}

#[derive(Default)]
pub struct Jobs(Vec<(String, Stage)>);

impl Jobs {
    pub fn stage(&self, id: &str) -> Option<&Stage> {
        self.0.iter().find(|(i, _)| i == id).map(|(_, s)| s)
    }

    pub fn all(&self) -> impl Iterator<Item = (&str, &Stage)> {
        self.0.iter().map(|(i, s)| (i.as_str(), s))
    }

    fn set(&mut self, id: &str, stage: Stage) {
        match self.0.iter_mut().find(|(i, _)| i == id) {
            Some((_, s)) => *s = stage,
            None => self.0.push((id.into(), stage)),
        }
    }

    /// The call is over; what comes next is the engine's.
    pub fn ended(&mut self, id: &str) {
        if self.stage(id).is_none() {
            self.set(id, Stage::Transcribing);
        }
    }

    pub fn failed(&mut self, id: &str) {
        self.set(id, Stage::Failed);
    }

    /// What the engine says of it. Returns whether it just failed in a way only the person can do something about.
    pub fn status(&mut self, id: &str, status: UploadStatus, now: u64) -> bool {
        let before = self.stage(id).cloned();
        let tries = match before {
            Some(Stage::Waiting { tries, .. } | Stage::Sending { tries }) => tries,
            _ => 0,
        };
        match status {
            UploadStatus::Transcribing => self.set(id, Stage::Transcribing),
            UploadStatus::Uploading => self.set(id, Stage::Sending { tries }),
            // Its first token is asked for at once. One the server refused while sending was a try like any other.
            UploadStatus::Waiting => {
                let tries = tries + usize::from(matches!(before, Some(Stage::Sending { .. })));
                self.set(id, Stage::Waiting { tries, next: now + if tries == 0 { 0 } else { wait(tries) } });
            }
            UploadStatus::Done => self.set(id, Stage::Sent { looks: 0, next: now + NOTES[0] }),
            // Sending it is tried again; what couldn't be transcribed would fail the same way.
            UploadStatus::Failed if matches!(before, Some(Stage::Sending { .. })) => self.set(id, Stage::Waiting { tries: tries + 1, next: now + wait(tries + 1) }),
            UploadStatus::Failed => {
                self.set(id, Stage::Failed);
                return before != Some(Stage::Failed);
            }
        }
        false
    }

    /// The server couldn't be reached for its token.
    pub fn unsent(&mut self, id: &str, now: u64) {
        let tries = match self.stage(id) {
            Some(Stage::Waiting { tries, .. } | Stage::Sending { tries }) => tries + 1,
            _ => 1,
        };
        self.set(id, Stage::Waiting { tries, next: now + wait(tries) });
    }

    /// Everything waiting is tried now: they signed in, or asked for it.
    pub fn hurry(&mut self, only: Option<&str>, now: u64) {
        for (id, s) in &mut self.0 {
            if only.is_none_or(|o| o == id) && (matches!(s, Stage::Waiting { .. }) || only.is_some() && *s == Stage::Failed) {
                *s = Stage::Waiting { tries: 0, next: now };
            }
        }
    }

    /// What to do now, for the recordings that are `mine` (the signed-in person's; another's stay as they are). Each is
    /// handed out once: the next time it is due is after its answer, or long after if none comes.
    pub fn due(&mut self, now: u64, mine: impl Fn(&str) -> bool) -> Vec<Due> {
        let mut out = vec![];
        for (id, s) in self.0.iter_mut().filter(|(id, _)| mine(id)) {
            match s {
                Stage::Waiting { next, .. } if *next <= now => {
                    *next = now + LOST;
                    out.push(Due::Send(id.clone()));
                }
                Stage::Sent { next, .. } if *next <= now => {
                    *next = now + LOST;
                    out.push(Due::Notes(id.clone()));
                }
                _ => {}
            }
        }
        out
    }

    /// How a look for the notes went. Found, or given up on, the recording is done.
    pub fn looked(&mut self, id: &str, found: bool, now: u64) {
        let Some(Stage::Sent { looks, .. }) = self.stage(id) else { return };
        let looks = looks + 1;
        match NOTES.get(looks).filter(|_| !found) {
            Some(wait) => self.set(id, Stage::Sent { looks, next: now + wait }),
            None => self.forget(id),
        }
    }

    pub fn forget(&mut self, id: &str) {
        self.0.retain(|(i, _)| i != id);
    }

    /// The engine is at work on one: no restart now.
    pub fn working(&self) -> bool {
        self.0.iter().any(|(_, s)| matches!(s, Stage::Transcribing | Stage::Sending { .. }))
    }

    pub fn waiting(&self, mine: impl Fn(&str) -> bool) -> usize {
        self.0.iter().filter(|(id, s)| matches!(s, Stage::Waiting { tries: 1.., .. }) && mine(id)).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use UploadStatus as U;

    #[test]
    fn a_good_one_goes_quietly_to_its_notes() {
        let mut j = Jobs::default();
        j.ended("a");
        assert!(!j.status("a", U::Transcribing, 0) && j.working());
        assert!(!j.status("a", U::Waiting, 10));
        assert_eq!(j.due(10, |_| true), [Due::Send("a".into())]);
        assert_eq!(j.due(11, |_| true), [], "handed out once");
        j.status("a", U::Uploading, 12);
        j.status("a", U::Done, 20);
        assert!(!j.working());
        assert_eq!(j.due(20, |_| true), []);
        assert_eq!(j.due(24, |_| true), [Due::Notes("a".into())]);
        j.looked("a", false, 25);
        assert_eq!(j.due(29, |_| true), [Due::Notes("a".into())]);
        j.looked("a", true, 29);
        assert_eq!(j.stage("a"), None);
    }

    #[test]
    fn two_calls_back_to_back_dont_mix() {
        let mut j = Jobs::default();
        j.ended("first");
        j.status("first", U::Transcribing, 0);
        j.ended("second");
        j.status("first", U::Uploading, 60);
        j.status("second", U::Transcribing, 61);
        j.status("first", U::Done, 70);
        assert!(matches!(j.stage("first"), Some(Stage::Sent { .. })));
        assert_eq!(j.stage("second"), Some(&Stage::Transcribing));
        assert!(j.status("second", U::Failed, 80), "what can't be transcribed is said");
        assert_eq!(j.due(80, |_| true), [Due::Notes("first".into())]);
    }

    #[test]
    fn offline_it_waits_longer_and_longer_and_goes_by_itself() {
        let mut j = Jobs::default();
        j.status("a", U::Uploading, 0);
        assert!(!j.status("a", U::Failed, 0), "no card: nobody has to do anything");
        assert_eq!(j.waiting(|_| true), 1);
        let (mut at, mut waits) = (0, vec![]);
        for _ in 0..8 {
            let next = (at..).find(|t| !j.due(*t, |_| true).is_empty()).unwrap();
            waits.push(next - at);
            at = next;
            j.unsent("a", at);
        }
        assert_eq!(waits, [15, 30, 60, 120, 300, 600, 600, 600]);
        j.hurry(None, at);
        assert_eq!(j.due(at, |_| true), [Due::Send("a".into())]);
    }

    #[test]
    fn a_server_that_answers_and_then_refuses_is_asked_less_and_less() {
        let mut j = Jobs::default();
        j.status("a", U::Uploading, 0);
        let (mut at, mut waits) = (0, vec![]);
        for _ in 0..8 {
            assert!(!j.status("a", U::Failed, at));
            let next = (at..).find(|t| !j.due(*t, |_| true).is_empty()).unwrap();
            waits.push(next - at);
            at = next;
            // It took the token and began: that isn't having sent it.
            j.status("a", U::Uploading, at);
        }
        assert_eq!(waits, [15, 30, 60, 120, 300, 600, 600, 600]);
        j.status("a", U::Done, at);
        assert_eq!(j.waiting(|_| true), 0);
    }

    #[test]
    fn a_token_refused_while_sending_counts_as_a_try() {
        let mut j = Jobs::default();
        j.status("a", U::Transcribing, 0);
        j.status("a", U::Waiting, 0);
        assert_eq!(j.due(0, |_| true), [Due::Send("a".into())], "the first token, at once");
        let (mut at, mut waits) = (0, vec![]);
        for _ in 0..5 {
            j.status("a", U::Uploading, at);
            j.status("a", U::Waiting, at);
            let next = (at..).find(|t| !j.due(*t, |_| true).is_empty()).unwrap();
            waits.push(next - at);
            at = next;
        }
        assert_eq!(waits, [15, 30, 60, 120, 300], "and not every second");
    }

    #[test]
    fn someone_elses_recordings_stay_as_they_are() {
        let mut j = Jobs::default();
        j.unsent("hers", 0);
        j.status("his", U::Waiting, 0);
        j.status("her notes", U::Done, 0);
        assert_eq!(j.due(5000, |id| id == "his"), [Due::Send("his".into())]);
        assert_eq!(j.waiting(|id| id == "his"), 0);
        assert_eq!(j.due(5001, |id| id != "his"), [Due::Send("hers".into()), Due::Notes("her notes".into())], "there when she is back");
    }

    #[test]
    fn a_failed_one_only_goes_again_when_asked() {
        let mut j = Jobs::default();
        j.ended("a");
        assert!(j.status("a", U::Failed, 0));
        assert!(!j.status("a", U::Failed, 1), "said once");
        j.hurry(None, 2);
        assert_eq!(j.due(5000, |_| true), []);
        j.hurry(Some("a"), 5000);
        assert_eq!(j.due(5000, |_| true), [Due::Send("a".into())]);
    }

    #[test]
    fn notes_that_never_come_are_given_up_on() {
        let mut j = Jobs::default();
        j.status("a", U::Done, 0);
        let mut looks = 0;
        for t in 0..4000 {
            for d in j.due(t, |_| true) {
                assert_eq!(d, Due::Notes("a".into()));
                looks += 1;
                j.looked("a", false, t);
            }
        }
        assert_eq!(looks, NOTES.len());
        assert_eq!(j.all().count(), 0);
    }
}
