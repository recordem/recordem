// The recordings this app knows of, and whose each one is. Everything that reads, shows or sends something about a
// recording asks here, and what is inside is private to this file: `mine` and what is built on it give a recording only
// to the person who made it, while they are signed in. Keeping one (its stage, its name) works for anybody's, as that
// shows nothing. The engine decides the same again before each request (engine/src/api.rs, `Pass::target`).
//
// Nobody's: recordings from versions that didn't keep an owner, or made as a sign-in ran out. Nobody sees their names.
// Whoever is signed in is told how many there are, and can say they are theirs (`claim`).
use crate::jobs::{Due, Jobs, Stage};
use recordem_desktop::UploadStatus;
use std::collections::HashMap;

/// What the app knows of a recording, for the server (creating it) and the windows (its name, its meeting).
#[derive(Debug, Clone, Default)]
pub struct Known {
    pub started_at: String,
    pub call: crate::Call,
    pub meeting_id: Option<String>,
    pub title: Option<String>,
    /// Who recorded it (config.rs, `person`).
    pub owner: Option<String>,
}

#[derive(Default)]
pub struct Recordings {
    /// Who is signed in.
    person: Option<String>,
    all: HashMap<String, Known>,
    jobs: Jobs,
}

impl Recordings {
    /// Someone else is signed in now, or nobody. Says whether that is news.
    pub fn follow(&mut self, person: Option<String>) -> bool {
        std::mem::replace(&mut self.person, person.clone()) != person
    }

    pub fn person(&self) -> Option<&str> {
        self.person.as_deref()
    }

    // --- only the owner's ---

    /// The way to a recording.
    pub fn mine(&self, id: &str) -> Option<&Known> {
        self.all.get(id).filter(|k| self.person.is_some() && k.owner == self.person)
    }

    pub fn title(&self, id: &str) -> Option<String> {
        self.mine(id)?.title.clone()
    }

    /// The ones after their call, with how each is doing.
    pub fn after_the_call(&self) -> impl Iterator<Item = (&str, &Known, &Stage)> {
        self.jobs.all().filter_map(|(id, s)| Some((id, self.mine(id)?, s)))
    }

    pub fn waiting(&self) -> usize {
        self.jobs.waiting(|id| self.mine(id).is_some())
    }

    pub fn due(&mut self, now: u64) -> Vec<Due> {
        let Recordings { person, all, jobs } = self;
        jobs.due(now, |id| person.is_some() && all.get(id).is_some_and(|k| k.owner == *person))
    }

    /// "Try again", or the owner is back.
    pub fn hurry(&mut self, only: Option<&str>, now: u64) {
        if only.is_none_or(|id| self.mine(id).is_some()) {
            self.jobs.hurry(only, now);
        }
    }

    // --- anybody's: kept, never shown ---

    pub fn has(&self, id: &str) -> bool {
        self.all.contains_key(id)
    }

    pub fn add(&mut self, id: &str, k: Known) {
        self.all.entry(id.into()).or_insert(k);
    }

    /// Something new about it, for when its owner looks.
    pub fn learn(&mut self, id: &str, f: impl FnOnce(&mut Known)) {
        if let Some(k) = self.all.get_mut(id) {
            f(k);
        }
    }

    pub fn ended(&mut self, id: &str) {
        self.jobs.ended(id);
    }

    pub fn failed(&mut self, id: &str) {
        self.jobs.failed(id);
    }

    pub fn unsent(&mut self, id: &str, now: u64) {
        self.jobs.unsent(id, now);
    }

    pub fn looked(&mut self, id: &str, found: bool, now: u64) {
        self.jobs.looked(id, found, now);
    }

    /// What the engine says of one. (It failed in a way only the person can do something about, its stage changed.)
    pub fn status(&mut self, id: &str, status: UploadStatus, now: u64) -> (bool, bool) {
        let before = self.jobs.stage(id).cloned();
        let failed = self.jobs.status(id, status, now);
        (failed, before != self.jobs.stage(id).cloned())
    }

    /// Left by an earlier run, it can't go without a token; one being worked on says so itself.
    pub fn needs_token(&mut self, id: &str, now: u64) {
        if self.jobs.stage(id).is_none() {
            self.jobs.status(id, UploadStatus::Waiting, now);
        }
    }

    /// The engine is at work on one: no restart now.
    pub fn working(&self) -> bool {
        self.jobs.working()
    }

    /// Signed out, with some waiting for whoever made them.
    pub fn kept(&self) -> bool {
        self.person.is_none() && self.jobs.all().any(|(_, s)| matches!(s, Stage::Waiting { .. }))
    }

    /// The unsent ones without an owner.
    pub fn nobodys(&self) -> Vec<String> {
        self.jobs.all().filter(|(id, s)| !matches!(s, Stage::Sent { .. }) && self.all.get(*id).is_some_and(|k| k.owner.is_none())).map(|(id, _)| id.into()).collect()
    }

    /// What stays with a recording someone claims: its name, and no link to the meeting it had.
    pub fn unlinked(&self, id: &str) -> serde_json::Value {
        serde_json::json!({ "title": self.all.get(id).and_then(|k| k.title.clone()) })
    }

    /// They are `owner`'s, who said so. The meeting they were linked to may be someone's they can't see: it stays only
    /// for whom it surely was (`same_person`).
    pub fn claim(&mut self, ids: &[String], owner: &str, same_person: bool, now: u64) {
        for id in ids {
            let Some(k) = self.all.get_mut(id).filter(|k| k.owner.is_none()) else { continue };
            k.owner = Some(owner.into());
            if !same_person {
                k.meeting_id = None;
            }
            self.jobs.hurry(Some(id), now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(owner: Option<&str>, title: &str) -> Known {
        Known { owner: owner.map(String::from), title: Some(title.into()), meeting_id: Some(format!("m-{title}")), ..Default::default() }
    }

    /// Ana's: one sent, its notes awaited, and one waiting. Nobody's: one from an old version.
    fn some() -> Recordings {
        let mut r = Recordings::default();
        r.follow(Some("ana".into()));
        r.add("sent", of(Some("ana"), "Her review"));
        r.add("waiting", of(Some("ana"), "Her offline call"));
        r.add("old", of(None, "An old one"));
        r.status("sent", UploadStatus::Done, 0);
        r.unsent("waiting", 0);
        r.unsent("old", 0);
        r
    }

    #[test]
    fn a_recording_is_shown_and_sent_only_for_its_owner() {
        let mut r = some();
        assert_eq!(r.after_the_call().count(), 2);
        for who in [None, Some("bia")] {
            assert!(r.follow(who.map(String::from)));
            assert_eq!((r.after_the_call().count(), r.waiting()), (0, 0), "{who:?}");
            assert!(["sent", "waiting", "old"].iter().all(|id| r.mine(id).is_none() && r.title(id).is_none()));
            r.hurry(Some("waiting"), 9000);
            assert!(r.due(9000).is_empty(), "{who:?}");
            assert_eq!(r.kept(), who.is_none());
        }
        // Kept for her meanwhile, seen by nobody.
        r.learn("waiting", |k| k.title = Some("Renamed".into()));
        assert!(r.follow(Some("ana".into())) && !r.follow(Some("ana".into())));
        assert_eq!(r.title("waiting").as_deref(), Some("Renamed"));
        assert_eq!(r.due(9000).len(), 2);
    }

    #[test]
    fn nobodys_are_counted_until_someone_says_they_are_theirs() {
        let mut r = some();
        r.follow(Some("bia".into()));
        assert_eq!(r.nobodys(), ["old"]);
        assert!(r.title("old").is_none() && r.due(9000).is_empty(), "not shown nor sent by itself");
        assert_eq!(r.unlinked("old"), serde_json::json!({ "title": "An old one" }), "what is written down with the claim");
        let ids = vec!["old".to_string(), "waiting".into()];
        r.claim(&ids, "bia", false, 9000);
        assert!(r.nobodys().is_empty());
        assert_eq!(r.mine("old").unwrap().meeting_id, None, "it lands on a meeting of hers");
        assert!(r.mine("waiting").is_none(), "Ana's isn't there for the taking");
        assert_eq!(r.due(9000), [Due::Send("old".into())]);
    }

    #[test]
    fn the_update_gives_them_to_whoever_was_signed_in() {
        let mut r = some();
        r.claim(&r.nobodys(), "ana", true, 0);
        assert_eq!(r.mine("old").unwrap().meeting_id.as_deref(), Some("m-An old one"), "linked as she left it");
    }
}
