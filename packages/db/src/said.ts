// What was said in a call, without the lines that are nobody's.
import type { Segment, SpeakerName } from "./schema";

/** A voice that talks says something longer than this at least once. */
const MOMENT_MS = 3_000;
/** "Mm-hmm", "uh-huh", "aham": sounds, in any language. */
const HUM = /^(h?m+h?m*|u+h+u*m?|h+u+[hm]+|a+h+a*m?|o+h+|e+h+|h+m+)$/i;
const hums = (text: string) => { const ws = text.match(/\p{L}+/gu) ?? []; return ws.every((w) => HUM.test(w)); };

/** The lines of a final transcript as they are read. Once everyone the call listed has a name, what is left of the other
 * side and never says more than a moment isn't one more person: it is the bits of sound the recorder couldn't tell the voice
 * of ("uh-huh" under someone else), and speech to text makes words even of noise there. Those that are only a hum, or
 * under someone else's words, are left out; the others stay, with no speaker. Someone unlisted who does talk (two people at one
 * computer) stays a voice. What was recorded isn't changed. A draft is given whole: its lines are counted (`from`). */
export function said(t: { status: "live" | "final"; segments: Segment[]; speakers: SpeakerName[] }, attendees: string[]): Segment[] {
  const { segments, speakers } = t;
  const named = new Set(speakers.map((s) => s.name)), labels = new Set(speakers.map((s) => s.label));
  if (t.status !== "final" || attendees.length < 2 || !attendees.every((a) => named.has(a))) return segments;
  const talks = new Set(segments.filter((s) => s.end_ms - s.start_ms > MOMENT_MS).map((s) => s.speaker ?? null));
  const nobody = (s: Segment) => s.channel === "system" && !labels.has(s.speaker ?? "") && !talks.has(s.speaker ?? null);
  const others = segments.filter((s) => !nobody(s));
  const under = (s: Segment) => others.some((o) => 2 * (Math.min(s.end_ms, o.end_ms) - Math.max(s.start_ms, o.start_ms)) >= s.end_ms - s.start_ms);
  return segments.flatMap((s) => (!nobody(s) ? [s] : hums(s.text) || under(s) ? [] : [{ ...s, speaker: null }]));
}
