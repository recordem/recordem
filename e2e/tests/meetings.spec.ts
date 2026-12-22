import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

const CALL = {
  title: "Weekly sync",
  said: [["me", "Let's start with the release."], ["Ana Souza", "I'll publish it on Friday."], ["Bruno Lima?", "Great."], ["Carla Dias?", "Same here."]] as [string, string][],
};

test("a recorded call shows up by itself, with its notes and who said what", { tag: "@critical" }, async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await expect(page.getByText("Summary of Weekly sync")).toBeVisible();
  await expect(page.locator(".notes li").filter({ hasText: "I'll publish it on Friday" })).toContainText("Ana Souza");
  await expect(page.locator(".transcript li")).toContainText(["Let's start", "Ana Souza", "Speaker 2", "Speaker 3"]);
});

test("a time past the first hour stays on one line", async ({ page, user }) => {
  await user.recorded({ title: "Long call", minutes: 80, said: [["me", "Hello."], ["Ana Souza", "See you next week.", 4739]] });
  await page.getByRole("link", { name: "Long call" }).click();
  const lines = async (time: string) => page.locator(".transcript").getByRole("button", { name: time, exact: true }).evaluate((b) => { const r = document.createRange(); r.selectNodeContents(b); return r.getClientRects().length; });
  await expect(page.locator(".transcript .at")).toHaveText(["0:00", "1:18:59"]);
  expect(await lines("1:18:59")).toBe(1);
});

test("a line's time plays the call from there", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.locator(".transcript").getByRole("button", { name: "0:05" }).click();
  await expect(page.locator(".transcript li.is-now")).toContainText("I'll publish it");
  expect(await page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(5);
});

test("names a voice the call app couldn't, and it stays", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.locator(".transcript").getByRole("button", { name: "Speaker 2" }).click();
  await page.getByRole("menuitemradio", { name: "Bruno Lima" }).click();
  await expect(page.locator(".transcript").getByRole("button", { name: "Bruno Lima" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".transcript").getByRole("button", { name: "Bruno Lima" })).toBeVisible();
});

test("a voice that says its name gets it", async ({ page, user }) => {
  await user.recorded({ title: "First talk", said: [["Theo Marsh?", "Hi, I'm Theo Marsh."], ["Eva Lee?", "Hello."]] });
  await page.getByRole("link", { name: "First talk" }).click();
  await expect(page.locator(".transcript").getByRole("button", { name: "Theo Marsh" })).toBeVisible();
});

test("renames a meeting, and the list follows", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("heading", { name: "Weekly sync" }).click();
  await page.getByRole("textbox", { name: "Rename" }).fill("Release plan");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "All meetings" }).click();
  await expect(page.getByRole("link", { name: "Release plan" })).toBeVisible();
});

test("deletes a meeting", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Meeting actions" }).click();
  await page.getByRole("menuitem", { name: "Delete meeting…" }).click();
  await expect(page.getByText("No meetings in")).toBeVisible();
});

test("a call going on is followed live, and can be stopped", async ({ page, user }) => {
  const { recording_id } = await user.recorded({ ...CALL, live: true });
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await expect(page.locator(".live-bar .badge")).toHaveText("Recording"); await expect(page.locator(".live-bar")).toBeVisible();
  await page.evaluate(async (id) => {
    const token = JSON.parse(localStorage.getItem("recordem.tokens")!).access;
    await fetch(`http://localhost:39411/v1/recordings/${id}/live`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ from: 4, segments: [{ start_ms: 20_000, end_ms: 22_000, channel: "mic", speaker: "mic", text: "One more thing." }] }) });
  }, recording_id);
  await expect(page.getByText("One more thing.")).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
});

test("the calendar marks each day and filters by it", async ({ page, user }) => {
  const day = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - 1, n); d.setHours(12); return d.toISOString(); };
  await user.recorded({ title: "On the 10th", at: day(10), said: [["me", "Hi."]] });
  await user.recorded({ title: "On the 20th", at: day(20), said: [["me", "Hi."]] });
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.locator(".meetings li")).toHaveCount(2);
  await page.locator(".calendar").getByRole("button", { name: /^10/ }).click();
  await expect(page.locator(".meetings li")).toHaveText([/On the 10th/]);
});

test("every screen fits a phone", async ({ page, user }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await user.recorded({ ...CALL, title: "A title long enough to need more than one line on a phone, and then some more" });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await fits();
  await page.getByRole("link", { name: "A title long enough" }).click();
  await expect(page.getByText("Summary of")).toBeVisible();
  await fits();
  await page.getByRole("link", { name: "All meetings" }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Keys" })).toBeVisible();
  await fits();
});

/** Noon of a day, `back` months ago. */
const monthsAgo = (back: number, day: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setMonth(d.getMonth() - back, day); return d.toISOString(); };
/** What the recorder sends while a call goes on. */
const send = (page: Page, method: string, path: string, body: unknown) => page.evaluate(async ([method, path, body]) => {
  const token = JSON.parse(localStorage.getItem("recordem.tokens")!).access;
  const res = await fetch(`http://localhost:39411/v1${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
}, [method, path, JSON.stringify(body)]);
/** The screen has drawn what it was told. */
const drawn = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test("an action item says who took it by name, also when the voice is named later", async ({ page, user }) => {
  await user.recorded({ title: "First talk", said: [["Theo Marsh?", "I'm Theo Marsh. I'll send the plan."], ["Eva Lee?", "I'll book the room."]] });
  await page.getByRole("link", { name: "First talk" }).click();
  await page.locator(".transcript").getByRole("button", { name: "Speaker 2" }).click();
  await page.getByRole("menuitemradio", { name: "Eva Lee" }).click();
  await expect(page.locator(".transcript").getByRole("button", { name: "Eva Lee" })).toBeVisible();
  await expect(page.locator(".notes > ul li").filter({ hasText: "send the plan" })).toContainText("Theo Marsh");
  await expect(page.locator(".notes > ul li").filter({ hasText: "book the room" })).toContainText("Eva Lee");
});

test("nobody is said to have been silent while a voice has no name", async ({ page, user }) => {
  await user.recorded({ title: "First talk", said: [["me", "Hello."], ["Bruno Lima?", "Great."], ["Carla Dias?", "Same here."]] });
  await page.getByRole("link", { name: "First talk" }).click();
  await expect(page.locator(".timeline")).toContainText("Speaker 2");
  await expect(page.getByText("didn't speak")).toHaveCount(0);
});

test("a call going on is marked in the list, also when the list is opened later", async ({ page, user }) => {
  await user.recorded({ ...CALL, live: true });
  await expect(page.locator(".meetings").getByText("Recording")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Weekly sync" })).toBeVisible();
  await expect(page.locator(".meetings").getByText("Recording")).toBeVisible();
});

test("a title the call gets while it goes on shows up in the list", async ({ page, user }) => {
  const { meeting_id } = await user.recorded({ ...CALL, title: null, live: true });
  await expect(page.getByRole("link", { name: "Call with Ana, Bruno" })).toBeVisible();
  await send(page, "PATCH", `/meetings/${meeting_id}`, { title: "Release plan" });
  await expect(page.getByRole("link", { name: "Release plan" })).toBeVisible();
});

test("a new line doesn't take away someone reading what was said before", async ({ page, user }) => {
  // Scrolls at once, so there is nothing to wait for.
  await page.evaluate(() => { const go = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { go.call(this, typeof o === "object" ? { ...o, behavior: "instant" } : o); }; });
  const said = Array.from({ length: 60 }, (_, i): [string, string] => [i % 2 ? "me" : "Ana Souza", `This is line number ${i}.`]);
  const { recording_id } = await user.recorded({ title: "Weekly sync", said, live: true });
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await expect(page.getByText("line number 59.")).toBeInViewport();
  await page.getByText("line number 5.").scrollIntoViewIfNeeded();
  await send(page, "POST", `/recordings/${recording_id}/live`, { from: 60, segments: [{ start_ms: 300_000, end_ms: 302_000, channel: "mic", speaker: "mic", text: "One more thing." }] });
  await expect(page.getByText("One more thing.")).toBeAttached();
  await drawn(page);
  await expect(page.getByText("line number 5.")).toBeInViewport();
});

test("back from a meeting, the month and day are still the ones picked", async ({ page, user }) => {
  await user.recorded({ title: "On the 10th", at: monthsAgo(1, 10), said: [["me", "Hi."]] });
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.locator(".calendar").getByRole("button", { name: /^10/ }).click();
  await page.getByRole("link", { name: "On the 10th" }).click();
  await expect(page.getByRole("heading", { name: "On the 10th" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: "On the 10th" })).toBeVisible();
  await expect(page.locator(".cal-grid .picked")).toHaveText("10");
});

test("a month that answers late doesn't replace the one on screen", async ({ page, user }) => {
  await user.recorded({ title: "Last month", at: monthsAgo(1, 10), said: [["me", "Hi."]] });
  await user.recorded({ title: "The month before", at: monthsAgo(2, 10), said: [["me", "Hi."]] });
  let answer = () => {};
  const held = new Promise<void>((r) => (answer = r));
  await page.route(/\/v1\/meetings\?/, async (route) => { await held; await route.continue(); }, { times: 1 });
  const late = page.waitForRequest(/\/v1\/meetings\?/);
  await page.getByRole("button", { name: "Previous month" }).click();
  const request = await late;
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("link", { name: "The month before" })).toBeVisible();
  answer();
  await (await request.response())?.finished();
  await drawn(page);
  await expect(page.getByRole("link", { name: "The month before" })).toBeVisible();
});

test("an error goes away once the meetings load", async ({ page, user }) => {
  await user.recorded({ title: "The month before", at: monthsAgo(2, 10), said: [["me", "Hi."]] });
  await page.route(/\/v1\/meetings\?/, (route) => route.abort());
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.locator(".error")).toBeVisible();
  await page.unrouteAll();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("link", { name: "The month before" })).toBeVisible();
  await expect(page.locator(".error")).toHaveCount(0);
});

test("the day just picked can be read", async ({ page, user }) => {
  await user.recorded({ ...CALL, at: monthsAgo(1, 10) });
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.locator(".calendar").getByRole("button", { name: /^10/ }).click();
  const contrast = () => page.locator(".cal-grid .picked").evaluate((el) => {
    const light = (css: string) => {
      const [r, g, b] = css.match(/[\d.]+/g)!.map((n) => { const c = Number(n) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [light(getComputedStyle(el).color), light(getComputedStyle(el).backgroundColor)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  await expect.poll(contrast).toBeGreaterThan(4.5);
});

test("a long word in a title fits a phone", async ({ page, user }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await user.recorded({ ...CALL, title: "customer_interview_notes_december_final_version" });
  await page.getByRole("link", { name: "customer_interview" }).click();
  await expect(page.getByText("Summary of")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("changing the audio track stays at the same moment", async ({ page, user }) => {
  const { recording_id } = await user.recorded(CALL);
  await page.evaluate(async (id) => {
    const headers = { authorization: `Bearer ${JSON.parse(localStorage.getItem("recordem.tokens")!).access}` };
    const tracks = `http://localhost:39411/v1/recordings/${id}/tracks`;
    const audio = await (await fetch(`${tracks}/mix`, { headers })).arrayBuffer();
    await fetch(`${tracks}/mic_hq`, { method: "PUT", headers: { ...headers, "content-type": "audio/flac" }, body: audio });
  }, recording_id);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.locator(".transcript").getByRole("button", { name: "0:05" }).click();
  await expect(page.locator(".transcript li.is-now")).toContainText("I'll publish it");
  const before = await page.locator("audio").getAttribute("src");
  await page.getByLabel("Audio").selectOption("mic_hq");
  await expect(page.locator("audio")).not.toHaveAttribute("src", before!);
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(5);
});

test("the link back to the list keeps the month and day, also after a reload", async ({ page, user }) => {
  await user.recorded({ title: "On the 10th", at: monthsAgo(1, 10), said: [["me", "Hi."]] });
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.locator(".calendar").getByRole("button", { name: /^10/ }).click();
  await page.getByRole("link", { name: "On the 10th" }).click();
  await expect(page.getByRole("heading", { name: "On the 10th" })).toBeVisible();
  await page.reload();
  await page.getByRole("link", { name: "All meetings" }).click();
  await expect(page.locator(".cal-grid .picked")).toHaveText("10");
});

test("an address with a month that doesn't exist still shows the calendar", async ({ page, user }) => {
  await page.goto("/?on=2026-13-01");
  await expect(page.getByRole("button", { name: "Previous month" })).toBeVisible();
});

test("a call whose recorder went silent stops being live in a list left open", async ({ page, user }) => {
  await page.clock.install();
  await page.reload();
  const { recording_id } = await user.recorded({ ...CALL, live: true });
  await expect(page.locator(".meetings").getByText("Recording")).toBeVisible();
  await send(page, "POST", `/recordings/${recording_id}/live`, { from: 3, segments: [{ start_ms: 15_000, end_ms: 16_000, channel: "mic", speaker: "mic", text: "One more thing." }] });
  // Two minutes later, as the api says it then.
  await page.route(/\/v1\/meetings\?/, async (route) => {
    const response = await route.fetch(), json = await response.json();
    await route.fulfill({ response, json: { ...json, items: json.items.map((m: object) => ({ ...m, live: false })) } });
  });
  await page.clock.runFor(3 * 60_000);
  await expect(page.locator(".meetings").getByText("Recording")).toHaveCount(0);
});

test("finds what was said, and opens the meeting there", async ({ page, user }) => {
  await user.recorded({ ...CALL, at: monthsAgo(1, 10) });
  await user.recorded({ title: "Another talk", said: [["me", "Nothing to see here."]] });
  await page.getByRole("textbox", { name: "Search or ask your meetings" }).fill("friday");
  const hit = page.locator(".hit").filter({ hasText: "0:05" });
  await expect(hit.locator("mark")).toHaveText("Friday");
  await expect(page.getByText("Another talk")).toHaveCount(0);
  await hit.click();
  await expect(page.locator(".transcript li.is-now")).toContainText("I'll publish it on Friday.");
  await page.goBack();
  await expect(page.getByRole("textbox", { name: "Search or ask your meetings" })).toHaveValue("friday");
  await page.getByRole("textbox", { name: "Search or ask your meetings" }).fill("zebra");
  await expect(page.getByText('Nothing found for "zebra"')).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("link", { name: "Another talk" })).toBeVisible();
});

test("the list says who each meeting was with", async ({ page, user }) => {
  await user.recorded(CALL);
  await user.recorded({ title: null, said: [["Theo Marsh", "Hi."], ["me", "Hello."]] });
  await expect(page.getByRole("link", { name: "Weekly sync" })).toContainText("Ana, Bruno, Carla");
  await expect(page.getByRole("link", { name: "Call with Theo" })).toBeVisible();
});

test("the timeline plays from a click, and shows only one person", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  const track = page.locator(".tl-row", { hasText: "Ana Souza" }).locator(".tl-track");
  const box = (await track.boundingBox())!;
  await track.click({ position: { x: box.width * 0.3, y: 10 } });
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(15);
  await page.locator(".timeline").getByRole("button", { name: "Ana Souza" }).click();
  await expect(page.locator(".transcript li")).toHaveCount(1);
  await expect(page.locator(".transcript li")).toContainText("I'll publish it");
  await page.getByRole("button", { name: "Show everyone" }).click();
  await expect(page.locator(".transcript li")).toHaveCount(4);
});

test("copies the notes", async ({ page, context, user }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("button", { name: "Copy notes" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("Weekly sync");
  expect(text).toMatch(/- Ana Souza: .*Friday/);
});

test("a recording without a transcript can still be played", async ({ page, user }) => {
  const { recording_id } = await user.recorded(CALL);
  await page.route(`**/recordings/${recording_id}/transcript`, (route) => route.fulfill({ status: 404, json: { error: "not_found", message: "transcript not found" } }));
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await expect(page.getByText("No transcript for this recording.")).toBeVisible();
  await expect(page.locator("audio")).toHaveAttribute("controls", "");
});

test("a search opens the moment also when the audio comes later, and a short answer inside someone's line", async ({ page, user }) => {
  await user.recorded({ title: "Weekly sync", said: [["Ana Souza", "The review is done and I will explain why."], ["me", "Perfect, zebra."], ["Ana Souza", "So we publish on Friday."]] });
  await page.route("**/tracks/*/url", async (route) => { await page.locator(".transcript li").first().waitFor(); await route.continue(); });
  await page.getByRole("textbox", { name: "Search or ask your meetings" }).fill("zebra");
  await page.locator(".hit").filter({ hasText: "0:05" }).click();
  await expect(page.locator(".transcript li.is-now")).toContainText("zebra");
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(5);
});
