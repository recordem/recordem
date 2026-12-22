import { expect, test } from "bun:test";
import { said } from "./said";

const line = (speaker: string | null, start_ms: number, ms: number, text = "Something") =>
  ({ start_ms, end_ms: start_ms + ms, channel: speaker === "mic" ? "mic" as const : "system" as const, speaker, text });
const name = (label: string, name: string) => ({ label, name, source: "platform" as const });
const speakers = [name("mic", "Bruno Lima"), name("system:1", "Ana Souza")], BOTH = ["Ana Souza", "Bruno Lima"];
const read = (segments: ReturnType<typeof line>[], attendees = BOTH, status: "live" | "final" = "final") =>
  said({ status, segments, speakers }, attendees).map((s) => [s.speaker, s.text]);

test("once everyone has a name, hums and scraps under someone's words are nobody's lines", () => {
  expect(read([
    line("mic", 0, 9_000, "The plan is this."), line("system:2", 2_000, 700, "Thank you."), line("system:2", 8_800, 900, "Exactly."),
    line("system:2", 12_000, 700, "Mm-hmm, mm-hmm."), line(null, 14_000, 600, "Uhum."), line("system:1", 20_000, 9_000, "Uh-huh, good."),
  ])).toEqual([["mic", "The plan is this."], [null, "Exactly."], ["system:1", "Uh-huh, good."]]);
});

test("a voice stays one when someone listed has no name yet, or it really talks", () => {
  expect(read([line("system:2", 0, 700, "Uh-huh.")], [...BOTH, "Carla Dias"])).toEqual([["system:2", "Uh-huh."]]);
  expect(read([line("system:2", 0, 700, "Uh-huh."), line("system:2", 5_000, 8_000)])).toEqual([["system:2", "Uh-huh."], ["system:2", "Something"]]);
  expect(read([line("system:2", 0, 700, "Uh-huh.")], [])).toEqual([["system:2", "Uh-huh."]]);
});

test("a draft is given whole, since its lines are counted", () => {
  expect(read([line("system:2", 0, 700, "Uh-huh.")], BOTH, "live")).toEqual([["system:2", "Uh-huh."]]);
});
