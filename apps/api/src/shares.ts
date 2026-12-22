// Links that show a recording's notes to whoever has them. Off until asked for, only by who recorded it; what a link
// answers is built here field by field, so a new column never shows up in public by itself.
import type { OpenAPIHono } from "@hono/zod-openapi";
import { routes } from "@recordem/contract";
import { meetings, notes, recordings, shares, transcripts, type Db } from "@recordem/db";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Actor, Env } from "./auth";
import { notesView, people as voicesOf } from "./views";

const view = (s: typeof shares.$inferSelect) => ({ recording_id: s.recordingId, token: s.token, transcript: s.transcript, created_at: s.createdAt.toISOString() });
const notFound = (what: string) => ({ error: "not_found", message: `${what} not found` });

export function mountShares(app: OpenAPIHono<Env>, db: Db) {
  const find = async (a: Actor, id: string) =>
    (await db.select({ id: recordings.id, owner: recordings.owner }).from(recordings).where(and(eq(recordings.id, id), eq(recordings.workspaceId, a.workspace))))[0];
  const forbidden = { error: "forbidden", message: "only who recorded it can share it" };

  app.openapi(routes.getShare, async (c) => {
    const a = c.get("actor"), r = await find(a, c.req.valid("param").id);
    if (!r) return c.json(notFound("recording"), 404);
    if (r.owner !== a.subject) return c.json(forbidden, 403);
    const [s] = await db.select().from(shares).where(eq(shares.recordingId, r.id));
    return s ? c.json(view(s), 200) : c.json(notFound("link"), 404);
  });

  app.openapi(routes.putShare, async (c) => {
    const a = c.get("actor"), r = await find(a, c.req.valid("param").id);
    if (!r) return c.json(notFound("recording"), 404);
    if (r.owner !== a.subject) return c.json(forbidden, 403);
    const [n] = await db.select({ id: notes.recordingId }).from(notes).where(eq(notes.recordingId, r.id));
    if (!n) return c.json({ error: "conflict", message: "there are no notes yet" }, 409);
    const { transcript } = c.req.valid("json");
    const [s] = await db.insert(shares).values({ recordingId: r.id, workspaceId: a.workspace, token: randomBytes(24).toString("base64url"), transcript, createdBy: a.subject })
      .onConflictDoUpdate({ target: shares.recordingId, set: { transcript } }).returning();
    return c.json(view(s!), 200);
  });

  app.openapi(routes.deleteShare, async (c) => {
    const a = c.get("actor"), r = await find(a, c.req.valid("param").id);
    if (!r) return c.json(notFound("recording"), 404);
    if (r.owner !== a.subject) return c.json(forbidden, 403);
    await db.delete(shares).where(eq(shares.recordingId, r.id));
    return c.body(null, 204);
  });

  app.openapi(routes.getShared, async (c) => {
    c.header("cache-control", "private, no-store");
    c.header("x-robots-tag", "noindex");
    const [row] = await db.select({ share: shares, recording: recordings, title: meetings.title, notes, t: transcripts }).from(shares)
      .innerJoin(recordings, eq(recordings.id, shares.recordingId))
      .innerJoin(meetings, eq(meetings.id, recordings.meetingId))
      .innerJoin(notes, eq(notes.recordingId, shares.recordingId))
      .leftJoin(transcripts, eq(transcripts.recordingId, shares.recordingId))
      .where(eq(shares.token, c.req.valid("param").token));
    if (!row) return c.json(notFound("link"), 404);
    const speakers = row.t?.speakers ?? [];
    const { summary, action_items, topics, language } = notesView(row.notes, speakers);
    const lines = voicesOf(row.t?.segments ?? [], speakers, row.recording.attendees).map((s) => ({ start_ms: s.start_ms, end_ms: s.end_ms, person: s.channel === "mic" ? "mic" : s.speaker ?? "system", text: s.text }));
    const people = [...new Set(lines.map((l) => l.person))].map((key) => ({ key, name: speakers.find((s) => s.label === key)?.name ?? null }));
    return c.json({
      title: row.title, starts_at: row.recording.startedAt.toISOString(), ends_at: row.recording.endedAt?.toISOString() ?? null,
      notes: { summary, action_items, topics, language },
      transcript: row.share.transcript && row.t ? { people, lines } : null,
    }, 200);
  });
}
