// The workspace's calls as the assistant reads them: plain text, each call known by the first 8 characters of its
// recording's id ("3fa85f64"), short enough for a language model to copy without mistakes.
import { meetings, notes, recordings, said, transcripts, type Db, type Segment, type SpeakerName } from "@recordem/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { search } from "../search";
import { notesView } from "../views";

export type Call = {
  ref: string; recordingId: string; meetingId: string; title: string | null; startedAt: Date; endedAt: Date | null;
  /** Being recorded, or not transcribed for good yet. */
  live: boolean;
  /** Whoever asks recorded it: its microphone is their voice. */
  mine: boolean;
  /** Everyone the call app listed. */
  attendees: string[];
  /** Everyone in it by name, whoever recorded it too. */
  people: string[];
  /** Whoever recorded it, by name. */
  recorder: string | null;
  /** What was spoken in it, as a code: "pt". */
  language: string | null;
};

export const clock = (ms: number) => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};
/** "12:05" or "1:02:09" in ms. */
export const unclock = (t: string) => t.split(":").reduce((n, x) => n * 60 + Number(x), 0) * 1000;

/** Longest piece of a transcript given at once: about 10,000 tokens. */
const PAGE_CHARS = 40_000;
const HITS_PER_CALL = 5, CALLS_PER_QUERY = 8;

/** Every call of the workspace, newest first. Without what was said: that is read when needed. */
async function catalog(db: Db, ws: string, subject: string): Promise<Call[]> {
  const rows = await db.select({
    id: recordings.id, meetingId: recordings.meetingId, title: meetings.title, startedAt: recordings.startedAt, endedAt: recordings.endedAt,
    owner: recordings.owner, attendees: recordings.attendees, speakers: transcripts.speakers, status: transcripts.status, language: transcripts.language,
  }).from(recordings).innerJoin(meetings, eq(meetings.id, recordings.meetingId)).innerJoin(transcripts, eq(transcripts.recordingId, recordings.id))
    .where(and(eq(recordings.workspaceId, ws), eq(meetings.workspaceId, ws), eq(transcripts.workspaceId, ws)))
    .orderBy(desc(recordings.startedAt), desc(recordings.id));
  return rows.map((r) => ({
    ref: r.id.slice(0, 8), recordingId: r.id, meetingId: r.meetingId, title: r.title, startedAt: r.startedAt, endedAt: r.endedAt,
    live: r.status === "live", mine: r.owner === subject, attendees: r.attendees, people: [...new Set([...r.attendees, ...r.speakers.map((s) => s.name)])],
    recorder: r.speakers.find((s) => s.label === "mic")?.name ?? null, language: r.language,
  }));
}

export async function open(db: Db, ws: string, subject: string, zone: string, now = () => new Date()) {
  const calls = await catalog(db, ws, subject);
  const byRef = new Map(calls.map((c) => [c.ref, c]));
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" });
  const when = (d: Date) => `${weekday.format(d)} ${day.format(d)} ${time.format(d)}`;
  const speaker = (c: Call, names: SpeakerName[]) => (s: Pick<Segment, "channel" | "speaker">) => {
    const name = names.find((n) => n.label === (s.channel === "mic" ? "mic" : s.speaker))?.name;
    if (s.channel === "mic") return c.mine ? `${name ?? "You"} (who asks)` : name ?? "Whoever recorded";
    return name ?? (s.speaker ? `Voice ${s.speaker.split(":")[1]}` : "Someone");
  };
  /** "3fa85f64 | Thu 2026-12-17 14:00 | 42 min | Pilot planning | with Ana, Bruno" */
  const header = (c: Call) => [
    c.ref, when(c.startedAt),
    c.live && !c.endedAt ? "going on now" : c.endedAt ? `${Math.round((c.endedAt.getTime() - c.startedAt.getTime()) / 60_000)} min` : "",
    c.title ?? "(untitled)", c.people.length ? `with ${c.people.join(", ")}` : "",
  ].filter(Boolean).join(" | ");
  /** Calls of these days (YYYY-MM-DD where the person is, both included), newest first. */
  const between = (from?: string | null, to?: string | null) => calls.filter((c) => {
    const d = day.format(c.startedAt);
    return (!from || d >= from) && (!to || d <= to);
  });

  const read = async (cs: Call[]) => {
    const ids = cs.map((c) => c.recordingId);
    if (!ids.length) return [];
    const rows = await db.select().from(transcripts).leftJoin(notes, eq(notes.recordingId, transcripts.recordingId))
      .where(and(inArray(transcripts.recordingId, ids), eq(transcripts.workspaceId, ws)));
    return cs.flatMap((c) => {
      const r = rows.find((x) => x.transcripts.recordingId === c.recordingId);
      return r ? [{ call: c, transcript: { ...r.transcripts, segments: said(r.transcripts, c.attendees) }, notes: r.notes && notesView(r.notes, r.transcripts.speakers) }] : [];
    });
  };
  /** Action items keep "mic" or "system:2" for a voice without a name. */
  const owner = (c: Call, o: string | null, names: SpeakerName[]) =>
    o === null ? "nobody" : /^(mic|system)/.test(o) ? speaker(c, names)({ channel: o === "mic" ? "mic" : "system", speaker: o }) : o;

  return {
    calls, byRef, header, between, when,
    /** The name whoever asks goes by in the calls they recorded, the latest one. */
    me: calls.find((c) => c.mine && c.recorder)?.recorder ?? null,
    /** The days of this week and the last one, Monday to Sunday, where the person is: a model gets these wrong by itself. */
    weeks: () => {
      const [y, m, d] = day.format(now()).split("-").map(Number), noon = Date.UTC(y!, m! - 1, d!), monday = noon - ((new Date(noon).getUTCDay() + 6) % 7) * 86_400_000;
      const on = (days: number) => new Date(monday + days * 86_400_000).toISOString().slice(0, 10);
      return `this week is ${on(0)} to ${on(6)}, last week ${on(-7)} to ${on(-1)}`;
    },
    /** The languages spoken in them, the most common first: ["Portuguese", "English"]. */
    languages: () => {
      const n = new Map<string, number>(), names = new Intl.DisplayNames("en", { type: "language" });
      for (const { language } of calls) if (language && /^[a-z]{2,3}$/.test(language)) n.set(language, (n.get(language) ?? 0) + 1);
      return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l]) => names.of(l) ?? l);
    },
    now, today: () => when(now()),

    /** Everything a call's notes say. */
    async notes(cs: Call[]) {
      return (await read(cs)).map(({ call, notes: n, transcript: t }) => [
        `# ${header(call)}`,
        ...(n ? [n.summary,
          n.action_items.length ? `Action items:\n${n.action_items.map((a) => `- ${a.text} (${owner(call, a.owner, t.speakers)})`).join("\n")}` : "",
          ...n.topics.map((x) => `${x.title}:\n${x.points.map((p) => `- ${p}`).join("\n")}`)]
          : ["No notes: read its transcript."]),
      ].filter(Boolean).join("\n")).join("\n\n");
    },

    /** The calls with the start of what each was about. */
    async summaries(cs: Call[]) {
      return (await read(cs)).map(({ call, notes: n }) => `${header(call)}${n ? `\n  ${n.summary.length > 450 ? `${n.summary.slice(0, 450)}…` : n.summary}` : ""}`).join("\n");
    },

    async tasks(cs: Call[]) {
      return (await read(cs)).filter((x) => x.notes?.action_items.length).map(({ call, notes: n, transcript: t }) =>
        `${header(call)}\n${n!.action_items.map((a) => `- ${a.text} (${owner(call, a.owner, t.speakers)})`).join("\n")}`).join("\n");
    },

    /** "[12:05] Ana Souza: text" for each line between two moments; past a page, says where to go on. */
    async transcript(c: Call, fromMs = 0, toMs = Infinity, max = PAGE_CHARS) {
      const [r] = await read([c]);
      if (!r) return { text: "No transcript.", whole: true };
      const who = speaker(c, r.transcript.speakers);
      const out: string[] = [];
      let size = 0, whole = true;
      for (const s of r.transcript.segments) {
        if (s.end_ms <= fromMs || s.start_ms >= toMs) continue;
        const line = `[${clock(s.start_ms)}] ${who(s)}: ${s.text}`;
        if (size + line.length > max) { whole = false; out.push(`(it goes on: read from ${clock(s.start_ms)})`); break; }
        size += line.length;
        out.push(line);
      }
      return { text: out.join("\n") || "Nothing was said there.", whole };
    },

    /** What a search finds, by call: the calls in the order of their best hit. `except` is one already read whole. */
    async find(q: string, days: { from?: string | null; to?: string | null }, only?: Call, except?: Call) {
      const within = only ? [only] : between(days.from, days.to).filter((c) => c !== except);
      const ok = new Set(within.map((c) => c.recordingId));
      const hits = await search(db, ws, { q, limit: 400, meeting_id: only?.meetingId });
      const by = new Map<Call, string[]>();
      for (const h of hits) {
        // A title belongs to every recording of its meeting.
        const cs = h.recording_id ? within.filter((c) => c.recordingId === h.recording_id) : within.filter((c) => c.meetingId === h.meeting_id);
        for (const c of cs) {
          if (!ok.has(c.recordingId)) continue;
          const lines = by.get(c) ?? [];
          if (h.seg) lines.push(`  [${clock(h.seg.start_ms)}] ${speaker(c, h.speakers ?? [])(h.seg)}: ${h.seg.text}`);
          else if (h.part) lines.push(`  notes: ${h.text}`);
          by.set(c, lines);
        }
      }
      if (!by.size) return "Nothing found.";
      const found = [...by];
      return found.slice(0, CALLS_PER_QUERY).map(([c, ls]) => [header(c), ...ls.slice(0, HITS_PER_CALL), ls.length > HITS_PER_CALL ? `  (and ${ls.length - HITS_PER_CALL} more)` : ""].filter(Boolean).join("\n"))
        .concat(found.length > CALLS_PER_QUERY ? [`(and ${found.length - CALLS_PER_QUERY} more calls: use fewer common words, or dates)`] : []).join("\n");
    },

    /** The line of a call said at a moment (its label is cut to the second), or the closest one within half a minute. */
    async line(c: Call, ms: number): Promise<number | null> {
      const [r] = await read([c]);
      const segs = r?.transcript.segments ?? [];
      const exact = segs.find((s) => Math.floor(s.start_ms / 1000) === Math.floor(ms / 1000)) ?? segs.find((s) => s.start_ms <= ms && ms < s.end_ms);
      if (exact) return exact.start_ms;
      const near = segs.reduce<Segment | null>((b, s) => (!b || Math.abs(s.start_ms - ms) < Math.abs(b.start_ms - ms) ? s : b), null);
      return near && Math.abs(near.start_ms - ms) <= 30_000 ? near.start_ms : null;
    },
  };
}
export type Calls = Awaited<ReturnType<typeof open>>;
