// A meeting: its recording's notes and transcript with names on the voices, a player where a line's time seeks to it,
// and, while the call goes on, the transcript growing live over the event stream.
import { RecordemError, type Citation, type MeetingDetail, type Notes, type Participants, type Recording, type Segment, type SpeakerName, type Transcript } from "@recordem/sdk";
import { Icon, Timeline, voices, type Track } from "@recordem/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { MeetingChat, placeOf } from "./Chat";
import { useCanAsk } from "./chats";
import { subject } from "./auth";
import { callApp, clock, linesClass, duration, isVoice, meetingName, speakerName, voiceOf } from "./format";
import { Frame, Loading } from "./Frame";
import { useT } from "./i18n";
import { NotesSoon, NotesView, notesText, type Owner } from "./NotesView";
import { list, navigate } from "./router";
import { ShareDialog } from "./Share";
import { waiting } from "./wait";

/** What a search result asked for: its recording, and the moment in it. */
const wanted = () => { const q = new URLSearchParams(location.search); return { recording: q.get("r"), at: q.has("t") ? Number(q.get("t")) : null }; };

export function MeetingPage({ id }: { id: string }) {
  const tr = useT(), { t } = tr;
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(() => wanted().recording);
  const [renaming, setRenaming] = useState(false);
  const [details, setDetails] = useState(false);
  const closeDetails = useCallback(() => setDetails(false), []);
  const [notes, setNotes] = useState<string | null>(null);   // as text, once there are any: what Copy notes copies
  const [sharing, setSharing] = useState(false);
  // The conversation beside it: open where there is room, until it is closed; then closed for the next meetings too.
  const canAsk = useCanAsk();
  const [asking, setAsking] = useState(() => matchMedia("(min-width: 1100px)").matches && localStorage.getItem("recordem.ask") !== "closed");
  const opened = useRef(false);   // by hand, just now: ready to type
  const showAsk = useCallback((on: boolean) => { opened.current = on; setAsking(on); localStorage.setItem("recordem.ask", on ? "open" : "closed"); }, []);
  const closeAsk = useCallback(() => showAsk(false), [showAsk]);
  const [jump, setJump] = useState<{ at: number } | null>(null);   // a new object each time: the same line can be asked for again

  const load = useCallback(async () => {
    await api.meetings.get(id).then(setMeeting, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // A recording linked to the wrong meeting becomes a meeting of its own; the page follows it.
  const split = async (recordingId: string) => {
    await api.recordings.move(recordingId, { meeting_id: null }).then((r) => navigate(`/m/${r.meeting_id}`), (e: Error) => setError(e.message));
  };

  const removeRecording = async (recordingId: string) => {
    if (!confirm(t("delete_recording_ask"))) return;
    await api.recordings.delete(recordingId).then(() => { setPick(null); void load(); }, (e: Error) => setError(e.message));
  };
  const removeMeeting = async () => {
    if (!confirm(t("delete_meeting_ask"))) return;
    await api.meetings.delete(id).then(() => navigate(list()), (e: Error) => setError(e.message));
  };

  useEffect(() => {
    if (meeting) document.title = `${meetingName(tr, meeting)} · Recordem`;
    return () => { document.title = "Recordem"; };
  }, [meeting, tr]);

  if (error) return <Frame><p className="notice error">{error}</p></Frame>;
  if (!meeting) return <Frame><Loading /></Frame>;
  const rec = meeting.recordings.find((r) => r.id === pick) ?? meeting.recordings.at(-1);

  const live = !!rec && !rec.ended_at;
  const panel = !!canAsk && asking && !!rec && rec.transcript !== "none";
  const onCite = (c: Citation) => {
    if (matchMedia("(max-width: 900px)").matches) setAsking(false);
    if (c.meeting.id !== id) return navigate(placeOf(c));
    setPick(c.recording_id);
    if (c.start_ms !== null) setJump({ at: c.start_ms });
    else scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <Frame>
      <div className={panel ? "beside" : undefined}>
      <main className="meeting">
        <div className="meeting-head">
          <div>
            <Title meeting={meeting} editing={renaming} setEditing={setRenaming} onSaved={(m) => setMeeting({ ...meeting, ...m })} />
            <p>{[tr.day(meeting.starts_at), tr.time(meeting.starts_at), duration(meeting.starts_at, meeting.ends_at), callApp(meeting.call_key)].filter(Boolean).join(", ")}</p>
          </div>
          <div className="acts">
            {canAsk && !panel && rec && rec.transcript !== "none" && <button className="btn" onClick={() => showAsk(true)}><Icon name="spark" />{t("ask")}</button>}
            {notes && <CopyButton text={notes} label={t("copy_notes")} />}
            {rec?.owner === subject() && <button className="btn btn-primary" onClick={() => setSharing(true)}><Icon name="share" />{t("share")}</button>}
            <Menu label={t("meeting_actions")}>
              {(close) => (
                <>
                  <button role="menuitem" onClick={() => { close(); setRenaming(true); }}>{t("rename")}</button>
                  {rec && <button role="menuitem" onClick={() => { close(); setDetails(true); }}>{t("details")}</button>}
                  {meeting.recordings.length > 1 && rec && (
                    <>
                      <hr />
                      <p className="menu-label">{t("recording_at", { time: tr.time(rec.started_at) })}</p>
                      <button role="menuitem" onClick={() => { close(); void split(rec.id); }}>{t("move_out")}</button>
                      <button role="menuitem" onClick={() => { close(); void removeRecording(rec.id); }}>{t("delete_recording")}</button>
                    </>
                  )}
                  <hr />
                  <button role="menuitem" onClick={() => { close(); void removeMeeting(); }}>{t("delete_meeting")}</button>
                </>
              )}
            </Menu>
          </div>
        </div>
        {meeting.recordings.length > 1 && rec && (
          <div className="segmented" role="tablist" aria-label={t("recordings")}>
            {meeting.recordings.map((r) => (
              <button key={r.id} role="tab" aria-selected={r.id === rec.id} onClick={() => setPick(r.id)}>{tr.time(r.started_at)}</button>
            ))}
          </div>
        )}
        {rec
          ? <RecordingView key={rec.id} rec={rec} title={meetingName(tr, meeting)} onChange={load} onNotes={setNotes} jump={jump} details={details} onCloseDetails={closeDetails} />
          : <p className="t2">{t("no_recording")}</p>}
        {sharing && rec && <ShareDialog recording={rec.id} ready={!!notes} onClose={() => setSharing(false)} />}
      </main>
      {panel && <MeetingChat meeting={id} live={live} focus={opened.current} onCite={onCite} onClose={closeAsk} />}
      </div>
    </Frame>
  );
}

/** Says it copied only when it did. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useT();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = () => navigator.clipboard.writeText(text).then(() => setState("done"), () => setState("failed"));
  useEffect(() => { if (state === "idle") return; const x = setTimeout(() => setState("idle"), 2500); return () => clearTimeout(x); }, [state]);
  return (
    <button className="btn" onClick={copy} title={state === "failed" ? t("copy_failed") : undefined}>
      <Icon name={state === "done" ? "check" : state === "failed" ? "alert" : "copy"} />{state === "done" ? t("copied") : label}
    </button>
  );
}

/** Closes a popup on a click outside `box` or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open, close]);
  return box;
}

/** A "⋯" button and the menu it opens; closes on a choice, a click outside or Escape. */
function Menu({ label, children }: { label: string; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, useCallback(() => setOpen(false), []));
  return (
    <div className="menu" ref={box}>
      <button className="btn btn-icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="more" /></button>
      {open && <div className="menu-pop" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** The title, edited in place: click it (or "Rename"), type, Enter (or leave the field) saves, Escape cancels. */
function Title({ meeting, editing, setEditing, onSaved }: {
  meeting: MeetingDetail; editing: boolean; setEditing: (on: boolean) => void; onSaved: (m: Partial<MeetingDetail>) => void;
}) {
  const tr = useT();
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string) => {
    setEditing(false);
    const title = value.trim() || null;
    if (title === meeting.title) return;
    await api.meetings.update(meeting.id, { title }).then((m) => { setError(null); onSaved({ title: m.title }); }, (e: Error) => setError(e.message));
  };
  if (editing) {
    return (
      <input className="title-input" autoFocus defaultValue={meeting.title ?? ""} placeholder={tr.t("untitled")} aria-label={tr.t("rename")} maxLength={200}
        onBlur={(e) => save(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setEditing(false); }} />
    );
  }
  return (
    <>
      <h1 className="title" title={tr.t("rename")} onClick={() => setEditing(true)}>{meetingName(tr, meeting)}</h1>
      {error && <p className="hint warn error">{error}</p>}
    </>
  );
}

function RecordingView({ rec, title, onChange, onNotes, jump, details, onCloseDetails }: {
  rec: Recording; title: string; onChange: () => void; onNotes: (text: string | null) => void; jump: { at: number } | null; details: boolean; onCloseDetails: () => void;
}) {
  const tr = useT(), { t: say } = tr;
  const [t, setT] = useState<Transcript | null>(null);
  const [missing, setMissing] = useState(false);
  const [notes, setNotes] = useState<Notes | null | undefined>(undefined);   // undefined: not known yet
  // The whole call by default; tracks can arrive after the page opened (the upload follows the transcript).
  const [chosen, setTrack] = useState<"mix" | "mic_hq" | null>(null);
  const track = chosen ?? (rec.tracks.some((x) => x.kind === "mix") ? "mix" : rec.tracks[0]?.kind ?? null);
  const [src, setSrc] = useState<string | null>(null);
  const [at, setAt] = useState(0);            // the player, ms
  const [played, setPlayed] = useState(false);   // it was used: a line is the current one only then
  const [playing, setPlaying] = useState(false);
  const [length, setLength] = useState(0);    // of the audio, ms
  const [person, setPerson] = useState<string | null>(null);   // only what this voice said
  const [stopping, setStopping] = useState(false);
  const [people, setPeople] = useState<Participants | null>(rec.participants ?? null);
  const audio = useRef<HTMLAudioElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const live = !rec.ended_at;
  const draft = live || rec.transcript === "live";

  // Lines that arrive while it is being read may not be in the answer: it is read again.
  const arrived = useRef(0);
  const loadTranscript = useCallback(async (): Promise<void> => {
    const before = arrived.current;
    await api.recordings.getTranscript(rec.id).then((t) => { if (arrived.current !== before) return loadTranscript(); setT(t); setMissing(false); },
      (e) => { if (e instanceof RecordemError && e.status === 404) setMissing(true); });
  }, [rec.id]);
  useEffect(() => { void loadTranscript(); }, [loadTranscript]);

  // Written after the call, when the server has a language model; not found until then.
  const loadNotes = useCallback(async () => {
    setNotes(await api.recordings.getNotes(rec.id).catch(() => null));
  }, [rec.id]);
  useEffect(() => { void loadNotes(); }, [loadNotes]);

  useEffect(() => {
    if (!track) return;
    let wanted = true;
    void api.recordings.getTrackUrl(rec.id, track).then((u) => {
      if (!wanted) return;
      const a = audio.current;
      if (a) resume.current ??= { at: a.currentTime, playing: !a.paused };
      setSrc(u.url);
    }, () => {});
    return () => { wanted = false; };
  }, [rec.id, track]);
  // Another track goes on from the same moment.
  const resume = useRef<{ at: number; playing: boolean } | null>(null);
  const onLoaded = () => {
    const a = audio.current, r = resume.current;
    resume.current = null;
    if (a && r) { a.currentTime = r.at; if (r.playing) void a.play(); }
  };

  // Live: segments arrive in batches from index `from`; the final transcript and the audio replace the draft. After
  // the call too: a voice named in another tab shows up here.
  useEffect(() => {
    const ctl = new AbortController();
    void api.stream({
      recordingId: rec.id, signal: ctl.signal, onOpen: () => { void loadTranscript(); void loadNotes(); onChange(); },   // what came while it was away
      onEvent: (e) => {
        if (e.type === "transcript.live") {
          const { from, segments } = e.data as { from: number; segments: Segment[] };
          arrived.current++;
          setT((cur) => ({ recording_id: rec.id, status: "live", language: cur?.language ?? null, model: cur?.model ?? null,
            segments: [...(cur?.segments ?? []).slice(0, from), ...segments], speakers: cur?.speakers ?? [] }));
          setMissing(false);
        }
        if (e.type === "participants.updated") setPeople(e.data as Participants);
        if (e.type === "transcript.speakers") {
          const { speakers } = e.data as { speakers: Transcript["speakers"] };
          setT((cur) => cur && { ...cur, speakers });
          void loadNotes();   // action items say who took them
        }
        if (e.type === "transcript.final" || e.type === "recording.ended" || e.type === "track.ready") { void loadTranscript(); onChange(); }
        if (e.type === "notes.ready") void loadNotes();
      },
    });
    return () => ctl.abort();
  }, [rec.id, loadTranscript, loadNotes, onChange]);

  // New lines stay in view, unless the person scrolled up to read; back at the end, they do again.
  const follow = useRef(true);
  useEffect(() => {
    let last = scrollY;
    const on = () => {
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 100) follow.current = true;
      else if (scrollY < last) follow.current = false;
      last = scrollY;
    };
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  // Once it ends, what comes next is said at the top.
  const was = useRef(live);
  useEffect(() => { if (was.current && !live && follow.current) scrollTo({ top: 0, behavior: "smooth" }); was.current = live; }, [live]);
  useEffect(() => { if (live && follow.current) bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [live, t?.segments.length]);

  const segs = t?.segments ?? [];
  const names = t?.speakers ?? [];
  const now = played ? segs.findLastIndex((s) => s.start_ms <= at) : -1;
  const seek = (ms: number) => {
    setAt(ms); setPlayed(true);
    const a = audio.current;
    if (a) { a.currentTime = ms / 1000; void a.play().catch(() => {}); }
  };
  const toggle = () => { const a = audio.current; if (!a) return; if (a.paused) { setPlayed(true); void a.play().catch(() => {}); } else a.pause(); };
  // The moment a search result, or an answer, is about: on screen, not played.
  const sought = useRef(wanted().recording === rec.id ? wanted().at : null);
  const jumped = useRef<typeof jump>(null);
  useEffect(() => {
    if (jump && jump !== jumped.current) { jumped.current = jump; sought.current = jump.at; setPerson(null); follow.current = false; }
    if (sought.current === null || !segs.length) return;
    const ms = sought.current, i = segs.findLastIndex((s) => s.start_ms <= ms);
    sought.current = null;
    setAt(ms); setPlayed(true);
    // The audio may come after the text: it starts from there when it does.
    if (audio.current) audio.current.currentTime = ms / 1000; else resume.current = { at: ms / 1000, playing: false };
    requestAnimationFrame(() => document.querySelector(`[data-line="${i}"]`)?.scrollIntoView({ block: "center" }));
  }, [segs, jump]);
  const stop = async () => { setStopping(true); await api.recordings.stop(rec.id).catch(() => setStopping(false)); };
  // A voice of the other side gets a name by hand; null takes it back to "Speaker N".
  const rename = async (label: string, name: string | null) => {
    setT(await api.recordings.nameSpeaker(rec.id, { label, name }));
  };
  const me = names.find((n) => n.label === "mic")?.name;

  // Each voice: its name, its color (yours is always the first), when it spoke. The ones who spoke most come first.
  const tracks = useMemo<Track[]>(() => {
    const by = new Map<string, Segment[]>();
    for (const s of segs) by.set(voiceOf(s), [...(by.get(voiceOf(s)) ?? []), s]);
    const color = voices([...by.keys()], "mic");
    const spoke = (ss: Segment[]) => ss.reduce((n, s) => n + s.end_ms - s.start_ms, 0);
    return [...by].sort(([, a], [, b]) => spoke(b) - spoke(a)).map(([key, ss]) =>
      ({ key, name: speakerName(say, ss[0]!, segs, names), voice: color.get(key)!, spans: ss.map((s) => ({ start: s.start_ms, end: s.end_ms })) }));
  }, [segs, names, say]);
  const color = (s: Segment) => tracks.find((x) => x.key === voiceOf(s))?.voice ?? "";
  const total = Math.max(length, segs.at(-1)?.end_ms ?? 0, 1);
  // Listed by the call app and without a line, once every voice has a name: until then, one of those may be theirs.
  const known = segs.length > 0 && segs.every((s) => (s.channel === "mic" ? me : names.some((n) => n.label === s.speaker)));
  const silent = known ? rec.attendees.filter((a) => a !== me && !names.some((n) => n.name === a)) : [];
  const owner: Owner = (o) => (isVoice(o) ? speakerName(say, o === "mic" ? { channel: "mic" } : { channel: "system", speaker: o }, segs, names) : o);

  const copied = notes && !draft ? notesText(say, title, notes, owner) : null;
  useEffect(() => { onNotes(copied); return () => onNotes(null); }, [copied, onNotes]);
  // Without a language model on the server there are no notes to wait for, only the text.
  const writes = useCanAsk() !== false;
  const [clockNow, setClockNow] = useState(Date.now);
  const next = waiting(rec, clockNow);
  const wait = next?.step === "notes" && (!writes || notes !== null) ? null : next;
  useEffect(() => {
    if (!wait) return;
    const timer = setInterval(() => setClockNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, [!wait]);

  return (
    <>
      {live && (
        <div className="live-bar">
          <span className="badge badge-rec"><span className="dot live" />{say("recording")}</span>
          <span className="t2 sm grow">{say("draft")}</span>
          <button className="btn btn-sm" disabled={stopping} onClick={stop}>{stopping ? say("stop_asked") : say("stop_recording")}</button>
          {people && people.people.length > 0 && <InCall p={people} />}
        </div>
      )}
      {wait && (wait.step === "text" && wait.late
        ? <div className="notice" role="status"><span className="body"><b>{say("wait_late")}</b><span>{say("wait_late_sub")}</span></span></div>
        : <p className="wait" role="status"><span className="spin" />{wait.step === "notes" ? say("wait_notes") : wait.minutes > 1 ? say(writes ? "wait_text" : "wait_text_only", { n: wait.minutes }) : say("wait_text_soon")}</p>)}
      {wait && writes && <NotesSoon t={say} />}
      {notes && <NotesView t={say} notes={notes} owner={owner} />}
      {/* Without a transcript there is no timeline to play from: the browser's own controls. */}
      {src && <audio ref={audio} src={src} preload="metadata" controls={draft || !tracks.length} onTimeUpdate={(e) => { if (played) setAt(e.currentTarget.currentTime * 1000); }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration * 1000); onLoaded(); }} />}
      {!draft && tracks.length > 0 && (
        <Timeline t={say} tracks={tracks} total={total} at={src ? at : undefined} picked={person} onSeek={src ? seek : undefined}
          onPick={(k) => setPerson((p) => (p === k ? null : k))}
          head={src && (
            <>
              <button className="btn btn-primary btn-sm" onClick={toggle}><Icon name={playing ? "pause" : "play"} />{say(playing ? "pause" : "play")}</button>
              <span className="t2 sm grow hintline">{say("timeline_hint")}</span>
              {rec.tracks.length > 1 && (
                <select className="select" value={track ?? ""} onChange={(e) => setTrack(e.target.value as "mix" | "mic_hq")} aria-label={say("audio_track")}>
                  {rec.tracks.map((x) => <option key={x.kind} value={x.kind}>{say(x.kind === "mix" ? "track_mix" : "track_mine")}</option>)}
                </select>
              )}
              <span className="t2 sm">{clock(at)} / {clock(total)}</span>
            </>
          )} />
      )}
      {!draft && silent.length > 0 && <p className="t2 sm silent">{say("silent", { names: tr.names(silent) })}</p>}
      {details && <Details rec={rec} t={t} notes={notes ?? null} onClose={onCloseDetails} />}
      {missing && !draft && !wait && <p className="t2">{say("no_transcript")}</p>}
      {person && <p className="only"><span className="t2 sm">{say("only_person", { name: tracks.find((x) => x.key === person)?.name ?? "" })}</span><button className="link sm" onClick={() => setPerson(null)}>{say("show_all")}</button></p>}
      {!live && draft && segs.length > 0 && <div className="draft-head"><h2>{say("transcript")}</h2><span className="badge">{say("draft_badge")}</span></div>}
      <ol className={`${linesClass(segs)} transcript${!live && draft ? " draft" : ""}`}>
        {turns(segs.map((s, i) => ({ s, i })).filter(({ s }) => !person || voiceOf(s) === person), (s) => speakerName(say, s, segs, names)).map(({ s, i, who, same, asides }) => {
          const nameable = s.channel === "system" && !!s.speaker && !draft;
          return (
            <li key={i} data-line={i} className={`line ${color(s)}${i === now || asides.some((a) => a.i === now) ? " is-now" : ""}${same ? " cont" : ""}`}>
              {!same && (nameable
                ? <NamePicker who={who} named={names.find((n) => n.label === s.speaker)} people={rec.attendees.filter((a) => a !== me)}
                    taken={names.filter((n) => n.label !== s.speaker).map((n) => n.name)} onPick={(name) => rename(s.speaker!, name)} />
                : <span className="who">{who}</span>)}
              <button className="at" onClick={() => seek(s.start_ms)} disabled={!src} title={say("play_from", { time: clock(s.start_ms) })}>{clock(s.start_ms)}</button>
              <p>{s.text}{asides.map((a) => <span key={a.i} data-line={a.i} className="aside"> {a.who}: {a.s.text}</span>)}</p>
            </li>
          );
        })}
      </ol>
      <div ref={bottom} />
    </>
  );
}

type Row = { s: Segment; i: number; who: string; same: boolean; asides: { s: Segment; i: number; who: string }[] };

/** The transcript as turns. A short "yeah" or "mm-hmm" from someone else while one person is talking goes along with
 * that person's line instead of cutting their turn in three. */
function turns(lines: { s: Segment; i: number }[], name: (s: Segment) => string): Row[] {
  const segs = lines.map((l) => l.s);
  const who = segs.map(name);
  const short = (s: Segment) => s.end_ms - s.start_ms <= 2_000 && s.text.trim().split(/\s+/).length <= 4;
  const rows: Row[] = [];
  lines.forEach(({ s, i: line }, i) => {
    const last = rows.at(-1);
    if (last && who[i] !== last.who && short(s)) {
      const next = segs.findIndex((x, j) => j > i && !(who[j] !== last.who && short(x)));
      if (next !== -1 && who[next] === last.who) { last.asides.push({ s, i: line, who: who[i]! }); return; }
    }
    rows.push({ s, i: line, who: who[i]!, same: last?.who === who[i], asides: [] });
  });
  return rows;
}

/** Who a voice is: one of the people the call listed (the ones not yet given to another voice first), or a name typed
 * when they aren't there; or no name, back to "Speaker N". */
function NamePicker({ who, named, people, taken, onPick }: {
  who: string; named: SpeakerName | undefined; people: string[]; taken: string[]; onPick: (name: string | null) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const box = useDismiss(open, close);
  const pick = (name: string | null) => { close(); if (name !== (named?.name ?? null)) onPick(name); };
  const order = [...people].sort((a, b) => Number(taken.includes(a)) - Number(taken.includes(b)));
  return (
    <div className="picker who" ref={box}>
      <button className="who" title={t("voice_name")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{who}</button>
      {open && (
        <div className="menu-pop" role="menu">
          <p className="menu-label">{t("voice_who")}</p>
          {order.map((p) => (
            <button key={p} role="menuitemradio" aria-checked={p === named?.name} onClick={() => pick(p)}>
              {p}{p === named?.name ? " ✓" : taken.includes(p) && <span className="t2 sm"> ({t("voice_other")})</span>}
            </button>
          ))}
          {order.length > 0 && <hr />}
          <input className="input" autoFocus={order.length === 0} placeholder={t("voice_else")} aria-label={t("voice_else")} maxLength={120}
            onKeyDown={(e) => { if (e.key === "Enter" && e.currentTarget.value.trim()) pick(e.currentTarget.value.trim()); }} />
          {named && (
            <>
              <hr />
              <button role="menuitem" onClick={() => pick(null)}>{t("voice_clear")}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** How the recording was made, in a dialog the meeting's menu opens. */
function Details({ rec, t, notes, onClose }: { rec: Recording; t: Transcript | null; notes: Notes | null; onClose: () => void }) {
  const tr = useT(), { t: say } = tr;
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const segs = t?.segments ?? [];
  const names = t?.speakers ?? [];
  const languages = [...new Set(segs.map((s) => s.language).filter(Boolean))];
  const facts: [string, string | null | undefined][] = [
    [say("d_recorded"), [tr.time(rec.started_at), rec.ended_at && tr.time(rec.ended_at)].filter(Boolean).join(" – ")],
    [say("d_by"), rec.user],
    [say("d_ref"), rec.ref],
    [say("d_failed"), rec.failed && `${rec.failed.reason}${rec.failed.message ? `: ${rec.failed.message}` : ""}`],
    [say("d_transcript"), t && [t.status, languages.join(", ") || t.language, tr.tn("d_lines", segs.length)].filter(Boolean).join(", ")],
    [say("d_stt"), t?.model],
    [say("d_voices"), names.filter((n) => n.label !== "mic").map((n) => `${n.name} (${n.source}${n.confidence != null ? ` ${Math.round(n.confidence * 100)}%` : ""})`).join(", ") || null],
    [say("d_notes"), notes && [notes.model, notes.language].filter(Boolean).join(", ")],
  ];
  return (
    <dialog ref={box} className="dialog" aria-label={say("details")} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
      <h2>{say("details")}</h2>
      <dl>{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="dialog-acts"><button className="btn" onClick={() => box.current?.close()}>{say("close")}</button></div>
    </dialog>
  );
}

/** Who the call app shows in the call, the ones speaking first. */
function InCall({ p }: { p: Participants }) {
  const { t } = useT();
  const people = [...p.people].sort((a, b) => Number(b.speaking) - Number(a.speaking));
  return (
    <p className="in-call t2 sm">
      {people.map((x, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <span className={p.visible && x.speaking ? "speaking" : undefined}>{x.self ? t("you") : x.name}</span>
        </span>
      ))}
    </p>
  );
}
