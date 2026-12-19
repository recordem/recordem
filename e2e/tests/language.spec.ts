import { randomUUID } from "node:crypto";
import { expect, PASSWORD, test } from "../fixtures";

test("someone whose browser is in Spanish signs up and uses it in Spanish", async ({ browser }) => {
  const page = await (await browser.newContext({ locale: "es-MX" })).newPage();
  await page.goto("http://localhost:39412/");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page.getByRole("link", { name: "Crear una cuenta" }).click();
  await page.getByLabel("Nombre").fill("Me Myself");
  await page.getByLabel("Correo").fill(`es+${randomUUID()}@recordem.dev`);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByText("No hay reuniones en")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es-419");
  await expect(page.locator(".cal-grid small").first()).toHaveText("L");
});

test("the language picked in Settings stays, in every tab, and at the sign-in page", async ({ page, context, user }) => {
  const other = await context.newPage();
  await other.goto("/");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("combobox", { name: "Language" }).selectOption("pt");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  await expect(other.getByRole("link", { name: "Ajustes" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  await page.getByRole("button", { name: "Sair" }).click();
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByLabel("Senha")).toBeVisible();
});

test("every screen fits a phone in the three languages, light and dark", async ({ page, user }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { meeting_id } = await user.recorded({ title: "Weekly sync", said: [["me", "Let's start."], ["Ana Souza", "I'll publish it on Friday."]] });
  for (const lang of ["en", "pt", "es"]) {
    await page.emulateMedia({ colorScheme: lang === "pt" ? "dark" : "light" });
    for (const path of ["/", `/m/${meeting_id}`, "/agents", "/settings"]) {
      await page.evaluate((l) => localStorage.setItem("recordem.lang", l), lang);
      await page.goto(path);
      await expect(page.getByRole("navigation")).toBeVisible();
      if (path.startsWith("/m/")) await expect(page.locator(".notes")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} in ${lang}`).toBeLessThanOrEqual(360);
    }
  }
});

test("the dark look picked in Settings is there from the first paint", async ({ page, user }) => {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("combobox", { name: "Appearance" }).selectOption("dark");
  await page.reload();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 18, 17)");
});
