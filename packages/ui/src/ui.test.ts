import { expect, test } from "bun:test";
import { joined } from "./components";
import { voices } from "./voices";

const css = await Bun.file(new URL("./tokens.css", import.meta.url)).text();
const block = (from: number) => Object.fromEntries([...css.slice(from, css.indexOf("color-scheme", from)).matchAll(/(--[\w-]+):\s*(#[0-9A-F]{6}|[^;]+);/gi)].map((m) => [m[1]!, m[2]!]));
const light = block(css.indexOf(':root, [data-theme="light"]'));
const system = block(css.indexOf(":root:not("));
const dark = block(css.lastIndexOf('[data-theme="dark"]'));

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };

test("the dark theme is the same by the system's choice and by ours, and has every token of the light one", () => {
  expect(system).toEqual(dark);
  expect(Object.keys(dark)).toEqual(Object.keys(light));
});

test("every text can be read on what it sits on, in both themes", () => {
  const on: Record<string, string[]> = {
    "--text": ["--bg", "--surface", "--surface-2", "--surface-float", "--now"], "--text-2": ["--bg", "--surface", "--surface-2", "--surface-float"],
    "--text-3": ["--bg", "--surface", "--surface-float"], "--on-primary": ["--primary", "--primary-hover"], "--on-rec": ["--rec-fill", "--rec-fill-hover"],
    "--rec": ["--rec-soft", "--bg", "--surface"], "--ok": ["--ok-soft", "--surface"], "--warn": ["--warn-soft", "--surface"],
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`--voice-${n}`, ["--bg", "--surface"]])),
  };
  for (const theme of [light, dark])
    for (const [ink, grounds] of Object.entries(on))
      for (const g of grounds) expect(contrast(theme[ink]!, theme[g]!), `${ink} on ${g}`).toBeGreaterThanOrEqual(4.5);
});

test("you are always the first voice, and nobody else is", () => {
  const v = voices(["Ana", "You", "Bruno", "C", "D", "E", "F"], "You");
  expect(v.get("You")).toBe("v1");
  expect([...v.values()].filter((x) => x === "v1")).toHaveLength(1);
  expect(v.get("F")).toBe("v2");
});

test("close stretches of one voice are drawn as one", () => {
  expect(joined([{ start: 0, end: 10 }, { start: 12, end: 20 }, { start: 90, end: 95 }], 5)).toEqual([{ start: 0, end: 20 }, { start: 90, end: 95 }]);
});
