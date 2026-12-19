import { expect, test } from "../fixtures";

const CALL = { title: "Weekly sync", said: [["me", "Let's start with the release."], ["Ana Souza", "I'll publish it on Friday."]] as [string, string][] };

test("a link shows only the notes, the transcript when asked for, and nothing once turned off", { tag: "@critical" }, async ({ page, user, browser }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const url = await page.getByRole("textbox", { name: "Copy link" }).inputValue();

  // Someone else, without an account.
  const guest = await (await browser.newContext({ locale: "pt-BR", viewport: { width: 390, height: 844 } })).newPage();
  const asked: string[] = [];
  guest.on("request", (r) => asked.push(r.url()));
  await guest.goto(url);
  await expect(guest.getByRole("heading", { name: "Weekly sync" })).toBeVisible();
  await expect(guest.getByText("Summary of Weekly sync")).toBeVisible();
  await expect(guest.getByRole("heading", { name: "Combinados" })).toBeVisible();   // in the guest's language
  await expect(guest.locator(".notes li").filter({ hasText: "publish it on Friday" })).toContainText("Ana Souza");
  await expect(guest.locator(".transcript, .timeline")).toHaveCount(0);
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(asked.filter((u) => /\/tracks\/|\/v1\/(meetings|recordings)/.test(u))).toEqual([]);

  const saved = page.waitForResponse((r) => r.url().endsWith("/share") && r.request().method() === "PUT");
  await page.getByRole("checkbox", { name: "Include the transcript" }).click();
  expect((await saved).ok()).toBe(true);
  await guest.reload();
  await expect(guest.locator(".transcript")).toContainText("Let's start with the release.");
  await expect(guest.locator(".timeline")).toContainText("Ana Souza");

  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByRole("button", { name: "Create link" })).toBeVisible();
  await guest.reload();
  await expect(guest.getByText("Este link não funciona mais")).toBeVisible();
  await expect(guest.getByText("Weekly sync")).toHaveCount(0);
});

test("search engines are told to leave shared meetings alone", async ({ request }) => {
  const res = await request.get("http://localhost:39412/s/some-token-of-a-meeting-x");
  expect(res.headers()["x-robots-tag"]).toBe("noindex");
  expect(res.headers()["referrer-policy"]).toBe("no-referrer");
});

test("a server that doesn't answer isn't taken for a meeting that isn't shared", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Weekly sync" }).click();
  await page.route("**/share", (route) => route.abort());
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create link" })).toHaveCount(0);
  await page.unrouteAll();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Create link" })).toBeVisible();
});
