import { expect, PASSWORD, signUp, test } from "../fixtures";

test("signs out, and back in with the same account", { tag: "@critical" }, async ({ page, user }) => {
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".error")).toBeVisible();

  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("No meetings in")).toBeVisible();
});

test("another person sees none of it", { tag: "@critical" }, async ({ page, user, browser }) => {
  const { meeting_id } = await user.recorded({ title: "Private talk", said: [["me", "Hello."]] });
  const other = await (await browser.newContext()).newPage();
  await signUp(other, `other+${user.email}`);
  await expect(other.getByText("No meetings in")).toBeVisible();
  await other.goto(`/m/${meeting_id}`);
  await expect(other.locator(".error")).toBeVisible();
  await expect(other.getByText("Private talk")).toHaveCount(0);
});

test("makes a key, shown once, and revokes it", async ({ page, user }) => {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Create a key" }).click();
  await page.getByLabel("Name").fill("Hiring app");
  await page.getByRole("button", { name: "Create key" }).click();
  const key = await page.locator(".secret code").innerText();
  const api = (path: string) => page.request.get(`http://localhost:39411/v1${path}`, { headers: { authorization: `Bearer ${key}` } });
  expect((await api("/meetings")).status()).toBe(200);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(key)).toHaveCount(0);

  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("No keys yet")).toBeVisible();
});
