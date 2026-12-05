import { expect, test } from "../fixtures";

test("the Agents page: each Copy button copies what is next to it, also on a phone", async ({ page, context, user }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Agents" }).click();
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
  const boxes = page.locator(".copy");
  await expect(boxes.first().locator("code")).toHaveText("http://localhost:39414/mcp");
  for (const box of await boxes.all()) {
    if (!(await box.isVisible())) await box.locator("xpath=ancestor::details/summary").click();
    await box.getByRole("button").click();
    await expect(box.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await box.locator("code").innerText());
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

// What the official MCP SDK's client sends when it isn't told otherwise: no application_type. Cursor returns to localhost.
for (const redirect of ["http://127.0.0.1:39499/callback", "http://localhost:8787/callback"]) {
  test(`an MCP client on this computer can register itself, returning to ${redirect}`, async ({ request }) => {
    const res = await request.post("http://localhost:39410/api/auth/oauth2/register", {
      data: { client_name: "An MCP client", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
    });
    expect(res.status(), await res.text()).toBe(201);
  });
}
