// Dictations: what someone said in the Mac app to be typed where their cursor was, sent afterwards with its audio (when
// they allow it) so they can find it, play it again and give it to their agents. Only the owner reads or writes one,
// even in a shared workspace: every query filters by workspace and owner.
import type { OpenAPIHono } from "@hono/zod-openapi";
import { routes } from "@recordem/contract";
import { dictations, type Db } from "@recordem/db";
import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Actor, Env } from "./auth";
import { typed } from "./search";
import { publicOrigin, storage } from "./storage";

const notFound = () => new HTTPException(404, { res: Response.json({ error: "not_found", message: "dictation not found" }, { status: 404 }) });
const forbidden = () => new HTTPException(403, { res: Response.json({ error: "forbidden", message: "only who dictated it can change it" }, { status: 403 }) });

type Row = typeof dictations.$inferSelect;

export const dictationView = (d: Row) => ({
  id: d.id, owner: d.owner, started_at: d.startedAt.toISOString(), duration_ms: d.durationMs, text: d.text,
  language: d.language, model: d.model, app: d.app,
  audio: d.audioKey && d.audioType ? { content_type: d.audioType, bytes: d.audioBytes ?? 0 } : null,
  created_at: d.createdAt.toISOString(),
});

const AUDIO: Record<string, string> = { "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/flac": "flac", "audio/wav": "wav" };
const URL_TTL = 3600;

export function mountDictations(app: OpenAPIHono<Env>, db: Db) {
  const mine = (a: Actor) => and(eq(dictations.workspaceId, a.workspace), eq(dictations.owner, a.subject));
  async function one(a: Actor, id: string) {
    const [d] = await db.select().from(dictations).where(and(eq(dictations.id, id), mine(a)));
    if (!d) throw notFound();
    return d;
  }

  // Cursor: "<started_at ISO>|<id>" of the last item, matching the (workspace, owner, started_at desc, id desc) index.
  app.openapi(routes.listDictations, async (c) => {
    const a = c.get("actor");
    const { q, limit, cursor, from, to } = c.req.valid("query");
    const [at, id] = cursor ? cursor.split("|") : [];
    const rows = await db.select().from(dictations)
      .where(and(mine(a),
        from ? gte(dictations.startedAt, new Date(from)) : undefined,
        to ? lt(dictations.startedAt, new Date(to)) : undefined,
        // The same expression as the index dictations_search, or it isn't used.
        q ? sql`to_tsvector('recordem', ${dictations.text}) @@ ${typed(q)}` : undefined,
        at && id ? or(lt(dictations.startedAt, new Date(at)), and(eq(dictations.startedAt, new Date(at)), lt(dictations.id, id))) : undefined))
      .orderBy(desc(dictations.startedAt), desc(dictations.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json({ items: page.map(dictationView), next: rows.length > limit && last ? `${last.startedAt.toISOString()}|${last.id}` : null }, 200);
  });

  app.openapi(routes.putDictation, async (c) => {
    const a = c.get("actor");
    const { id } = c.req.valid("param");
    const b = c.req.valid("json");
    const values = {
      startedAt: new Date(b.started_at), durationMs: b.duration_ms, text: b.text,
      language: b.language ?? null, model: b.model ?? null, app: b.app ?? null,
    };
    // Someone else's id (in any workspace) is never overwritten, and doesn't say whose it is.
    const [d] = await db.insert(dictations).values({ id, workspaceId: a.workspace, owner: a.subject, client: a.client, ...values })
      .onConflictDoUpdate({ target: dictations.id, set: values, where: and(eq(dictations.workspaceId, a.workspace), eq(dictations.owner, a.subject)) })
      .returning();
    if (!d) throw forbidden();
    return c.json(dictationView(d), 200);
  });

  app.openapi(routes.getDictation, async (c) => c.json(dictationView(await one(c.get("actor"), c.req.valid("param").id)), 200));

  app.openapi(routes.putDictationAudio, async (c) => {
    const a = c.get("actor");
    const d = await one(a, c.req.valid("param").id);
    const type = (c.req.header("content-type") ?? "").split(";")[0].trim();
    const ext = AUDIO[type];
    if (!ext) return c.json({ error: "unsupported_media_type", message: `audio/mp4, audio/ogg, audio/flac or audio/wav, not ${type || "nothing"}` }, 415);
    const key = `w/${a.workspace}/d/${d.id}.${ext}`;
    const bytes = await storage.put(key, await c.req.blob(), type);
    if (d.audioKey && d.audioKey !== key) await storage.delete(d.audioKey);
    const [u] = await db.update(dictations).set({ audioKey: key, audioType: type, audioBytes: bytes }).where(eq(dictations.id, d.id)).returning();
    return c.json(dictationView(u!), 200);
  });

  app.openapi(routes.getDictationAudioUrl, async (c) => {
    const d = await one(c.get("actor"), c.req.valid("param").id);
    if (!d.audioKey) throw notFound();
    return c.json({ url: storage.url(d.audioKey, URL_TTL, publicOrigin(c.req.raw)), expires_at: new Date(Date.now() + URL_TTL * 1000).toISOString() }, 200);
  });

  app.openapi(routes.deleteDictation, async (c) => {
    const d = await one(c.get("actor"), c.req.valid("param").id);
    if (d.audioKey) await storage.delete(d.audioKey);
    await db.delete(dictations).where(eq(dictations.id, d.id));
    return c.body(null, 204);
  });
}
