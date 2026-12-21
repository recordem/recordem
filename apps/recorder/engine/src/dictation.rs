// Dictation: what the person says, as text, for the host to put where the cursor is. The microphone is open only while
// they dictate; a thread keeps the speech model loaded, so a short phrase comes back in a moment. Nothing leaves this
// computer from here: a host that keeps dictations elsewhere asks for the audio as a file (`audio_to`) and sends it.
//
// A call may be recorded at the same time, from the same microphone. What is dictated isn't said to the call, so the
// recording's mic is silence meanwhile (capture.rs asks `keeps_out`), and the pass after the last call waits
// (`give_way`): its turns would queue the dictation behind them.
use crate::{capture, transcribe};
use anlg_audio_actual::AudioInput;
use futures_util::StreamExt;
use recordem_desktop::{DictationState, Event, StartDictation};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio_util::sync::CancellationToken;

const RATE: usize = capture::RATE as usize;
/// The key goes up on the last syllable: listen a little longer.
const TAIL: Duration = Duration::from_millis(150);
/// The recording's frames arrive late (echo cancellation, buffers): its mic stays silent this much longer than the
/// dictation, or the last words would slip in.
const KEPT_OUT_AFTER_MS: u64 = 700;
/// A long dictation is transcribed as it goes, from here on, so the wait at the end stays short.
const AHEAD: usize = 20 * RATE;
/// Both engines refuse audio under a second.
const SHORTEST: usize = RATE * 12 / 10;

/// Until when (unix ms) a recording leaves the microphone out; MAX while dictating.
static OUT_UNTIL: AtomicU64 = AtomicU64::new(0);
/// Dictations being heard or written: the next one may start while the last is still being written.
static ACTIVE: AtomicU64 = AtomicU64::new(0);
/// Those among them already said, with someone waiting for the text.
static WRITING: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The microphone has a dictation in it now, not what is said to the call.
pub fn keeps_out() -> bool {
    OUT_UNTIL.load(Ordering::Relaxed) > now_ms()
}

/// Between two turns of a call's transcription: waits while someone dictates (a minute at most, so it always ends). The
/// live draft (`live`) only while their text is being written, as the call goes on.
pub fn give_way(live: bool) {
    let (who, since) = (if live { &WRITING } else { &ACTIVE }, Instant::now());
    while who.load(Ordering::Relaxed) > 0 && since.elapsed() < Duration::from_secs(60) {
        std::thread::sleep(Duration::from_millis(50));
    }
}

type Emit = Arc<dyn Fn(Event) + Send + Sync>;

enum Job {
    /// Load this model, or let go of the one loaded.
    Model(Option<String>),
    Begin { id: u64, vocabulary: String, audio_to: Option<String>, alive: Arc<AtomicBool>, emit: Emit },
    Audio(Vec<f32>),
    Finish { stopped: Instant },
}

struct Going {
    id: u64,
    stop: CancellationToken,
    /// Off once cancelled: what is still on its way is dropped.
    alive: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Dictation {
    going: Arc<Mutex<Option<Going>>>,
    writer: Mutex<Option<Sender<Job>>>,
}

impl Dictation {
    fn writer(&self) -> Sender<Job> {
        self.writer
            .lock()
            .unwrap()
            .get_or_insert_with(|| {
                let (tx, rx) = channel();
                std::thread::spawn(move || Writer::default().run(rx));
                tx
            })
            .clone()
    }

    pub fn prepare(&self, model: Option<String>) -> anyhow::Result<()> {
        if let Some(m) = &model {
            let found = crate::models::find(m).ok_or_else(|| anyhow::anyhow!("unknown model {m:?}"))?;
            anyhow::ensure!(crate::models::installed(found), "{} isn't downloaded yet", found.name);
        }
        let _ = self.writer().send(Job::Model(model));
        Ok(())
    }

    pub fn start(&self, p: &StartDictation, emit: Emit) -> anyhow::Result<()> {
        let mut going = self.going.lock().unwrap();
        anyhow::ensure!(going.is_none(), "already dictating");
        let (id, stop, alive) = (p.id, CancellationToken::new(), Arc::new(AtomicBool::new(true)));
        *going = Some(Going { id, stop: stop.clone(), alive: alive.clone() });
        drop(going);
        // Before the microphone opens: the first word is already the dictation's.
        OUT_UNTIL.store(u64::MAX, Ordering::Relaxed);
        ACTIVE.fetch_add(1, Ordering::Relaxed);
        let writer = self.writer();
        let _ = writer.send(Job::Begin { id, vocabulary: p.vocabulary.clone(), audio_to: p.audio_to.clone(), alive: alive.clone(), emit: emit.clone() });
        let going = self.going.clone();
        tokio::spawn(async move {
            let heard = listen(id, &stop, &alive, &writer, &emit).await;
            WRITING.fetch_add(1, Ordering::Relaxed);
            OUT_UNTIL.store(now_ms() + KEPT_OUT_AFTER_MS, Ordering::Relaxed);
            *going.lock().unwrap() = None;
            if let Err(e) = heard
                && alive.swap(false, Ordering::Relaxed)
            {
                emit(Event::Dictation { id, state: DictationState::Failed, level: None, text: None, language: None, took_ms: None, error: Some(e.to_string()), model: None, audio: None });
            }
            let _ = writer.send(Job::Finish { stopped: Instant::now() });
        });
        Ok(())
    }

    pub fn stop(&self, id: u64) {
        if let Some(g) = self.going.lock().unwrap().as_ref().filter(|g| g.id == id) {
            g.stop.cancel();
        }
    }

    /// Also one that is already being written: the host drops a text it no longer wants.
    pub fn cancel(&self, id: u64) {
        if let Some(g) = self.going.lock().unwrap().as_ref().filter(|g| g.id == id) {
            g.alive.store(false, Ordering::Relaxed);
            g.stop.cancel();
        }
    }
}

async fn listen(id: u64, stop: &CancellationToken, alive: &AtomicBool, writer: &Sender<Job>, emit: &Emit) -> anyhow::Result<()> {
    const CHUNK: usize = RATE / 25; // 40 ms
    let mut mic = AudioInput::from_mic_capture(crate::config::load().mic_device, capture::RATE, CHUNK).map_err(|e| anyhow::anyhow!("couldn't open the microphone: {e}"))?;
    let (mut loudest, mut told) = (0f32, None::<Instant>);
    let mut end = None;
    loop {
        tokio::select! {
            _ = stop.cancelled(), if end.is_none() => {
                if !alive.load(Ordering::Relaxed) {
                    break;
                }
                end = Some(tokio::time::Instant::now() + TAIL);
            }
            _ = async { tokio::time::sleep_until(end.unwrap()).await }, if end.is_some() => break,
            frame = mic.next() => {
                let Some(frame) = frame else { break };
                let audio = frame.map_err(|e| anyhow::anyhow!("the microphone stopped: {e}"))?.raw_mic.to_vec();
                loudest = loudest.max(level(&audio));
                if told.is_none_or(|t| t.elapsed() >= Duration::from_millis(80)) {
                    emit(Event::Dictation { id, state: DictationState::Listening, level: Some(loudest), text: None, language: None, took_ms: None, error: None, model: None, audio: None });
                    (loudest, told) = (0.0, Some(Instant::now()));
                }
                let _ = writer.send(Job::Audio(audio));
            }
        }
    }
    Ok(())
}

/// How loud, 0 to 1: from a quiet room (-55 dB) to someone talking close (-10 dB).
fn level(audio: &[f32]) -> f32 {
    let rms = (audio.iter().map(|x| x * x).sum::<f32>() / audio.len().max(1) as f32).sqrt();
    ((20.0 * rms.max(1e-6).log10() + 55.0) / 45.0).clamp(0.0, 1.0)
}

/// What is being dictated now, as far as it was written.
struct Draft {
    id: u64,
    vocabulary: String,
    alive: Arc<AtomicBool>,
    emit: Emit,
    audio: Vec<f32>,
    /// All of it, when the host asked for the audio (`audio_to`): `audio` is let go of as it is written.
    heard: Option<(String, Vec<f32>)>,
    text: Vec<String>,
    /// The first thing that went wrong; told at the end.
    error: Option<String>,
}

/// The thread that keeps the model and writes.
#[derive(Default)]
struct Writer {
    model: Option<String>,
    engine: Option<(String, Box<dyn crate::asr::Engine>)>,
    vad: Option<whisper_rs::WhisperVadContext>,
    /// The language of this dictation so far: a short phrase later in it keeps it. Each dictation starts without one,
    /// so the last one's can't be forced on it: Whisper told the wrong language translates into it ("Yeah" said in
    /// English came out "Sim").
    language: Option<String>,
}

impl Writer {
    fn run(mut self, jobs: Receiver<Job>) {
        let mut draft: Option<Draft> = None;
        for job in jobs {
            match job {
                Job::Model(m) => {
                    self.model = m;
                    if self.model.is_none() {
                        self.engine = None;
                    } else if let Err(e) = self.warm() {
                        eprintln!("dictation: {e}");
                    }
                }
                Job::Begin { id, vocabulary, audio_to, alive, emit } => {
                    self.language = None;
                    let heard = audio_to.map(|p| (p, vec![]));
                    draft = Some(Draft { id, vocabulary, alive, emit, audio: vec![], heard, text: vec![], error: None });
                }
                Job::Audio(a) => {
                    let Some(d) = draft.as_mut().filter(|d| d.alive.load(Ordering::Relaxed)) else { continue };
                    if let Some((_, all)) = d.heard.as_mut() {
                        all.extend_from_slice(&a);
                    }
                    d.audio.extend(a);
                    if d.audio.len() >= AHEAD && d.error.is_none() {
                        d.error = self.write(d, false).err().map(|e| e.to_string());
                    }
                }
                Job::Finish { stopped } => {
                    let Some(mut d) = draft.take() else {
                        WRITING.fetch_sub(1, Ordering::Relaxed);
                        continue;
                    };
                    if d.alive.load(Ordering::Relaxed) {
                        if d.error.is_none() {
                            d.error = self.write(&mut d, true).err().map(|e| e.to_string());
                        }
                        let state = if d.error.is_some() { DictationState::Failed } else { DictationState::Done };
                        let text = d.error.is_none().then(|| d.text.join(" "));
                        let took_ms = Some(stopped.elapsed().as_millis() as u64);
                        let model = self.engine.as_ref().filter(|_| d.error.is_none()).map(|(_, e)| e.name());
                        // The audio only goes with a text: a failed dictation has nothing to keep.
                        let audio = d.heard.take().filter(|_| d.error.is_none()).and_then(|(path, all)| match capture::write_wav(std::path::Path::new(&path), &all) {
                            Ok(()) => Some(path),
                            Err(e) => {
                                eprintln!("dictation audio not written: {e}");
                                None
                            }
                        });
                        (d.emit)(Event::Dictation { id: d.id, state, level: None, text, language: self.language.clone(), took_ms, error: d.error, model, audio });
                    }
                    WRITING.fetch_sub(1, Ordering::Relaxed);
                    ACTIVE.fetch_sub(1, Ordering::Relaxed);
                }
            }
        }
    }

    fn engine(&mut self) -> anyhow::Result<()> {
        // With no model asked for (a host that didn't `prepareDictation`), the fast one of the settings.
        let model = self.model.clone().unwrap_or_else(|| crate::config::load().asr_live);
        if self.engine.as_ref().is_none_or(|(m, _)| *m != model) {
            let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(8);
            self.engine = Some((model.clone(), crate::asr::open(&model, threads)?));
        }
        if self.vad.is_none() {
            self.vad = Some(transcribe::vad()?);
        }
        Ok(())
    }

    /// The first run of a model compiles it for this Mac, which takes seconds: on silence, now, not on the first phrase.
    fn warm(&mut self) -> anyhow::Result<()> {
        self.engine()?;
        let langs = crate::config::languages(&crate::config::load().languages);
        let (_, engine) = self.engine.as_mut().expect("just opened");
        engine.transcribe(&vec![0.0; SHORTEST], &langs[0], "").map(drop)
    }

    /// Writes what was said so far: all of it at the `end`, before it only up to the last pause.
    fn write(&mut self, d: &mut Draft, end: bool) -> anyhow::Result<()> {
        self.engine()?;
        let turns = transcribe::speech_in(self.vad.as_mut().expect("opened with the engine"), &d.audio)?;
        let (over, cut) = match (end, turns.split_last()) {
            (true, _) => (&turns[..], d.audio.len()),
            (false, Some((last, over))) => (over, last.0),
            // Nothing said yet: only the tail may be the start of something.
            (false, None) => (&turns[..], d.audio.len().saturating_sub(RATE)),
        };
        let langs = crate::config::languages(&crate::config::load().languages);
        let (_, engine) = self.engine.as_mut().expect("opened");
        for &(a, b) in over {
            if !d.alive.load(Ordering::Relaxed) {
                return Ok(());
            }
            let mut audio = d.audio[a..b].to_vec();
            audio.resize(audio.len().max(SHORTEST), 0.0);
            let lang = engine.language(&audio, &langs, self.language.as_deref().filter(|l| langs.iter().any(|x| x == l)))?;
            d.text.extend(engine.transcribe(&audio, &lang, &d.vocabulary)?.into_iter().map(|p| p.text));
            self.language = Some(lang);
        }
        d.audio.drain(..cut);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_level_goes_from_a_quiet_room_to_a_voice() {
        assert_eq!(level(&[0.0; 100]), 0.0);
        let quiet = level(&[0.004; 100]);
        let voice = level(&[0.1; 100]);
        assert!(quiet > 0.0 && quiet < 0.25 && voice > 0.6, "{quiet} {voice}");
        assert_eq!(level(&[1.0; 100]), 1.0);
    }

    #[test]
    fn a_recording_stays_quiet_a_moment_longer_than_the_dictation() {
        OUT_UNTIL.store(u64::MAX, Ordering::Relaxed);
        assert!(keeps_out());
        OUT_UNTIL.store(now_ms() + 60, Ordering::Relaxed);
        assert!(keeps_out());
        std::thread::sleep(Duration::from_millis(80));
        assert!(!keeps_out());
    }
}
