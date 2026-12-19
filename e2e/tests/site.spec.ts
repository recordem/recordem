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

const PAGES = [
  { path: "/", lang: "en-US", title: /without a bot/, h1: "You take the call. Recordem takes the notes.", only: "Only what Bruno Lima said" },
  { path: "/pt", lang: "pt-BR", title: /sem bot/, h1: "Você conversa. O Recordem anota.", only: "Só o que Bruno Lima disse" },
  { path: "/es", lang: "es-419", title: /sin bot/, h1: "Tú hablas. Recordem toma nota.", only: "Solo lo que dijo Bruno Lima" },
];

for (const p of PAGES) {
  test(`the landing page at ${p.path} is in its own language, and says where the others are`, async ({ page, request }) => {
    const html = await (await request.get(SITE + p.path)).text(); // as a crawler reads it, with no JavaScript
    expect(html).toContain(`<html lang="${p.lang}"`);
    expect(html).toContain(`<link rel="canonical" href="https://recordem.dev${p.path}"`);

    await page.goto(SITE + p.path);
    await expect(page).toHaveTitle(p.title);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(p.h1);
    const others = await page.locator("link[hreflang]").evaluateAll((ls) => ls.map((l) => [l.getAttribute("hreflang"), l.getAttribute("href")]));
    expect(others).toEqual([["en", "https://recordem.dev/"], ["pt", "https://recordem.dev/pt"], ["es", "https://recordem.dev/es"], ["x-default", "https://recordem.dev/"]]);
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect((await request.get(image!.replace("https://recordem.dev", SITE))).headers()["content-type"]).toBe("image/png");
  });

  test(`the sample meeting at ${p.path} shows one person's lines and goes to a moment`, async ({ page }) => {
    await page.goto(SITE + p.path);
    const meeting = page.locator("#meeting"), lines = meeting.locator(".said li");
    await expect(lines).toHaveCount(23);
    await meeting.getByRole("button", { name: "Bruno Lima" }).click();
    await expect(meeting.getByRole("status")).toHaveText(p.only);
    await expect(lines).toHaveCount(6);
    await meeting.getByRole("button", { name: "2:08" }).click();
    await expect(meeting.locator("[aria-current]")).toContainText("2:08");
    await expect(meeting.getByText("2:08 / 3:05")).toBeVisible();
    await meeting.getByRole("button", { name: "Bruno Lima" }).click();
    await expect(lines).toHaveCount(23);
    // The end of a track is the end of the call.
    const track = meeting.locator(".tl-track").first(), box = (await track.boundingBox())!;
    await track.click({ position: { x: box.width - 1, y: box.height / 2 } });
    await expect(lines.last()).toHaveAttribute("aria-current", "true");
  });
}

test("the language choice opens the same page in that language", async ({ page }) => {
  await page.goto(SITE);
  await page.getByRole("navigation", { name: "Language" }).getByRole("link", { name: "Español" }).click();
  await expect(page).toHaveURL(`${SITE}/es`);
  await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
  await expect(page.getByRole("navigation", { name: "Idioma" }).getByRole("link", { name: "Español" })).toHaveAttribute("aria-current", "page");
});

test("who browses in Portuguese is offered the page in Portuguese once, and never sent there", async ({ browser }) => {
  const context = await browser.newContext({ locale: "pt-BR" });
  const page = await context.newPage();
  const offer = page.getByRole("complementary", { name: "Português" });
  await page.goto(SITE);
  await expect(offer.getByRole("link", { name: "Ver em português" })).toHaveAttribute("href", "/pt");
  await expect(page).toHaveURL(`${SITE}/`);
  await offer.getByRole("button", { name: "Fechar" }).click();
  await expect(offer).toHaveCount(0);
  // Hydrated is when the sample answers; by then the offer would be back.
  await page.reload();
  await page.locator("#meeting").getByRole("button", { name: "Bruno Lima" }).click();
  await expect(page.locator("#meeting .said li")).toHaveCount(6);
  await expect(offer).toHaveCount(0);
  await context.close();
});

test("the links to the app say which campaign or site brought the visit", async ({ page }) => {
  await page.goto(`${SITE}/pt?utm_source=share&utm_medium=referral`);
  await expect(page.getByRole("banner").getByRole("link", { name: "Entrar" })).toHaveAttribute("href", /\/\?utm_source=share&utm_medium=referral$/);
  await page.goto(SITE);
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toHaveAttribute("href", /recordem\.dev\/$/);
});
