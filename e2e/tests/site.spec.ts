import { expect, signOut, test } from "../fixtures";

const SITE = "http://localhost:39415";

test("the landing page offers the app to who is signed in, and signing in to who isn't", async ({ page, user, context }) => {
  const site = await context.newPage();
  const top = site.getByRole("banner");
  await site.goto(SITE);
  await expect(top.getByRole("link", { name: "Open app" })).toBeVisible();
  await expect(top.getByRole("link", { name: "Sign in" })).toHaveCount(0);

  await signOut(page);
  await site.reload();
  await expect(top.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(top.getByRole("link", { name: "Open app" })).toHaveCount(0);
});
