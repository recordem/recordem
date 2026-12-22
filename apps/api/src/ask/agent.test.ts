import { expect, it } from "bun:test";
import { citer } from "./agent";
import type { Call } from "./calls";

const call = { ref: "3fa85f64", recordingId: "3fa85f64-0000", meetingId: "m1", title: "Pilot", startedAt: new Date(0) } as Call;
const calls = { byRef: new Map([[call.ref, call]]), line: async (_: Call, ms: number) => (ms < 600_000 ? ms : null) };

/** The text as shown, the marks arriving in pieces of n characters. */
async function shown(text: string, n: number) {
  const c = citer(calls, () => {});
  let out = "";
  for (let i = 0; i < text.length; i += n) out += await c.push(text.slice(i, i + n));
  return { out: out + c.end(), times: c.citations.map((x) => x.start_ms) };
}

it("turns marks into numbered citations, however the text is cut", async () => {
  const text = "It is 1,900. {3fa85f64@1:05} Three months {3fa85f64@1:05, 2:00}{3fa85f64}.";
  for (const n of [1, 3, 7, 100]) expect(await shown(text, n)).toEqual({ out: "It is 1,900. [^1] Three months [^1][^2][^3].", times: [65_000, 120_000, null] });
});

it("leaves out marks of no call, of a moment without words, and cut short", async () => {
  expect((await shown("a {deadbeef@1:00}b {3fa85f64@20:00}c {3fa85f6", 4)).out).toBe("a b c ");
});
