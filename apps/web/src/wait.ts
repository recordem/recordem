// What is still to come after a call: the final text, written on the Mac that recorded, then the notes, by the server.
import type { Recording } from "@recordem/sdk";

const MIN = 60_000;
/** How long the final text takes, as a part of the call (14 to 18% on an Apple Silicon Mac, Dec 2026), and the notes after it. */
const TEXT = 0.16, NOTES_MS = MIN;
/** Notes that didn't come by then won't. */
const GIVE_UP_MS = 10 * MIN, DAY = 24 * 60 * MIN;

export type Wait = { step: "text"; /** Until the notes. */ minutes: number; late: boolean } | { step: "notes" };

export function waiting(rec: Pick<Recording, "started_at" | "ended_at" | "transcript" | "uploaded_at" | "failed">, now: number): Wait | null {
  if (!rec.ended_at || rec.failed) return null;
  const ended = Date.parse(rec.ended_at), length = ended - Date.parse(rec.started_at), since = now - ended;
  if (rec.transcript !== "final") return { step: "text", minutes: Math.max(1, Math.ceil((length * TEXT + NOTES_MS - since) / MIN)), late: since > Math.max(GIVE_UP_MS, 0.4 * length) };
  // The audio goes up after the text: until it is in, the text has just arrived.
  return (rec.uploaded_at ? now - Date.parse(rec.uploaded_at) < GIVE_UP_MS : since < DAY) ? { step: "notes" } : null;
}
