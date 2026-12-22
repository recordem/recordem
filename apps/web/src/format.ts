import type { Translator } from "@recordem/i18n";
import type { Segment, SpeakerName } from "@recordem/sdk";

/** The day in this person's time zone, as the address and the calendar name it: 2026-12-17. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function duration(startIso: string, endIso: string | null) {
  if (!endIso) return null;
  const min = Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

export const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(r).padStart(2, "0")}`;
};

/** The class of a list of lines: a time past the first hour ("1:18:59") needs a wider column. */
export const linesClass = (lines: { start_ms: number }[]) => (lines.some((l) => l.start_ms >= 3_600_000) ? "lines hours" : "lines");

/** Which voice a line is of: "mic", "system:1", or "system" when the other side wasn't told apart. */
export const voiceOf = (s: Pick<Segment, "channel" | "speaker">) => (s.channel === "mic" ? "mic" : s.speaker ?? "system");

/** "You" for the recorder's own mic; the other side by name when the voice has one, else "Them" when it is one voice
 * or it couldn't be told whose it is, numbered when several. */
export function speakerName(t: Translator["t"], s: Pick<Segment, "channel" | "speaker">, all: Pick<Segment, "channel" | "speaker">[], names: Pick<SpeakerName, "label" | "name">[] = []) {
  if (s.channel === "mic") return t("you");
  const named = names.find((n) => n.label === s.speaker);
  if (named) return named.name;
  const voices = new Set(all.filter((x) => x.channel === "system").map((x) => x.speaker ?? "system"));
  return voices.size <= 1 || !s.speaker || s.speaker === "system" ? t("them") : t("speaker_n", { n: (s.speaker ?? "").split(":")[1] ?? "?" });
}

/** Who took an action item: kept by name, or as a voice nobody had named ("system:1"). */
export const isVoice = (owner: string) => /^(mic|system(:|$))/.test(owner);

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
/** "Ana, Bruno, Carla", first names when nobody shares one, at most `max`. */
export function peopleLine(tr: Translator, people: string[], max = 4) {
  const firsts = people.map(first);
  const short = people.map((p, i) => (firsts.indexOf(firsts[i]!) === i && firsts.lastIndexOf(firsts[i]!) === i ? firsts[i]! : p));
  return short.length > max ? tr.t("and_more", { names: tr.names(short.slice(0, max)), n: short.length - max }) : tr.names(short);
}

/** A meeting's name: its title, else who it was with. */
export const meetingName = (tr: Translator, m: { title: string | null; people?: string[] }) =>
  m.title || (m.people?.length ? tr.t("call_with", { names: peopleLine(tr, m.people, 2) }) : tr.t("untitled"));

export const callApp = (key: string | null) =>
  key?.startsWith("meet:") ? "Google Meet" : key?.startsWith("zoom:") ? "Zoom" : key?.startsWith("teams:") ? "Teams" : null;
