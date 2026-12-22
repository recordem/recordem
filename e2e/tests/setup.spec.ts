// The Mac app's first setup: its real page (apps/recorder/ui), with a stand-in for the Rust side that answers as it does.
import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Mounted there by compose.test.yaml; from a checkout, where it is. */
const UI = ["recorder-ui", "../apps/recorder/ui"].find((d) => existsSync(join(d, "index.html")))!;
const TYPES: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2" };

/** What the app would say, changed by what the page asks of it and by the test (`app(...)`). */
function rust() {
  const w = window as any, on: Record<string, ((e: unknown) => void)[]> = {}, tell = (name: string, payload?: unknown) => on[name]?.forEach((f) => f({ payload }));
  const s = { app: "Recordem", dev: false, version: "1", lang: "en", system: "en", step: "sign_in", onboarded: false,
    permissions: ["microphone", "system_audio", "accessibility"].map((id) => ({ id, status: "not_asked", required: id !== "accessibility" })),
    models: { done: 200e6, total: 500e6, error: null }, recording: null, recent: [], waiting: 0, nobodys: 0, kept: false, blind: null, card: null, update: null,
    dictation: { on: false, shortcut: "Alt+Space", problem: null as string | null } };
  const config = { api_url: "", auth_url: "", web_url: "", dictation: { on: false, shortcut: "Alt+Space", fillers: true, words: "", send: true, send_audio: true } };
  const x = { s, config, history: [] as { text: string; at: string }[], ready: false, asked: [] as [string, any][], tell };
  w.rust = x;
  const DO: Record<string, (a: any) => unknown> = {
    state: () => structuredClone(s), get_config: () => structuredClone(config), dictation_history: () => x.history,
    request_permission: ({ id }) => { s.permissions.find((p) => p.id === id)!.status = "granted"; if (id === "accessibility") s.dictation.problem = null; tell("changed"); },
    finish_onboarding: () => { s.onboarded = true; s.step = x.ready ? "ready" : "models"; tell("changed"); },
    set_config: ({ patch }) => { Object.assign(config, patch); s.dictation.on = config.dictation.on; if (s.dictation.on && s.permissions[2]!.status !== "granted") s.dictation.problem = "access"; tell("changed"); },
  };
  w.__TAURI__ = { core: { invoke: async (name: string, a: unknown) => { x.asked.push([name, a]); return DO[name]?.(a); } }, event: { listen: (name: string, f: (e: unknown) => void) => { (on[name] ??= []).push(f); } } };
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 620 });
  await page.route("http://recorder.test/**", (r) => {
    const f = new URL(r.request().url()).pathname.slice(1);
    return r.fulfill({ body: readFileSync(join(UI, f)), contentType: TYPES[f.split(".").pop()!] });
  });
  await page.addInitScript(rust);
  await page.goto("http://recorder.test/index.html");
});
const app = (page: Page, change: string) => page.evaluate((c) => { new Function("x", c)((window as any).rust); (window as any).rust.tell("changed"); }, change);

test("the setup, one step at a time, with dictation tried", async ({ page }) => {
  const title = (name: string) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await title("Your calls, written down.");
  await button("Sign in").click();
  await title("Finish signing in in your browser.");
  await app(page, "x.s.step = 'permissions'");

  // One permission at a time: only the next one has its button.
  await title("Three permissions from macOS.");
  await expect(page.getByText("Getting ready: 40%")).toBeVisible();
  for (const what of ["To hear you", "To hear the other people"]) {
    await expect(button("Allow")).toHaveCount(1);
    await page.locator(".setting", { hasText: what }).getByRole("button", { name: "Allow" }).click();
  }
  await title("Accessibility is left.");
  await expect(button("Continue without names")).toBeVisible();
  await button("Allow").click();

  // On by itself; the model is still on its way, and can't be tried before.
  await title("Talk instead of typing.");
  await button("Turn on dictation").click();
  await expect(page.getByText("You can try it here once the download is done.")).toBeVisible();
  await app(page, "x.s.step = 'ready'; x.ready = true");
  await title("Try it now.");
  await expect(button("Continue")).toBeDisabled();
  await expect(page.getByRole("textbox")).toBeFocused();
  // Pasted where the cursor is, as in any app.
  await page.keyboard.insertText("I'll send it on Friday.");
  await page.evaluate(() => { const x = (window as any).rust; x.history = [{ text: "I'll send it on Friday.", at: new Date().toISOString() }]; x.tell("dictated"); });
  await title("That's it.");
  await expect(page.getByRole("textbox")).toHaveValue("I'll send it on Friday.");
  await button("Continue").click();
  await title("You're ready.");
  await button("Finish").click();
  await expect(page.getByRole("heading", { name: "Ready for your next call" })).toBeVisible();
});

test("the setup without names or dictation, and a download that ends last", async ({ page }) => {
  await app(page, "x.s.step = 'permissions'; x.s.permissions[0].status = x.s.permissions[1].status = 'granted'");
  await page.getByRole("button", { name: "Continue without names" }).click();
  expect(await page.evaluate(() => (window as any).rust.asked.find(([n]: [string]) => n === "finish_onboarding")[1])).toEqual({ unnamed: true });
  // Dictation needs what was skipped: it is asked for here, and can still be left.
  await page.getByRole("button", { name: "Turn on dictation" }).click();
  await expect(page.getByRole("heading", { name: "Dictation needs Accessibility to write in other apps." })).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  expect(await page.evaluate(() => (window as any).rust.config.dictation.on)).toBe(false);
  await expect(page.getByRole("heading", { name: "Only the download is left." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();
  await app(page, "x.s.step = 'ready'");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("heading", { name: "Ready for your next call" })).toBeVisible();
});
