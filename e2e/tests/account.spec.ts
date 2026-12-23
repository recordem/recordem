import { createHmac } from "node:crypto";
import { expect, PASSWORD, signOut, signUp, test } from "../fixtures";

test("signs out, and back in with the same account", { tag: "@critical" }, async ({ page, user }) => {
  await signOut(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("That email and password don't match.");

  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("No meetings in")).toBeVisible();
});

test("who signed in to the Mac app in this browser isn't asked again in the portal", async ({ page, user }) => {
  const { meeting_id } = await user.recorded({ title: "Weekly sync", said: [["me", "Hello."]] });
  // What the app's sign-in leaves: the identity provider's session, and nothing of the portal's.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto(`/m/${meeting_id}`);
  await expect(page.getByText("Weekly sync").first()).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/m/${meeting_id}$`));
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

test("signs in on a page left open for more than ten minutes", async ({ page, user }) => {
  await signOut(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Email").waitFor();
  // The page's address as it is ten minutes later: signed by the server (compose.test.yaml's secret), past its `exp`.
  const url = new URL(page.url());
  url.searchParams.delete("sig");
  url.searchParams.set("exp", String(Math.floor(Date.now() / 1000) - 1));
  const signed = new URLSearchParams([...url.searchParams].sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : 1)));
  url.searchParams.set("sig", createHmac("sha256", "test-only-secret-0123456789abcdef0123").update(signed.toString()).digest("base64"));
  await page.goto(url.href);

  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
});

test("going back after signing in isn't an error", async ({ page, user }) => {
  await page.goBack();
  await expect(page).not.toHaveURL(/\/callback/);
});

test("signing out signs out the other tabs", async ({ page, user, context }) => {
  await user.recorded({ title: "Private talk", said: [["me", "Hello."]] });
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByRole("link", { name: "Private talk" })).toBeVisible();
  await signOut(page);
  await expect(other.getByRole("link", { name: "Private talk" })).toHaveCount(0);
});

test("an hour later, with another tab open, a new title is kept", async ({ page, user, context }) => {
  await user.recorded({ title: "Weekly sync", said: [["me", "Hello."]] });
  await page.getByRole("link", { name: "Weekly sync" }).click();
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByRole("link", { name: "Weekly sync" })).toBeVisible();
  // The access token is about to expire in both tabs; the other one renews it first.
  await context.clock.install({ time: Date.now() + 59.5 * 60_000 });
  const renewed = other.waitForResponse(/oauth2\/token/);
  await other.getByRole("button", { name: "Previous month" }).click();
  await renewed;
  await page.getByRole("heading", { name: "Weekly sync" }).click();
  await page.getByRole("textbox", { name: "Rename" }).fill("Release plan");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Release plan" })).toBeVisible();
});

test("a key that couldn't be copied isn't called copied", async ({ page, user }) => {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Create a key" }).click();
  await page.getByLabel("Name").fill("Hiring app");
  await page.getByRole("button", { name: "Create key" }).click();
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")); });
  await page.getByRole("button", { name: "Copy" }).click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(page.getByRole("button", { name: "Copied" })).toHaveCount(0);
});

test("signing in as someone else leaves nothing of the first person in the other tabs", async ({ page, user, context }) => {
  await signOut(page);
  await signUp(page, `second+${user.email}`);
  await user.recorded({ title: "Private talk", said: [["me", "Hello."]] });
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByRole("link", { name: "Private talk" })).toBeVisible();
  // Back to the form, and in as the first person without signing out.
  await page.goBack();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(other.getByRole("link", { name: "Private talk" })).toHaveCount(0);
});

// A refresh the server answered but whose answer never arrived (the tab reloaded or the laptop slept mid-request): the
// next one sends the same, already used refresh token. That must not end the session, nor the one on another device.
test("a refresh sent twice keeps the person signed in, here and on another device", { tag: "@critical" }, async ({ page, user, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Sign in" }).click();
  await other.getByLabel("Email").fill(user.email);
  await other.getByLabel("Password").fill(PASSWORD);
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.getByRole("link", { name: "Settings" })).toBeVisible();

  const refreshToken = (p: typeof page) => p.evaluate(() => JSON.parse(localStorage.getItem("recordem.tokens")!).refresh as string);
  const refresh = (token: string) => page.request.post("http://localhost:39410/api/auth/oauth2/token", {
    form: { grant_type: "refresh_token", refresh_token: token, client_id: "recordem-web", resource: "http://localhost:39411" },
  });
  const here = await refreshToken(page);
  const lost = await refresh(here);
  expect(lost.status(), await lost.text()).toBe(200);
  const again = await refresh(here);
  expect(again.status(), await again.text()).toBe(200);
  expect((await again.json()).refresh_token).toBe((await lost.json()).refresh_token);

  const there = await refresh(await refreshToken(other));
  expect(there.status(), await there.text()).toBe(200);
});
