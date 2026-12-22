// Conversations with the meetings (/v1/chats, /v1/ask). Only whoever asked sees them, even in a shared workspace: every
// query filters by workspace and owner. An answer is written to its end and kept even when the page that asked is gone.
import type { OpenAPIHono } from "@hono/zod-openapi";
import { routes } from "@recordem/contract";
import { chats, chatTurns, meetings, type Db } from "@recordem/db";
import { and, asc, count, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import type { Actor, Env } from "../auth";
import { answer, type Event } from "./agent";
import { open } from "./calls";
import { enabled, MODEL } from "./model";

const fail = (status: 403 | 404 | 409 | 429 | 503, error: string, message: string) => new HTTPException(status, { res: Response.json({ error, message }, { status }) });
const PER_HOUR = Number(process.env.ASK_PER_HOUR ?? 60);
/** An answer takes two minutes at most: one still being written after this was cut by a restart. */
const GIVEN_UP_MS = 150_000;
/** Earlier questions the model is reminded of. */
const REMEMBERED = 8;

type Turn = typeof chatTurns.$inferSelect;
const turnView = (t: Turn) => ({
  id: t.id, question: t.question, answer: t.answer, steps: t.steps, citations: t.citations, during_ms: t.duringMs, created_at: t.createdAt.toISOString(),
  status: t.answer !== null ? "done" as const : t.failed || Date.now() - t.createdAt.getTime() > GIVEN_UP_MS ? "failed" as const : "answering" as const,
});
const chatView = (c: typeof chats.$inferSelect) => ({ id: c.id, meeting_id: c.meetingId, title: c.title, created_at: c.createdAt.toISOString(), updated_at: c.updatedAt.toISOString() });
const zoneOf = (z: string | undefined) => { try { return new Intl.DateTimeFormat("en", { timeZone: z }) && z || "UTC"; } catch { return "UTC"; } };

/** Whether this person can ask: a language model is set up, and it isn't a backend. */
export const canAsk = (a: Actor) => enabled && !a.machine;

export function mountChats(app: OpenAPIHono<Env>, db: Db) {
  const mine = (a: Actor) => and(eq(chats.workspaceId, a.workspace), eq(chats.owner, a.subject));
  async function one(a: Actor, id: string) {
    const [c] = await db.select().from(chats).where(and(eq(chats.id, id), mine(a)));
    if (!c) throw fail(404, "not_found", "conversation not found");
    return c;
  }
  const turnsOf = (id: string) => db.select().from(chatTurns).where(eq(chatTurns.chatId, id)).orderBy(asc(chatTurns.createdAt));

  // Cursor: "<updated_at ISO>|<id>" of the last item.
  app.openapi(routes.listChats, async (c) => {
    const { limit, cursor, meeting_id } = c.req.valid("query");
    const [at, id] = cursor ? cursor.split("|") : [];
    const rows = await db.select().from(chats)
      .where(and(mine(c.get("actor")), meeting_id ? eq(chats.meetingId, meeting_id) : isNull(chats.meetingId),
        at && id ? or(lt(chats.updatedAt, new Date(at)), and(eq(chats.updatedAt, new Date(at)), lt(chats.id, id))) : undefined))
      .orderBy(desc(chats.updatedAt), desc(chats.id)).limit(limit + 1);
    const page = rows.slice(0, limit), last = page.at(-1);
    return c.json({ items: page.map(chatView), next: rows.length > limit && last ? `${last.updatedAt.toISOString()}|${last.id}` : null }, 200);
  });

  app.openapi(routes.getChat, async (c) => {
    const chat = await one(c.get("actor"), c.req.valid("param").id);
    return c.json({ ...chatView(chat), turns: (await turnsOf(chat.id)).map(turnView) }, 200);
  });

  app.openapi(routes.deleteChat, async (c) => {
    const chat = await one(c.get("actor"), c.req.valid("param").id);
    await db.delete(chats).where(eq(chats.id, chat.id));
    return c.body(null, 204);
  });

  app.openapi(routes.ask, async (c) => {
    const a = c.get("actor");
    const b = c.req.valid("json");
    if (a.machine) throw fail(403, "forbidden", "questions are for people, not machine credentials");
    if (!enabled) throw fail(503, "no_language_model", "this server has no language model (LLM_API_KEY)");
    const [asked] = await db.select({ n: count() }).from(chatTurns)
      .where(and(eq(chatTurns.workspaceId, a.workspace), eq(chatTurns.owner, a.subject), gt(chatTurns.createdAt, new Date(Date.now() - 3_600_000))));
    if (asked!.n >= PER_HOUR) throw fail(429, "too_many_questions", `at most ${PER_HOUR} questions an hour`);

    if (b.meeting_id) {
      const [m] = await db.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.id, b.meeting_id), eq(meetings.workspaceId, a.workspace)));
      if (!m) throw fail(404, "not_found", "meeting not found");
    }
    await db.insert(chats).values({ id: b.chat_id, workspaceId: a.workspace, owner: a.subject, meetingId: b.meeting_id ?? null, title: b.question.slice(0, 200) }).onConflictDoNothing();
    const chat = await one(a, b.chat_id);   // someone else's id is not found
    const calls = await open(db, a.workspace, a.subject, zoneOf(b.time_zone));
    // A meeting's latest recording with something said in it.
    const about = chat.meetingId ? calls.calls.find((x) => x.meetingId === chat.meetingId) : undefined;
    // One question at a time: the conversation's row is locked while this one takes its place.
    const { turn, before } = await db.transaction(async (tx) => {
      await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chat.id)).for("update");
      const before = await tx.select().from(chatTurns).where(eq(chatTurns.chatId, chat.id)).orderBy(asc(chatTurns.createdAt));
      if (before.some((t) => turnView(t).status === "answering")) throw fail(409, "still_answering", "the last question is still being answered");
      // Asked again after no answer came: the new try takes its place.
      const last = before.at(-1);
      if (last && last.question === b.question && turnView(last).status === "failed") { await tx.delete(chatTurns).where(eq(chatTurns.id, last.id)); before.pop(); }
      const [turn] = await tx.insert(chatTurns).values({ chatId: chat.id, workspaceId: a.workspace, owner: a.subject, question: b.question, model: MODEL,
        duringMs: about?.live && !about.endedAt ? Date.now() - about.startedAt.getTime() : null }).returning();
      await tx.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chat.id));
      return { turn: turn!, before };
    });

    const events: Event[] = [];
    let wake = () => {}, over = false;
    const work = answer({ calls, about, turns: before.slice(-REMEMBERED), question: b.question, onEvent: (e) => { events.push(e); wake(); } })
      .then((r) => ({ answer: r.answer, steps: r.steps, citations: r.citations, usage: r.usage }),
        (e: Error) => { console.error(`ask ${turn.id}:`, e.message); return { failed: true }; })
      .then((set) => db.update(chatTurns).set(set).where(eq(chatTurns.id, turn.id)).returning())
      // Deleted while it was being answered: there is no row to give back.
      .then(([t]) => turnView(t ?? { ...turn, failed: true }), (e: Error) => { console.error(`ask ${turn.id}:`, e.message); return turnView({ ...turn, failed: true }); })
      .finally(() => { over = true; wake(); });

    return streamSSE(c, async (s) => {
      const send = (e: object) => s.writeSSE({ data: JSON.stringify(e) });
      while (!s.aborted) {
        const next = new Promise<void>((r) => { wake = r; });
        while (events.length) await send(events.shift()!);
        if (over) { await send({ type: "end", turn: await work }); return; }
        // A comment line every 15 s keeps proxies from closing it while the model thinks.
        await Promise.race([next, Bun.sleep(15_000).then(() => (over ? undefined : s.write(": ping\n\n")))]);
      }
    }) as never;
  });
}
