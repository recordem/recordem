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

test("a line's time plays the call from there", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("button", { name: "0:05" }).click();
  await expect(page.locator(".transcript li.now")).toContainText("I'll publish it");
  expect(await page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThanOrEqual(5);
});

test("names a voice the call app couldn't, and it stays", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("button", { name: "Speaker 2" }).click();
  await page.getByRole("menuitemradio", { name: "Bruno Lima" }).click();
  await expect(page.getByRole("button", { name: "Bruno Lima" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Bruno Lima" })).toBeVisible();
});

test("a voice that says its name gets it", async ({ page, user }) => {
  await user.recorded({ title: "First talk", said: [["Dave Newman?", "Hi, I'm Dave Newman."], ["Eva Lee?", "Hello."]] });
  await page.getByRole("link", { name: "First talk" }).click();
  await expect(page.getByRole("button", { name: "Dave Newman" })).toBeVisible();
});

test("renames a meeting, and the list follows", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("heading", { name: "Weekly sync" }).click();
  await page.getByRole("textbox").fill("Release plan");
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
  await expect(page.getByText("● Recording")).toBeVisible();
  await page.evaluate(async (id) => {
    const token = JSON.parse(localStorage.getItem("recordem.tokens")!).access;
    await fetch(`http://localhost:39411/v1/recordings/${id}/live`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ from: 4, segments: [{ start_ms: 20_000, end_ms: 22_000, channel: "mic", speaker: "mic", text: "One more thing." }] }) });
  }, recording_id);
  await expect(page.getByText("One more thing.")).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByRole("button", { name: "Asked to stop…" })).toBeVisible();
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
