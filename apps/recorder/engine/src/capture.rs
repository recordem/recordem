// One recording: the microphone (echo-cancelled, so the call coming out of the speakers doesn't leak into it) and
// the system audio, as two 16 kHz mono WAV files. Two channels is what tells "you" from "them" in a 1:1 call, with no
// diarization model. Capture itself is Anarlog's (audio-actual): Core Audio tap + AEC.
//
// Optionally a third file, mic_hq.wav: the same microphone at 48 kHz from a capture of its own, without echo
// cancellation (which runs at 16 kHz and colours the voice). It is the person's own voice in full quality, to listen
// back to (pronunciation, pace) — with headphones it is clean; on speakers some of the call leaks in.
use anlg_audio::{CaptureChannel, CaptureConfig, CaptureEvent};
use anlg_audio_actual::AudioInput;
use anlg_device_monitor::{DeviceSwitch, DeviceSwitchMonitor};
use futures_util::StreamExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

pub const RATE: u32 = 16_000;
pub const HQ_RATE: u32 = 48_000;

pub struct Files {
    pub mic: PathBuf,
    pub system: PathBuf,
    pub mic_hq: PathBuf,
}

pub fn files(dir: &Path) -> Files {
    Files { mic: dir.join("mic.wav"), system: dir.join("system.wav"), mic_hq: dir.join("mic_hq.wav") }
}

type Writer = hound::WavWriter<std::io::BufWriter<std::fs::File>>;

fn writer(p: &Path) -> anyhow::Result<Writer> {
    writer_at(p, RATE)
}

fn writer_at(p: &Path, rate: u32) -> anyhow::Result<Writer> {
    let spec = hound::WavSpec { channels: 1, sample_rate: rate, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    Ok(hound::WavWriter::create(p, spec)?)
}

fn write(w: &mut Writer, samples: &[f32]) -> anyhow::Result<()> {
    for s in samples {
        w.write_sample((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16)?;
    }
    Ok(())
}

/// A whole clip as a 16-bit WAV file (a dictation's audio).
pub fn write_wav(p: &Path, samples: &[f32]) -> anyhow::Result<()> {
    let mut w = writer(p)?;
    write(&mut w, samples)?;
    w.finalize()?;
    Ok(())
}

/// Records until `stop` is cancelled (or the capture fails). Returns the peak level seen on each channel, so the
/// app can warn when a channel stayed silent (usually a missing macOS permission). `live`, when given, gets a copy of
/// every frame (the live transcript); it is dropped, which ends that transcript, when the recording ends. While
/// `muted` is on, the mic is written (and sent live) as silence; its peak still counts, as a check of the permission.
/// While `paused` is on, both channels are silence: the files keep the call's clock, so the names still line up.
/// `voice_hq` adds mic_hq.wav (48 kHz, no AEC); if that capture can't open, the recording goes on without it.
/// `voices` gets the system channel as it is written, for diarize.rs.
///
/// The mic and the system audio recover apart (Anarlog's capture): when one stops, the other goes on and the missing
/// time is written as silence, so both files stay on the call's clock. On top of that, with no `mic_device` chosen
/// the mic follows the macOS default when it changes mid-call (a headset put on, a pick in Meet), and a mic that
/// hands over nothing but exact zeros — a device gone away under the stream, never a quiet room — is opened again a
/// few times, slower each time. Only the mic restarts; the call's audio never stops.
pub async fn record(dir: &Path, mic_device: Option<String>, voice_hq: bool, stop: CancellationToken, live: Option<std::sync::mpsc::Sender<crate::live::Frame>>, voices: std::sync::mpsc::Sender<Arc<[f32]>>, muted: Arc<AtomicBool>, paused: Arc<AtomicBool>) -> anyhow::Result<(f32, f32)> {
    std::fs::create_dir_all(dir)?;
    let f = files(dir);
    let mut mic = writer(&f.mic)?;
    let mut system = writer(&f.system)?;
    let mut hq_file = if voice_hq { Some(writer_at(&f.mic_hq, HQ_RATE)?) } else { None };
    let open_hq = || {
        AudioInput::from_mic_capture(mic_device.clone(), HQ_RATE, (HQ_RATE / 10) as usize)
            .map_err(|e| eprintln!("high-quality voice track unavailable: {e}"))
            .ok()
    };
    let mut hq = hq_file.as_ref().and_then(|_| open_hq());
    let mut stream = AudioInput::from_mic_and_speaker(CaptureConfig {
        sample_rate: RATE,
        chunk_size: (RATE / 10) as usize,
        mic_device: mic_device.clone(),
        enable_aec: true,
    })
    .map_err(|e| anyhow::anyhow!("couldn't open the audio: {e}"))?;
    let started = Instant::now();
    let mut written_hq = 0u64;
    let (switch_tx, switches) = std::sync::mpsc::channel();
    let _monitor = mic_device.is_none().then(|| DeviceSwitchMonitor::spawn_debounced(switch_tx));
    // The macOS default mic when the mic channel last opened (after any Bluetooth handoff it caused): a switch to the
    // same one is our own doing, not the person's.
    let mut opened_on = anlg_audio_device::default_input_device_name();
    let mut tick = tokio::time::interval(Duration::from_millis(500));
    let mut saved = Instant::now();
    let (mut zeros, mut retries, mut retry_at) = (Duration::ZERO, 0u32, None::<Instant>);
    let mut deaf = Deaf::default();
    let (mut peak_mic, mut peak_sys) = (0f32, 0f32);
    loop {
        tokio::select! {
            _ = stop.cancelled() => break,
            event = stream.next_event() => match event {
                Some(Ok(CaptureEvent::Frame(fr))) => {
                    if fr.raw_mic.iter().all(|x| *x == 0.0) {
                        zeros += Duration::from_secs_f64(fr.raw_mic.len() as f64 / RATE as f64);
                    } else {
                        (zeros, retries, retry_at) = (Duration::ZERO, 0, None);
                    }
                    let mut m = fr.preferred_mic();
                    let mine = m.iter().fold(0f32, |a, x| a.max(x.abs()));
                    peak_mic = peak_mic.max(mine);
                    // What is dictated into another app meanwhile isn't said to the call: silence, as if muted.
                    let quiet = muted.load(Ordering::Relaxed) || crate::dictation::keeps_out();
                    if mine > 0.05 && !quiet {
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
                        crate::participants::ME_AUDIBLE_AT.store(now, Ordering::Relaxed);
                    }
                    let pause = paused.load(Ordering::Relaxed);
                    if quiet || pause {
                        m = vec![0.0; m.len()].into();
                    }
                    let loud = fr.raw_speaker.iter().fold(0f32, |a, x| a.max(x.abs()));
                    peak_sys = peak_sys.max(loud);
                    if loud > 0.02 {
                        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
                        crate::participants::REMOTE_AUDIBLE_AT.store(now, Ordering::Relaxed);
                    }
                    if deaf.frame(Duration::from_secs_f64(fr.raw_speaker.len() as f64 / RATE as f64), loud > 0.0, crate::participants::they_speak()) {
                        eprintln!("system audio: reopening (it only gives zeros)");
                        stream.update_output(true);
                    }
                    let speaker: Arc<[f32]> = if pause { vec![0.0; fr.raw_speaker.len()].into() } else { fr.raw_speaker.clone() };
                    write(&mut mic, &m)?;
                    write(&mut system, &speaker)?;
                    if let Some(tx) = &live {
                        let _ = tx.send(crate::live::Frame { mic: m.to_vec(), system: speaker.to_vec() });
                    }
                    let _ = voices.send(speaker);
                }
                // Both channels down at once: silence for the time they were gone.
                Some(Ok(CaptureEvent::Gap(fr))) => {
                    write(&mut mic, &fr.raw_mic)?;
                    write(&mut system, &fr.raw_speaker)?;
                    if let Some(tx) = &live {
                        let _ = tx.send(crate::live::Frame { mic: fr.raw_mic.to_vec(), system: fr.raw_speaker.to_vec() });
                    }
                    let _ = voices.send(fr.raw_speaker.clone());
                }
                Some(Ok(CaptureEvent::ChannelReady { channel, device })) => {
                    eprintln!("capture: {channel:?} ready on {}", device.as_deref().unwrap_or("the default device"));
                    if channel == CaptureChannel::Mic {
                        opened_on = anlg_audio_device::default_input_device_name();
                    }
                }
                Some(Ok(CaptureEvent::ChannelFailed { channel, error })) => eprintln!("capture: {channel:?} stopped ({error}), retrying"),
                Some(Err(e)) => anyhow::bail!("the capture stopped: {e}"),
                None => break,
            },
            frame = async { match hq.as_mut() { Some(s) => s.next().await, None => std::future::pending().await } } => match (frame, hq_file.as_mut()) {
                (Some(Ok(fr)), Some(w)) => {
                    if muted.load(Ordering::Relaxed) || paused.load(Ordering::Relaxed) || crate::dictation::keeps_out() {
                        write(w, &vec![0.0; fr.raw_mic.len()])?;
                    } else {
                        write(w, &fr.raw_mic)?;
                    }
                    written_hq += fr.raw_mic.len() as u64;
                }
                // The high-quality track is a bonus: when its capture fails, it stops and the recording goes on.
                (Some(Err(e)), _) => { eprintln!("high-quality voice track stopped: {e}"); hq = None; }
                _ => hq = None,
            },
            _ = tick.tick() => {
                if saved.elapsed() >= SAVE_EVERY {
                    saved = Instant::now();
                    for w in [Some(&mut mic), Some(&mut system), hq_file.as_mut()].into_iter().flatten() {
                        w.flush()?;
                    }
                }
                let switched = switches.try_iter().any(|s| matches!(s, DeviceSwitch::DefaultInputChanged))
                    && anlg_audio_device::default_input_device_name() != opened_on;
                let dead = zeros >= DEAD_MIC && retry_at.is_none_or(|t| Instant::now() >= t) && retries < 4;
                if !switched && !dead {
                    continue;
                }
                eprintln!("mic: reopening ({})", if switched { "the default mic changed" } else { "it only gives zeros" });
                if dead {
                    retries += 1;
                    retry_at = Some(Instant::now() + DEAD_MIC * 3u32.pow(retries));
                }
                zeros = Duration::ZERO;
                stream.retry(mic_device.clone(), true);
                // The 48 kHz track is a capture of its own: closed first (it holds the device), opened again, and the
                // time in between written as silence.
                if let Some(w) = hq_file.as_mut() {
                    drop(hq.take());
                    hq = open_hq();
                    let due = (started.elapsed().as_secs_f64() * HQ_RATE as f64) as u64;
                    if let Some(n) = due.checked_sub(written_hq).filter(|n| *n > 0) {
                        write(w, &vec![0.0; n as usize])?;
                        written_hq += n;
                    }
                }
            }
        }
    }
    mic.finalize()?;
    system.finalize()?;
    if let Some(w) = hq_file {
        w.finalize()?;
    }
    Ok((peak_mic, peak_sys))
}

/// How often the files are made whole on the disk: what a crash, or the battery running out, can take from a recording.
pub const SAVE_EVERY: Duration = Duration::from_secs(5);

/// How much of a recording is in its files (0 when they can't be read).
pub fn length(dir: &Path) -> Duration {
    let f = files(dir);
    let seconds = |p: &Path| hound::WavReader::open(p).map_or(0.0, |r| r.duration() as f64 / r.spec().sample_rate as f64);
    Duration::from_secs_f64(seconds(&f.mic).max(seconds(&f.system)))
}

/// Whether the capture of the system audio went deaf to the call: macOS's tap can stop hearing the browser and go on
/// hearing every other app, with no error (a real Meet, 2026-12-21: the other side was lost from there on). Only exact
/// zeros count. With someone shown speaking, a few seconds of them are enough; without, it may just be quiet, so it takes
/// longer. Each time it didn't help, the next waits twice as long.
#[derive(Default)]
struct Deaf {
    silent: Duration,
    spoken: Duration,
    tries: u32,
}

impl Deaf {
    const SPOKEN: Duration = Duration::from_secs(3);
    const SILENT: Duration = Duration::from_secs(30);

    /// `took` more of audio, with a `sound` in it or not, while someone else was shown `speaking` or not: open it again?
    fn frame(&mut self, took: Duration, sound: bool, speaking: bool) -> bool {
        if sound {
            *self = Deaf::default();
            return false;
        }
        self.silent += took;
        if speaking {
            self.spoken += took;
        }
        let times = 2u32.pow(self.tries);
        if self.spoken < Self::SPOKEN * times && self.silent < Self::SILENT * times {
            return false;
        }
        *self = Deaf { tries: (self.tries + 1).min(4), ..Deaf::default() };
        true
    }
}

/// How long a mic may give only exact zeros before it is opened again.
const DEAD_MIC: Duration = Duration::from_secs(3);

pub fn read(p: &Path) -> anyhow::Result<Vec<f32>> {
    let mut r = hound::WavReader::open(p)?;
    Ok(r.samples::<i16>().map(|s| s.map(|v| v as f32 / i16::MAX as f32)).collect::<Result<_, _>>()?)
}

/// Both channels mixed to one track, encoded as AAC with macOS's own encoder: what the portal plays. With the
/// high-quality voice track, the mix is made at 48 kHz from it (the other side, captured at 16 kHz, upsampled), 64 kbps,
/// ~29 MB per hour of speech (less with pauses): your voice sounds like you. Without it, the 16 kHz channels at 32 kbps
/// (~14 MB per hour). Made once; the mix WAV in between is removed. Whisper never reads this file, only the 16 kHz WAVs.
/// The bitrates were measured (PESQ, wideband, against the WAV): 64 kbps keeps 4.2–4.5 of 4.6, 48 kbps drops to 3.4–3.9;
/// HE-AAC scores worse at any rate on speech.
pub fn call_m4a(dir: &Path) -> anyhow::Result<PathBuf> {
    let out = dir.join("call.m4a");
    if out.exists() {
        return Ok(out);
    }
    let f = files(dir);
    let hq = has_audio(&f.mic_hq);
    let (mic, rate, format, bitrate) = if hq { (&f.mic_hq, HQ_RATE, "aac@48000", "64000") } else { (&f.mic, RATE, "aac", "32000") };
    let mix = dir.join("mix.wav");
    // Sample by sample: an hour at 48 kHz doesn't fit well in memory.
    let mut w = writer_at(&mix, rate)?;
    for s in mixed(samples(mic)?, samples(&f.system)?, (rate / RATE) as usize) {
        write(&mut w, &[s])?;
    }
    w.finalize()?;
    let made = aac(&mix, &out, format, bitrate);
    let _ = std::fs::remove_file(&mix);
    made?;
    Ok(out)
}

/// The high-quality voice track (mic_hq.wav) as AAC at 48 kHz, 80 kbps (.m4a, ~38 MB per hour of speech): PESQ 4.53–4.56
/// against 4.61 at 128 kbps, which cost half as much again. None when this recording has none. Made once.
pub fn voice_m4a(dir: &Path) -> anyhow::Result<Option<PathBuf>> {
    let (src, out) = (files(dir).mic_hq, dir.join("voice.m4a"));
    if !out.exists() {
        if !has_audio(&src) {
            return Ok(None);
        }
        aac(&src, &out, "aac@48000", "80000")?;
    }
    Ok(Some(out))
}

/// More than a WAV's header.
fn has_audio(p: &Path) -> bool {
    std::fs::metadata(p).is_ok_and(|m| m.len() > 44)
}

/// A WAV as AAC (.m4a), by macOS's own encoder. `out` is there only once it is whole: cut short, it is made again.
fn aac(src: &Path, out: &Path, format: &str, bitrate: &str) -> anyhow::Result<()> {
    let part = out.with_extension("part");
    let st = std::process::Command::new("/usr/bin/afconvert").args(["-f", "m4af", "-d", format, "-b", bitrate]).arg(src).arg(&part).status()?;
    anyhow::ensure!(st.success(), "afconvert failed ({st})");
    std::fs::rename(part, out)?;
    Ok(())
}

/// A 16-bit WAV's samples, read as they are asked for; one that can't be read ends it.
fn samples(p: &Path) -> anyhow::Result<impl Iterator<Item = f32>> {
    Ok(hound::WavReader::open(p)?.into_samples::<i16>().map_while(Result::ok).map(|s| s as f32 / i16::MAX as f32))
}

/// Both sides added up, as long as the longer one. `times`: how many of the mic's samples each one of the other side lasts;
/// between two of them a straight line is enough, it carries nothing above 8 kHz anyway.
fn mixed(mut mic: impl Iterator<Item = f32>, system: impl Iterator<Item = f32>, times: usize) -> impl Iterator<Item = f32> {
    let mut system = system.fuse().peekable();
    let (mut step, mut from) = (0, None);
    let mut other = move || {
        if step == 0 {
            from = system.next();
        }
        let a: f32 = from?;
        let b = system.peek().copied().unwrap_or(a);
        let s = a + (b - a) * step as f32 / times as f32;
        step = (step + 1) % times;
        Some(s)
    };
    std::iter::from_fn(move || match (mic.next(), other()) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
    })
}

pub fn mics() -> Vec<String> {
    AudioInput::list_mic_devices()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Seconds until the capture is opened again, from `d`, with nothing but zeros.
    fn wait(d: &mut Deaf, speaking: bool) -> u32 {
        (1..10_000).find(|_| d.frame(Duration::from_millis(100), false, speaking)).unwrap() / 10
    }

    #[test]
    fn both_sides_are_mixed_to_the_end_of_the_longer() {
        let mix = |mic: &[f32], system: &[f32], times| mixed(mic.to_vec().into_iter(), system.to_vec().into_iter(), times).collect::<Vec<_>>();
        assert_eq!(mix(&[1.0, 1.0, 1.0], &[2.0], 1), [3.0, 1.0, 1.0]);
        assert_eq!(mix(&[1.0], &[0.0, 4.0], 2), [1.0, 2.0, 4.0, 4.0]);
    }

    /// What is on the disk between two saves is a whole file: the app may die at any moment.
    #[test]
    fn a_recording_cut_short_is_read_up_to_the_last_save() {
        let dir = std::env::temp_dir().join(format!("recordem-cut-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut w = writer(&files(&dir).system).unwrap();
        write(&mut w, &vec![0.5; 3 * RATE as usize]).unwrap();
        w.flush().unwrap();
        write(&mut w, &vec![0.5; RATE as usize]).unwrap();
        std::mem::forget(w); // no goodbye
        assert_eq!(length(&dir), Duration::from_secs(3));
        assert_eq!(read(&files(&dir).system).unwrap().len(), 3 * RATE as usize);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_deaf_capture_is_opened_again() {
        let mut d = Deaf::default();
        assert_eq!([wait(&mut d, true), wait(&mut d, true), wait(&mut d, true)], [3, 6, 12]);
        assert!(!d.frame(Duration::from_millis(100), true, true)); // heard: it starts over
        assert_eq!([wait(&mut d, false), wait(&mut d, false)], [30, 60]);
    }
}
