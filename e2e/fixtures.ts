// `user`: a person of the test's own, signed up through the portal as anyone would, so tests never share data.
import { test as base, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

export const PASSWORD = "e2e-password-1";

type Dictated = { text: string; app?: string | null; language?: string; at?: string; duration_ms?: number; audio?: boolean };
type Call = { title?: string | null; said?: [who: string, text: string, at?: number][]; minutes?: number; at?: string; app?: string; live?: boolean };
export type User = {
  email: string;
  /** A call the recorder sent (recorder.js). */
  recorded: (call: Call) => Promise<{ meeting_id: string; recording_id: string }>;
  /** A dictation the Mac app sent (recorder.js). */
  dictated: (d: Dictated) => Promise<{ id: string }>;
};

export async function signUp(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill("Me Myself");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
}

export async function signOut(page: Page) {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
}

export const test = base.extend<{ user: User }>({
  user: async ({ page }, use) => {
    await page.addInitScript({ path: "recorder.js" });
    const email = `e2e+${randomUUID()}@recordem.dev`;
    await signUp(page, email);
    await use({ email, recorded: (call) => page.evaluate((c) => (window as any).recorded(c), call), dictated: (d) => page.evaluate((x) => (window as any).dictated(x), d) });
  },
});
export { expect };
