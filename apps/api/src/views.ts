// Rows → the contract's shapes.
import type { meetings, notes, recordings, Segment, SpeakerName, tracks, transcripts } from "@recordem/db";

type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const meetingView = (m: Row<typeof meetings>, live: Set<string>, people: Map<string, string[]>) => ({
  id: m.id, title: m.title, call_key: m.callKey, starts_at: m.startsAt.toISOString(),
  ends_at: iso(m.endsAt), live: live.has(m.id), people: people.get(m.id) ?? [], created_at: m.createdAt.toISOString(),
});

export const trackView = (t: Row<typeof tracks>) => ({ kind: t.kind, content_type: t.contentType, bytes: t.bytes });

export const recordingView = (r: Row<typeof recordings>, ts: Row<typeof tracks>[], transcript: Pick<Row<typeof transcripts>, "status"> | null) => ({
  id: r.id, meeting_id: r.meetingId, owner: r.owner, started_at: r.startedAt.toISOString(), ended_at: iso(r.endedAt),
  transcript: transcript?.status ?? ("none" as const),
  tracks: ts.map(trackView),
  participants: r.participants ?? undefined,
  attendees: r.attendees,
  ref: r.ref, metadata: r.metadata, config: r.config ?? undefined,
  user: r.user, uploaded_at: iso(r.uploadedAt), failed: r.failure ?? null,
});

/** What a backend needs to find its own record when one of its recordings changes state (webhooks). */
export const recordingRefs = (r: Row<typeof recordings>) => ({ ref: r.ref, metadata: r.metadata, user: r.user });

/** A voice that is nobody: everyone the call listed has a name, and what is left never speaks for more than a moment ("uh-huh"
 * over someone else), too little to tell whose it is. Its lines lose their label, as when the other side isn't told apart,
 * instead of reading as one more person. Someone unlisted who does talk (two people at one computer) stays a voice. */
const MOMENT = 3_000;
export function people(segments: Segment[], speakers: SpeakerName[], attendees: string[]): Segment[] {
  const named = new Set(speakers.map((s) => s.name)), labels = new Set(speakers.map((s) => s.label));
  if (attendees.length < 2 || !attendees.every((a) => named.has(a))) return segments;
  const talks = new Set(segments.filter((s) => s.end_ms - s.start_ms > MOMENT).map((s) => s.speaker));
  return segments.map((s) => (s.channel === "system" && s.speaker && !labels.has(s.speaker) && !talks.has(s.speaker) ? { ...s, speaker: null } : s));
}

export const transcriptView = (t: Row<typeof transcripts>, attendees: string[]) => ({
  recording_id: t.recordingId, status: t.status, language: t.language, model: t.model, segments: people(t.segments, t.speakers, attendees),
  speakers: t.speakers,
});

/** Notes are written before every voice has a name: an owner kept as a label ("system:1") is read with today's names. */
export const notesView = (n: Row<typeof notes>, speakers: SpeakerName[]) => ({
  recording_id: n.recordingId, summary: n.summary, action_items: n.actionItems.map((a) => ({ ...a, owner: speakers.find((s) => s.label === a.owner)?.name ?? a.owner })), topics: n.topics,
  language: n.language, model: n.model, created_at: n.createdAt.toISOString(),
});
