import { expect, test } from "bun:test";
import { waiting } from "./wait";

const at = (min: number) => new Date(min * 60_000).toISOString();
const rec = (over: object) => ({ started_at: at(0), ended_at: at(80), transcript: "live" as const, uploaded_at: null, failed: null, ...over });
const after = (min: number, over = {}) => waiting(rec(over), min * 60_000);

test("counts down to the notes from how long the call was, and says when it is late", () => {
  expect(after(80)).toEqual({ step: "text", minutes: 14, late: false });
  expect(after(90)).toEqual({ step: "text", minutes: 4, late: false });
  expect(after(100)).toEqual({ step: "text", minutes: 1, late: false });
  expect(after(120)).toEqual({ step: "text", minutes: 1, late: true });
});

test("then the notes, for a while after the text and the audio are in", () => {
  expect(after(94, { transcript: "final" })).toEqual({ step: "notes" });
  expect(after(96, { transcript: "final", uploaded_at: at(95) })).toEqual({ step: "notes" });
  expect(after(110, { transcript: "final", uploaded_at: at(95) })).toBeNull();
});

test("nothing is awaited while the call goes on, or once the recorder gave up", () => {
  expect(after(40, { ended_at: null })).toBeNull();
  expect(after(90, { failed: { at: at(85), reason: "other", message: null } })).toBeNull();
});
