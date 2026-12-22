// Rows → the contract's shapes.
import { said, type meetings, type notes, type recordings, type SpeakerName, type tracks, type transcripts } from "@recordem/db";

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

export const transcriptView = (t: Row<typeof transcripts>, attendees: string[]) => ({
  recording_id: t.recordingId, status: t.status, language: t.language, model: t.model, segments: said(t, attendees),
  speakers: t.speakers,
});

/** Notes are written before every voice has a name: an owner kept as a label ("system:1") is read with today's names. */
export const notesView = (n: Row<typeof notes>, speakers: SpeakerName[]) => ({
  recording_id: n.recordingId, summary: n.summary, action_items: n.actionItems.map((a) => ({ ...a, owner: speakers.find((s) => s.label === a.owner)?.name ?? a.owner })), topics: n.topics,
  language: n.language, model: n.model, created_at: n.createdAt.toISOString(),
});
