import { expect, test } from "bun:test";
import { translator } from "@recordem/i18n";
import { moments, team } from "./team";

const from = new Date("2026-12-20T00:00:00Z"), old = "2026-12-01T00:00:00Z", now = "2026-12-20T10:00:00Z";
const person = (i: number, at = old, source: Record<string, string> | null = null) => ({ id: `user-${i}`, at, source });

test("off without a token and a chat", () => {
  expect(team({ TELEGRAM_BOT_TOKEN: "t" }, {} as never, { authUrl: "", authSecret: "s" })).toBeNull();
});

test("tells what is new, by number, and nothing from before", () => {
  const all = [...Array.from({ length: 9 }, (_, i) => person(i + 1)), person(10, now, { utm_source: "instagram" })];
  const out = moments(translator("pt"), all, [
    { event: "first_meeting", id: "user-3", at: old, seen: old },
    { event: "first_meeting", id: "user-10", at: now, seen: now },
  ], 12, 9, from);
  expect(out.map((m) => m.text)).toEqual([
    "🎉 Pessoa nova: a nº 10, veio de instagram", "🎙️ A pessoa nº 10 gravou a primeira chamada", "🏆 10 pessoas no Recordem!", "🏆 10 chamadas gravadas com o Recordem!",
  ]);
  expect(out.map((m) => m.text).join()).not.toContain("user-");
});
