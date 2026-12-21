import { expect, signUp, test } from "../fixtures";

test("your dictations, newest first: found by their words, played again, copied and deleted", async ({ page, user, context }) => {
  await user.dictated({ text: "Pode ser na quinta às três?", app: "Slack", language: "pt", at: new Date(Date.now() - 60_000).toISOString() });
  await user.dictated({ text: "Write a test for the export with a 2 GB file.", app: "Claude", audio: false });
  await page.getByRole("link", { name: "Dictations" }).click();
  const items = page.locator(".dictation");
  await expect(items).toHaveCount(2);
  const [last, first] = [items.first(), items.last()];
  await expect(last).toContainText("Write a test for the export");
  await expect(last).toContainText("in Claude");
  await expect(last.getByText("Text only")).toBeVisible();
  await expect(last.getByRole("button", { name: "Play" })).toHaveCount(0);
  await expect(first).toContainText("in Slack · PT");

  await first.getByRole("button", { name: "Play" }).click();
  await expect(first.getByRole("button", { name: "Pause" })).toBeVisible();
  await first.getByRole("button", { name: "Pause" }).click();

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await first.getByRole("button", { name: "Copy" }).click();
  await expect(first.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Pode ser na quinta às três?");

  const search = page.getByRole("textbox", { name: "Search your dictations" });
  await search.fill("quinta");
  await expect(page).toHaveURL(/\/dictations\?q=quinta$/);
  await expect(items).toHaveCount(1);
  await expect(items.locator("mark")).toHaveText("quinta");
  await search.fill("sexta");
  await expect(page.getByText('Nothing found for "sexta"')).toBeVisible();
  await search.fill("");
  await expect(items).toHaveCount(2);

  await last.getByRole("button", { name: "Delete" }).click();
  await last.getByRole("button", { name: "Delete it?" }).click();
  await expect(items).toHaveCount(1);
  await page.reload();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Pode ser na quinta");
});

test("another person sees none of your dictations", async ({ user, browser }) => {
  await user.dictated({ text: "Only mine to read" });
  const other = await (await browser.newContext()).newPage();
  await signUp(other, `other+${user.email}`);
  await other.getByRole("link", { name: "Dictations" }).click();
  await expect(other.getByText("Nothing dictated yet")).toBeVisible();
  await expect(other.getByText("Only mine to read")).toHaveCount(0);
});
