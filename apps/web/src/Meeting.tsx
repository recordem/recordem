// A meeting: its recording's notes and transcript with names on the voices, a player where a line's time seeks to it,
// and, while the call goes on, the transcript growing live over the event stream.
import { RecordemError, type MeetingDetail, type Notes, type Participants, type Recording, type Segment, type SpeakerName, type Transcript } from "@recordem/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { callApp, clock, day, duration, speakerName, time } from "./format";
import { link, list, navigate } from "./router";

export function MeetingPage({ id }: { id: string }) {
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [details, setDetails] = useState(false);
  const closeDetails = useCallback(() => setDetails(false), []);

  const load = useCallback(async () => {
    await api.meetings.get(id).then(setMeeting, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // A recording linked to the wrong meeting becomes a meeting of its own; the page follows it.
  const split = async (recordingId: string) => {
    await api.recordings.move(recordingId, { meeting_id: null }).then((r) => navigate(`/m/${r.meeting_id}`), (e: Error) => setError(e.message));
  };

  const removeRecording = async (recordingId: string) => {
    if (!confirm("Delete this recording, its transcript and audio? This can't be undone.")) return;
    await api.recordings.delete(recordingId).then(() => { setPick(null); void load(); }, (e: Error) => setError(e.message));
  };
  const removeMeeting = async () => {
    const n = meeting?.recordings.length ?? 0;
    if (!confirm(`Delete this meeting${n ? ` and its ${n > 1 ? `${n} recordings` : "recording"} (transcripts and audio)` : ""}? This can't be undone.`)) return;
    await api.meetings.delete(id).then(() => navigate(list()), (e: Error) => setError(e.message));
  };

  if (error) return <Frame><p className="error">{error}</p></Frame>;
  if (!meeting) return <Frame><p className="muted">Loading…</p></Frame>;
  const rec = meeting.recordings.find((r) => r.id === pick) ?? meeting.recordings.at(-1);

  return (
    <Frame>
      <div className="meeting-head">
        <div className="title-row">
          <Title meeting={meeting} editing={renaming} setEditing={setRenaming} onSaved={(m) => setMeeting({ ...meeting, ...m })} />
          <Menu label="Meeting actions">
            {(close) => (
              <>
                <button role="menuitem" onClick={() => { close(); setRenaming(true); }}>Rename</button>
                {rec && <button role="menuitem" onClick={() => { close(); setDetails(true); }}>Recording details</button>}
                {meeting.recordings.length > 1 && rec && (
                  <>
                    <hr />
                    <p className="menu-label">Recording at {time(rec.started_at)}</p>
                    <button role="menuitem" onClick={() => { close(); void split(rec.id); }}>Move to its own meeting</button>
                    <button role="menuitem" className="danger" onClick={() => { close(); void removeRecording(rec.id); }}>Delete this recording…</button>
                  </>
                )}
                <hr />
                <button role="menuitem" className="danger" onClick={() => { close(); void removeMeeting(); }}>Delete meeting…</button>
              </>
            )}
          </Menu>
        </div>
        <p className="muted">
          {[day(new Date(meeting.starts_at)), time(meeting.starts_at), duration(meeting.starts_at, meeting.ends_at), callApp(meeting.call_key)].filter(Boolean).join(" · ")}
        </p>
        {meeting.recordings.length > 1 && rec && (
          <div className="segmented" role="tablist" aria-label="Recordings">
            {meeting.recordings.map((r) => (
              <button key={r.id} role="tab" aria-selected={r.id === rec.id} onClick={() => setPick(r.id)}>{time(r.started_at)}</button>
            ))}
          </div>
        )}
      </div>
      {rec ? <RecordingView key={rec.id} rec={rec} onChange={load} details={details} onCloseDetails={closeDetails} /> : <p className="muted">No recording for this meeting yet.</p>}
    </Frame>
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
      <button className="ghost icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>⋯</button>
      {open && <div className="menu-pop" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** The title, edited in place: click it (or "Rename"), type, Enter (or leave the field) saves, Escape cancels. */
function Title({ meeting, editing, setEditing, onSaved }: {
  meeting: MeetingDetail; editing: boolean; setEditing: (on: boolean) => void; onSaved: (m: Partial<MeetingDetail>) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string) => {
    setEditing(false);
    const title = value.trim() || null;
    if (title === meeting.title) return;
    await api.meetings.update(meeting.id, { title }).then((m) => { setError(null); onSaved({ title: m.title }); }, (e: Error) => setError(e.message));
  };
  if (editing) {
    return (
      <input className="title-input" autoFocus defaultValue={meeting.title ?? ""} placeholder="Untitled meeting" maxLength={200}
        onBlur={(e) => save(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setEditing(false); }} />
    );
  }
  return (
    <>
      <h1 className="title" title="Rename" onClick={() => setEditing(true)}>{meeting.title || <span className="muted">Untitled meeting</span>}</h1>
      {error && <p className="error small">{error}</p>}
    </>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" {...link("/")}><span className="dot" /> Recordem</a>
        <a className="muted small" {...link(list())}>← All meetings</a>
      </header>
      <main className="meeting">{children}</main>
    </div>
  );
}

function RecordingView({ rec, onChange, details, onCloseDetails }: {
  rec: Recording; onChange: () => void; details: boolean; onCloseDetails: () => void;
}) {
  const [t, setT] = useState<Transcript | null>(null);
  const [missing, setMissing] = useState(false);
  const [notes, setNotes] = useState<Notes | null>(null);
  // The whole call by default; tracks can arrive after the page opened (the upload follows the transcript).
  const [chosen, setTrack] = useState<"mix" | "mic_hq" | null>(null);
  const track = chosen ?? (rec.tracks.some((x) => x.kind === "mix") ? "mix" : rec.tracks[0]?.kind ?? null);
  const [src, setSrc] = useState<string | null>(null);
  const [now, setNow] = useState(-1);
  const [stopping, setStopping] = useState(false);
  const [people, setPeople] = useState<Participants | null>(rec.participants ?? null);
  const audio = useRef<HTMLAudioElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const live = !rec.ended_at || rec.transcript === "live";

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
      recordingId: rec.id, signal: ctl.signal, onOpen: loadTranscript,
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
  useEffect(() => { if (live && follow.current) bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [live, t?.segments.length]);

  const segs = t?.segments ?? [];
  const seek = (s: Segment) => { const a = audio.current; if (!a) return; a.currentTime = s.start_ms / 1000; void a.play(); };
  const onTime = () => {
    const ms = (audio.current?.currentTime ?? 0) * 1000;
    setNow(segs.findLastIndex((s) => s.start_ms <= ms));
  };
  const stop = async () => { setStopping(true); await api.recordings.stop(rec.id); };
  const names = t?.speakers ?? [];
  // A voice of the other side gets a name by hand; null takes it back to "Speaker N".
  const rename = async (label: string, name: string | null) => {
    setT(await api.recordings.nameSpeaker(rec.id, { label, name }));
  };
  const me = names.find((n) => n.label === "mic")?.name;

  return (
    <>
      {live && (
        <div className="live-bar">
          <span className="badge live">● Recording</span>
          <span className="muted">The transcript is a draft until the call ends.</span>
          {!rec.ended_at && <button className="ghost small" disabled={stopping} onClick={stop}>{stopping ? "Asked to stop…" : "Stop recording"}</button>}
          {people && people.people.length > 0 && <InCall p={people} />}
        </div>
      )}
      {src && (
        <div className="player">
          <audio ref={audio} src={src} controls preload="metadata" onTimeUpdate={onTime} onLoadedMetadata={onLoaded} />
          {rec.tracks.length > 1 && (
            <select value={track ?? ""} onChange={(e) => setTrack(e.target.value as "mix" | "mic_hq")} aria-label="Audio track">
              {rec.tracks.map((x) => <option key={x.kind} value={x.kind}>{x.kind === "mix" ? "Whole call" : "My voice (high quality)"}</option>)}
            </select>
          )}
        </div>
      )}
      {notes && <NotesView n={notes} t={t} />}
      <Participants rec={rec} t={t} />
      {details && <Details rec={rec} t={t} notes={notes} onClose={onCloseDetails} />}
      {missing && !live && <p className="muted">No transcript for this recording.</p>}
      <ol className="transcript">
        {turns(segs, names).map(({ s, i, who, same, asides }) => {
          const nameable = s.channel === "system" && !!s.speaker && !live;
          return (
            <li key={i} className={`${s.channel}${i === now ? " now" : ""}${same ? " cont" : ""}`}>
              {!same && (nameable
                ? <NamePicker who={who} named={names.find((n) => n.label === s.speaker)} people={rec.attendees.filter((a) => a !== me)}
                    taken={names.filter((n) => n.label !== s.speaker).map((n) => n.name)} onPick={(name) => rename(s.speaker!, name)} />
                : <span className="who">{who}</span>)}
              <button className="ts" onClick={() => seek(s)} disabled={!src} title="Play from here">{clock(s.start_ms)}</button>
              <p>{s.text}{asides.map((a) => <span key={a.i} className="aside"> {a.who}: {a.s.text}</span>)}</p>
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
function turns(segs: Segment[], names: SpeakerName[]): Row[] {
  const who = segs.map((s) => speakerName(s, segs, names));
  const short = (s: Segment) => s.end_ms - s.start_ms <= 2_000 && s.text.trim().split(/\s+/).length <= 4;
  const rows: Row[] = [];
  segs.forEach((s, i) => {
    const last = rows.at(-1);
    if (last && who[i] !== last.who && short(s)) {
      const next = segs.findIndex((x, j) => j > i && !(who[j] !== last.who && short(x)));
      if (next !== -1 && who[next] === last.who) { last.asides.push({ s, i, who: who[i] }); return; }
    }
    rows.push({ s, i, who: who[i], same: last?.who === who[i], asides: [] });
  });
  return rows;
}

/** Who a voice is: one of the people the call listed (the ones not yet given to another voice first), or a name typed
 * when they aren't there; or no name, back to "Speaker N". */
function NamePicker({ who, named, people, taken, onPick }: {
  who: string; named: SpeakerName | undefined; people: string[]; taken: string[]; onPick: (name: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const box = useDismiss(open, close);
  const pick = (name: string | null) => { close(); if (name !== (named?.name ?? null)) onPick(name); };
  const order = [...people].sort((a, b) => Number(taken.includes(a)) - Number(taken.includes(b)));
  return (
    <div className="picker who" ref={box}>
      <button className="who" title="Name this voice" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{who}</button>
      {open && (
        <div className="menu-pop" role="menu">
          <p className="menu-label">Who is this voice?</p>
          {order.map((p) => (
            <button key={p} role="menuitemradio" aria-checked={p === named?.name} onClick={() => pick(p)}>
              {p}{p === named?.name ? " ✓" : taken.includes(p) && <span className="muted small"> · another voice</span>}
            </button>
          ))}
          {order.length > 0 && <hr />}
          <input className="picker-input" autoFocus={order.length === 0} placeholder="Someone else…" maxLength={120}
            onKeyDown={(e) => { if (e.key === "Enter" && e.currentTarget.value.trim()) pick(e.currentTarget.value.trim()); }} />
          {named && (
            <>
              <hr />
              <button role="menuitem" onClick={() => pick(null)}>Remove the name</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Who was there and how long each spoke. */
function Participants({ rec, t }: { rec: Recording; t: Transcript | null }) {
  const segs = t?.segments ?? [];
  const names = t?.speakers ?? [];
  const me = names.find((n) => n.label === "mic")?.name;
  const talk = new Map<string, number>();
  for (const s of segs) {
    const who = s.channel === "mic" ? (me ?? "You") : speakerName(s, segs, names);
    talk.set(who, (talk.get(who) ?? 0) + s.end_ms - s.start_ms);
  }
  // Everyone listed, the ones who spoke most first; then voices nobody could be named for.
  const people = [...new Set([...rec.attendees, ...talk.keys()])].sort((a, b) => (talk.get(b) ?? 0) - (talk.get(a) ?? 0));
  if (people.length === 0) return null;
  // Someone without a line may be a voice that has no name yet.
  const known = !!t && segs.every((s) => (s.channel === "mic" ? me : names.some((n) => n.label === s.speaker)));
  return (
    <section className="facts">
      <h3>Participants</h3>
      <ul className="people">
        {people.map((p) => (
          <li key={p} className={talk.has(p) || !known ? undefined : "silent"}>
            <span>{p}{p === me && <span className="muted"> (you)</span>}</span>
            {(talk.has(p) || known) && <span className="muted small">{talk.has(p) ? clock(talk.get(p)!) : "didn't speak"}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How the recording was made, in a dialog the meeting's menu opens. */
function Details({ rec, t, notes, onClose }: { rec: Recording; t: Transcript | null; notes: Notes | null; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const segs = t?.segments ?? [];
  const names = t?.speakers ?? [];
  const languages = [...new Set(segs.map((s) => s.language).filter(Boolean))];
  const facts: [string, string | null | undefined][] = [
    ["Recorded", [time(rec.started_at), rec.ended_at && time(rec.ended_at)].filter(Boolean).join(" – ")],
    ["Recorded by", rec.user],
    ["Their reference", rec.ref],
    ["Failed", rec.failed && `${rec.failed.reason}${rec.failed.message ? `: ${rec.failed.message}` : ""}`],
    ["Transcript", t && [t.status, languages.join(", ") || t.language, `${segs.length} lines`].filter(Boolean).join(" · ")],
    ["Speech to text", t?.model],
    ["Voices named", names.filter((n) => n.label !== "mic").map((n) => `${n.name} (${n.source}${n.confidence != null ? ` ${Math.round(n.confidence * 100)}%` : ""})`).join(", ") || null],
    ["Notes", notes && [notes.model, notes.language].filter(Boolean).join(" · ")],
  ];
  return (
    <dialog ref={box} className="details" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
      <h3>Recording details</h3>
      <dl>{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <button className="ghost small" onClick={() => box.current?.close()}>Close</button>
    </dialog>
  );
}

/** The summary, who does what next, and the topics, folded. */
function NotesView({ n, t }: { n: Notes; t: Transcript | null }) {
  const who = (owner: string) => (owner.startsWith("system:") ? speakerName({ channel: "system", speaker: owner }, t?.segments ?? [], t?.speakers) : owner);
  return (
    <section className="notes">
      <p>{n.summary}</p>
      {n.action_items.length > 0 && (
        <>
          <h3>Action items</h3>
          <ul>{n.action_items.map((a, i) => <li key={i}>{a.text}{a.owner && <span className="muted"> — {who(a.owner)}</span>}</li>)}</ul>
        </>
      )}
      {n.topics.length > 0 && <h3>Topics</h3>}
      {n.topics.map((t, i) => (
        <details key={i}>
          <summary>{t.title}</summary>
          <ul>{t.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
        </details>
      ))}
    </section>
  );
}

/** Who the call app shows in the call, the ones speaking first. */
function InCall({ p }: { p: Participants }) {
  const people = [...p.people].sort((a, b) => Number(b.speaking) - Number(a.speaking));
  return (
    <p className="in-call muted small">
      {people.map((x, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <span className={p.visible && x.speaking ? "speaking" : undefined}>{x.self ? `${x.name} (you)` : x.name}</span>
        </span>
      ))}
    </p>
  );
}
