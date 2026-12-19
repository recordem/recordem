import { expect, test } from "bun:test";
import { config, messages } from "./measure";

test("off unless the server says where to send", () => {
  expect(config({ INTERNAL_SECRET: "x" })).toBeNull();
  expect(config({ MEASUREMENT_URL: "http://m", MEASUREMENT_KEY: "k", INTERNAL_SECRET: "x" })).not.toBeNull();
});

test("says what happened and when, and not who", () => {
  const at = "2026-12-17T13:15:00.000Z";
  const out = messages([{ id: "user-1", at, source: { utm_source: "share", utm_medium: "referral" } }], [{ event: "first_meeting", id: "user-1", at }], [{ id: "user-1", day: "2026-12-17", at }]);
  expect(out.map((m) => m.event ?? m.type)).toEqual(["identify", "signup", "referred_signup", "first_meeting", "active_day"]);
  expect(new Set(out.map((m) => m.userId)).size).toBe(1);
  expect(JSON.stringify(out)).not.toContain("user-1");
  expect(new Set(out.map((m) => m.messageId)).size).toBe(out.length);
  expect(out.every((m) => m.messageId.length <= 128)).toBe(true);
});
