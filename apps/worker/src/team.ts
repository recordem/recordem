// Key moments for whoever runs the server, in a Telegram chat: someone new, their first call, their first share, round
// numbers, a new version, and the day in numbers. Off unless TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set. Meetings are
// private, so people are only a number (the order they signed up in): never a name, an email, a title or a word said.
// Each moment is said once (a Redis key), and nothing from before it was turned on is.
import { detect, translator } from "@recordem/i18n";
import { recordings, shares, transcripts, type Db } from "@recordem/db";
import { and, eq, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { byPerson, firsts, signups, type Auth, type First, type Signup } from "./measure";

const PEOPLE = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000];
const CALLS = [10, 50, 100, 500, 1000, 5000, 10_000, 50_000, 100_000];

export type Moment = { key: string; text: string };
export type Tr = ReturnType<typeof translator>;

/** What is worth telling, of what happened since `from`. Pure: whether it was already said is decided later. */
export function moments({ t, tag }: Tr, all: Signup[], first: First[], calls: number, callsBefore: number, from: Date): Moment[] {
  const out: Moment[] = [], number = new Map(all.map((s, i) => [s.id, i + 1]));
  const recent = (at: Date | string) => new Date(at) >= from, n = (x: number) => x.toLocaleString(tag);
  for (const s of all.filter((s) => recent(s.at))) {
    const source = s.source?.utm_source, who = { n: number.get(s.id)! };
    out.push({ key: `joined:${s.id}`, text: source === "share" ? t("team_joined_share", who) : source ? t("team_joined_from", { ...who, source }) : t("team_joined", who) });
  }
  for (const f of first) {
    const who = number.get(f.id);
    if (who && recent(f.seen)) out.push({ key: `${f.event}:${f.id}`, text: t(f.event === "first_share" ? "team_first_share" : "team_first_meeting", { n: who }) });
  }
  const before = all.filter((s) => !recent(s.at)).length;
  for (const m of PEOPLE) if (before < m && all.length >= m) out.push({ key: `people:${m}`, text: t("team_people", { n: n(m) }) });
  for (const m of CALLS) if (callsBefore < m && calls >= m) out.push({ key: `calls:${m}`, text: t("team_calls", { n: n(m) }) });
  return out;
}

export type Team = { say: (text: string) => Promise<void>; redis: Redis; auth: Auth; tr: Tr; version?: string; zone: string };

export function team(env: Record<string, string | undefined>, redis: Redis, auth: Auth | null): Team | null {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
  if (!token || !chat || !auth) return null;
  const api = (env.TELEGRAM_API ?? "https://api.telegram.org").replace(/\/$/, "");
  return {
    redis, auth, tr: translator(detect([env.TEAM_LANGUAGE ?? "en"])), version: env.BUILD_SHA, zone: env.TEAM_TIMEZONE ?? "UTC",
    say: async (text) => {
      // Never the address in an error: it carries the token.
      const res = await fetch(`${api}/bot${token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ chat_id: chat, text, link_preview_options: { is_disabled: true } }),
      }).catch(() => { throw new Error("telegram: no answer"); });
      if (!res.ok) throw new Error(`telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

/** Says it the first time only; when Telegram fails, the next round says it. */
async function once(team: Team, m: Moment) {
  const key = `team:${m.key}`;
  if ((await team.redis.set(key, "1", "EX", 3 * 365 * 86400, "NX")) !== "OK") return;
  try { await team.say(m.text); } catch (e) { await team.redis.del(key); throw e; }
}

const calls = async (db: Db, before?: Date) => {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(recordings).innerJoin(transcripts, eq(transcripts.recordingId, recordings.id))
    .where(and(eq(transcripts.status, "final"), byPerson, before ? sql`${transcripts.updatedAt} < ${before.toISOString()}::timestamptz` : undefined));
  return r!.n;
};

export async function tell(db: Db, team: Team) {
  // The moment it was turned on: history isn't news.
  await team.redis.set("team:from", new Date().toISOString(), "NX");
  const from = new Date((await team.redis.get("team:from"))!);
  if (team.version && team.version !== "dev") await once(team, { key: `deploy:${team.version}`, text: team.tr.t("team_deploy", { version: team.version }) });
  const [all, first, now, then] = await Promise.all([signups(team.auth, new Date(0)), firsts(db, from), calls(db), calls(db, from)]);
  for (const m of moments(team.tr, all, first, now, then, from)) await once(team, m);
}

/** The day in numbers, in the evening. A day with nothing sends nothing. */
export async function day(db: Db, team: Team, now = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: team.zone }).format(now);
  const [w] = await db.execute<{ start: string }>(sql`select ((${date}::date)::timestamp at time zone ${team.zone}) as start`);
  const start = new Date(w!.start), since = sql`${start.toISOString()}::timestamptz`;
  const people = (await signups(team.auth, start)).length;
  const [c] = await db.select({ n: sql<number>`count(*)::int`, active: sql<number>`count(distinct ${recordings.owner})::int` }).from(recordings)
    .innerJoin(transcripts, eq(transcripts.recordingId, recordings.id)).where(and(eq(transcripts.status, "final"), byPerson, sql`${recordings.startedAt} >= ${since}`));
  const [s] = await db.select({ n: sql<number>`count(*)::int` }).from(shares).where(sql`${shares.createdAt} >= ${since}`);
  if (!people && !c!.n && !s!.n) return;
  const { t, tag } = team.tr;
  const title = t("team_day", { date: new Intl.DateTimeFormat(tag, { day: "numeric", month: "long", timeZone: team.zone }).format(now) });
  await once(team, { key: `day:${date}`, text: `${title}\n${t("team_day_numbers", { people, calls: c!.n, active: c!.active, shares: s!.n })}` });
}
