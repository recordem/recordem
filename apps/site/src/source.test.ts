import { expect, test } from "bun:test";
import { labels } from "./source";

test("a campaign's labels go along, and nothing else of the address", () => {
  expect(labels("https://recordem.dev/pt?utm_source=share&utm_medium=referral&email=a@b.c", "https://app.recordem.dev/")).toBe("utm_source=share&utm_medium=referral");
});
test("without labels, the network that linked here", () => {
  expect(labels("https://recordem.dev/", "https://t.co/x")).toBe("utm_source=x&utm_medium=referral");
  expect(labels("https://recordem.dev/", "https://blog.example/post?id=1")).toBe("utm_source=blog.example&utm_medium=referral");
});
test("typed, or from one of our own pages: nothing", () => {
  expect(labels("https://recordem.dev/", "")).toBe("");
  expect(labels("https://recordem.dev/es", "https://recordem.dev/")).toBe("");
  expect(labels("https://recordem.dev/", "https://app.recordem.dev/settings")).toBe("");
});
