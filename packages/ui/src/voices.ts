// Which color each person of a call gets: you are always the first, the others take the next ones in the order they
// first spoke, and start over after the sixth. Never red: red is recording.
export const VOICES = 6;
export const voiceClass = (n: number) => `v${n === 0 ? 1 : ((n - 1) % (VOICES - 1)) + 2}`;

/** The class of each name, `you` first. */
export function voices(names: string[], you?: string): Map<string, string> {
  const out = new Map<string, string>();
  if (you !== undefined) out.set(you, voiceClass(0));
  let n = 1;
  for (const name of names) if (!out.has(name)) out.set(name, voiceClass(n++));
  return out;
}
export const initial = (name: string) => (name.trim()[0] ?? "?").toUpperCase();
