// Asking the meetings (Chat.tsx, apps/api/src/ask). The language model is e2e/llm.ts: it repeats the line it finds.
import { expect, signOut, signUp, test } from "../fixtures";

const CALL = { title: "Pilot planning", said: [["Ana Souza", "The clinic agreed to nineteen hundred a month."], ["me", "I'll write the proposal."], ["Bruno Lima", "Training starts in January."]] as [string, string][] };
const box = { name: "Search or ask your meetings" };

test("a question typed in the search box is answered, with the line it comes from", { tag: "@critical" }, async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("textbox", box).fill("What did the clinic agree to?");
  await page.getByRole("textbox", box).press("Enter");
  await expect(page.locator(".turn .q")).toHaveText("What did the clinic agree to?");
  await expect(page.locator(".turn .a")).toContainText("Yes: The clinic agreed to nineteen hundred a month.");
  await page.getByRole("button", { name: "Pilot planning 0:00" }).click();
  await expect(page.locator(".source .is-now")).toContainText("nineteen hundred");
  await page.getByRole("link", { name: "Open in the meeting" }).click();
  await expect(page.locator(".transcript li.is-now")).toContainText("nineteen hundred");
});

test("a conversation goes on, stays after a reload, and can be deleted", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.getByRole("textbox", { name: "Ask about any meeting" }).fill("When does training start?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".turn .a")).toContainText("Training starts in January.");
  await page.getByRole("textbox", { name: "Ask something else" }).fill("Is there a zebra?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".turn").nth(1)).toContainText("I didn't find it");
  await page.reload();
  await expect(page.locator(".turn")).toHaveCount(2);
  await page.getByRole("link", { name: "All meetings" }).click();
  await page.getByRole("navigation", { name: "Conversations" }).getByRole("link", { name: "When does training start?" }).click();
  await expect(page.locator(".turn")).toHaveCount(2);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete conversation" }).click();
  await expect(page.getByRole("link", { name: "Pilot planning" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Conversations" })).toHaveCount(0);
});

test("a call going on can be asked, and the finished meeting keeps the question", async ({ page, user }) => {
  await user.recorded({ ...CALL, live: true, minutes: 3 });
  await page.getByRole("link", { name: "Pilot planning" }).click();
  const panel = page.getByRole("complementary", { name: "Ask" });
  await panel.getByRole("textbox", { name: "Ask without leaving the call" }).fill("When does training start?");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".turn .a")).toContainText("Training starts in January.");
  await expect(panel.getByText("You asked during the call")).toHaveCount(0);
  await panel.getByRole("button", { name: "0:10" }).click();
  await expect(page.locator(".transcript li.is-now")).toContainText("Training starts");
  await page.evaluate(() => (window as any).finished());
  await expect(panel.getByText("You asked during the call, at 3:0")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(panel.locator(".turn")).toHaveCount(1);
});

test("on a phone the conversation covers the meeting, and a citation shows the line", async ({ page, user }) => {
  await page.setViewportSize({ width: 380, height: 740 });
  await user.recorded(CALL);
  await page.getByRole("link", { name: "Pilot planning" }).click();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.getByRole("textbox", { name: "Ask about this meeting" }).fill("When does training start?");
  await page.keyboard.press("Enter");
  await page.locator(".cite").click();
  await expect(page.locator(".ask-panel")).toHaveCount(0);
  await expect(page.locator(".transcript li.is-now")).toContainText("Training starts");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("a search finds a word without its accents, and in the plural", async ({ page, user }) => {
  await user.recorded({ title: "Orçamento", said: [["Ana Souza", "Os preços da reunião mudaram."]] });
  for (const [typed, marked] of [["preco", "preços"], ["reuniao", "reunião"], ["PREÇOS", "preços"]] as const) {
    await page.getByRole("textbox", box).fill(typed);
    await expect(page.locator(".hit mark").first()).toHaveText(marked);
  }
});

test("someone else never sees a conversation", { tag: "@critical" }, async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("textbox", box).fill("What did the clinic agree to?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".turn .a")).toContainText("nineteen hundred");
  const address = page.url();
  await signOut(page);
  await signUp(page, `e2e+other${Date.now()}@recordem.dev`);
  await page.goto(address);
  await expect(page.getByText("Ask what was said, decided or promised.")).toBeVisible();
  await expect(page.locator(".turn")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Ask about any meeting" }).fill("What did the clinic agree to?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The answer didn't come.")).toBeVisible();
});

test("a model that hands over its own markup is asked again, and nobody sees it", async ({ page, user }) => {
  await user.recorded(CALL);
  await page.getByRole("textbox", box).fill("When does the garbled training start?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".turn .a")).toContainText("January, I found it on the second try.");
  await expect(page.locator(".turn .a")).not.toContainText("DSML");
});

test("back from a conversation started in the search box, the list is there, not a search", async ({ page, user }) => {
  await user.recorded(CALL);
  const search = page.getByRole("textbox", box);
  await search.fill("What did the clinic agree to?");
  await expect(page.getByText("Press Enter to ask it as a question.")).toBeVisible();
  await search.press("Enter");
  await expect(page.locator(".turn .a")).toContainText("nineteen hundred");
  await page.getByRole("link", { name: "All meetings" }).click();
  await expect(page.getByRole("link", { name: "Pilot planning" })).toBeVisible();
  await expect(search).toHaveValue("");
});
