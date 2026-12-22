import { expect, test } from "bun:test";
import { people } from "./views";

const line = (speaker: string, ms: number) => ({ start_ms: 0, end_ms: ms, channel: speaker === "mic" ? "mic" as const : "system" as const, speaker, text: "…" });
const name = (label: string, name: string) => ({ label, name, source: "platform" as const });
const SPEAKERS = [name("mic", "Bruno Lima"), name("system:1", "Ana Souza")];
const voices = (lines: ReturnType<typeof line>[], attendees: string[]) => people(lines, SPEAKERS, attendees).map((s) => s.speaker);

test("once everyone in the call has a name, a few uh-huhs aren't one more person", () => {
  const lines = [line("mic", 9_000), line("system:1", 9_000), line("system:2", 700), line("system:2", 2_400)];
  expect(voices(lines, ["Ana Souza", "Bruno Lima"])).toEqual(["mic", "system:1", null, null]);
});

test("a voice stays one when someone listed has no name yet, or it really talks", () => {
  expect(voices([line("system:2", 700)], ["Ana Souza", "Bruno Lima", "Carla Dias"])).toEqual(["system:2"]);
  expect(voices([line("system:2", 700), line("system:2", 8_000)], ["Ana Souza", "Bruno Lima"])).toEqual(["system:2", "system:2"]);
  expect(voices([line("system:2", 700)], [])).toEqual(["system:2"]);
});
