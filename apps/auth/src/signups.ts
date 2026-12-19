// Where each new account came from: the campaign labels (utm_*) its sign-up page was opened with, which the landing page
// and the portal hand over in the address. No cookie, nothing about the person. Read by the worker (measure.ts) when the
// server measures its own funnel; otherwise it is only kept.
import { pool } from "./auth";

export const LABELS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const;
export type Source = Partial<Record<(typeof LABELS)[number], string>>;

export async function ensureSignupSources() {
  await pool.query(`CREATE TABLE IF NOT EXISTS "signupSource" (
    "userId" text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
    source jsonb NOT NULL
  )`);
}

/** The labels of an address, short ones only. */
export function sourceOf(query: string): Source | null {
  const q = new URLSearchParams(query), s: Source = {};
  for (const k of LABELS) { const v = q.get(k)?.trim(); if (v) s[k] = v.slice(0, 100); }
  return Object.keys(s).length ? s : null;
}

export const keepSource = (userId: string, s: Source) =>
  pool.query(`INSERT INTO "signupSource" ("userId", source) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, JSON.stringify(s)]);

/** Accounts made since then: their id, when, and from where. Never a name or an email. */
export async function signupsSince(since: Date) {
  const { rows } = await pool.query<{ id: string; at: Date; source: Source | null }>(
    `SELECT u.id, u."createdAt" AS at, s.source FROM "user" u LEFT JOIN "signupSource" s ON s."userId" = u.id WHERE u."createdAt" >= $1 ORDER BY u."createdAt"`, [since]);
  return rows;
}
