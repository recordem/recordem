import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { files } from "./ui";

const UI = join(import.meta.dir, "../ui");

test("ui/gen is what packages/ui and packages/i18n make now (if not: bun apps/recorder/scripts/ui.ts)", () => {
  expect(readdirSync(join(UI, "gen")).sort()).toEqual(Object.keys(files).sort());
  for (const [name, data] of Object.entries(files)) expect(readFileSync(join(UI, "gen", name)).equals(Buffer.from(data)), name).toBe(true);
});

test("every text and icon the windows ask for exists", () => {
  const strings = JSON.parse(files["strings.js"]!.toString().replace(/^window\.STRINGS = /, "").replace(/;\s*$/, "")).en as Record<string, string>;
  const pages = readdirSync(UI).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(UI, f), "utf8")).join("\n");
  const asked = [...pages.matchAll(/\bt\("([\w-]+)"/g)].map((m) => m[1]!);
  expect(asked.length).toBeGreaterThan(60);
  expect(asked.filter((k) => !(k in strings))).toEqual([]);
  const icons = [...pages.matchAll(/\bICONS(?:\.(\w+)|\["([\w-]+)"\])/g)].map((m) => (m[1] ?? m[2])!);
  expect(icons.filter((k) => !files["icons.js"]!.toString().includes(`"${k}": "<svg`))).toEqual([]);
});
