// How many people sign up, record their first call, share, and come back: facts for a measurement service of the server's
// own, so whoever runs Recordem knows what works. Off unless MEASUREMENT_URL and MEASUREMENT_KEY are set: a self-hosted
// server sends nothing. What leaves is a code in place of the person (it leads nowhere once the account is gone), what
// happened and when; never a name, an email, a title or a word of a meeting.
// Read from the tables on every sweep: nothing a person does waits on it, and a fact sent twice counts once (messageId).
// The service speaks the usual track/identify batch (Segment's).
import { recordings, shares, transcripts, type Db } from "@recordem/db";
import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";

type Message = { type: "track" | "identify"; messageId: string; event?: string; userId: string; timestamp: string; context?: Record<string, unknown> };
type Signup = { id: string; at: string; source: Record<string, string> | null };

const code = (id: string) => createHash("sha256").update(`recordem:${id}`).digest("hex").slice(0, 32);

export function messages(signups: Signup[], firsts: { event: string; id: string; at: Date | string }[], days: { id: string; day: string; at: Date | string }[]): Message[] {
  const out: Message[] = [];
  const track = (event: string, id: string, at: Date | string, key = "") =>
    out.push({ type: "track", messageId: `${event}:${code(id)}${key}`, event, userId: code(id), timestamp: new Date(at).toISOString() });
  for (const s of signups) {
    if (s.source) {
      const touch = { ...s.source, at: s.at };
      out.push({ type: "identify", messageId: `identify:${code(s.id)}`, userId: code(s.id), timestamp: s.at, context: { touch: { first: touch, last: touch } } });
    }
    track("signup", s.id, s.at);
    if (s.source?.utm_source === "share") track("referred_signup", s.id, s.at);   // from the page of a shared meeting
  }
  for (const f of firsts) track(f.event, f.id, f.at);
  for (const d of days) track("active_day", d.id, d.at, `:${d.day}`);
  return out;
}

/** Calls that came in whole from a person's recorder: a backend's recordings (its key, its client) aren't its users'. */
const byPerson = sql`${recordings.owner} not like 'key:%' and ${recordings.owner} is distinct from ${recordings.client}`;

export async function facts(db: Db, since: Date, signups: Signup[]) {
  const from = sql`${since.toISOString()}::timestamptz`;
  const done = and(eq(transcripts.status, "final"), byPerson);
  const first = await db.select({ id: recordings.owner, at: sql<string>`min(${recordings.startedAt})` }).from(recordings)
    .innerJoin(transcripts, eq(transcripts.recordingId, recordings.id)).where(done).groupBy(recordings.owner).having(sql`min(${transcripts.updatedAt}) >= ${from}`);
  const shared = await db.select({ id: shares.createdBy, at: sql<string>`min(${shares.createdAt})` }).from(shares).groupBy(shares.createdBy).having(sql`min(${shares.createdAt}) >= ${from}`);
  const day = sql<string>`(${recordings.startedAt} at time zone 'UTC')::date::text`;
  const days = await db.select({ id: recordings.owner, day, at: sql<string>`min(${recordings.startedAt})` }).from(recordings)
    .innerJoin(transcripts, eq(transcripts.recordingId, recordings.id)).where(and(done, sql`${transcripts.updatedAt} >= ${from}`)).groupBy(recordings.owner, day);
  return messages(signups, [...first.map((f) => ({ event: "first_meeting", ...f })), ...shared.map((f) => ({ event: "first_share", ...f }))], days);
}

type Config = { url: string; key: string; authUrl: string; authSecret: string };

/** Sends what happened in the last `days`. Throws when something doesn't answer: the next sweep covers it. */
export async function sweep(db: Db, c: Config, days = 7) {
  const since = new Date(Date.now() - days * 86400_000);
  const ask = await fetch(`${c.authUrl}/internal/signups?since=${encodeURIComponent(since.toISOString())}`, { headers: { authorization: `Bearer ${c.authSecret}` }, signal: AbortSignal.timeout(10_000) });
  if (!ask.ok) throw new Error(`sign-ups: ${ask.status}`);
  const batch = await facts(db, since, ((await ask.json()) as { items: Signup[] }).items);
  for (let i = 0; i < batch.length; i += 500) {
    const res = await fetch(`${c.url.replace(/\/$/, "")}/v1/batch`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${c.key}` },
      body: JSON.stringify({ batch: batch.slice(i, i + 500) }), signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`measurement: ${res.status}`);
  }
  return batch.length;
}

export function config(env: Record<string, string | undefined>): Config | null {
  const { MEASUREMENT_URL: url, MEASUREMENT_KEY: key, AUTH_INTERNAL_URL: authUrl = "http://localhost:39413", INTERNAL_SECRET: authSecret } = env;
  return url && key && authSecret ? { url, key, authUrl, authSecret } : null;
}
