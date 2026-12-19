#!/usr/bin/env bun
// What the Mac app's windows take from the design system (packages/ui) and the dictionaries (packages/i18n). The ui is
// plain HTML with no bundler, and the app builds without Bun, so the result is committed:
//   bun apps/recorder/scripts/ui.ts     writes ui/gen; run it after changing either package
// scripts/ui.test.ts fails when ui/gen isn't what this would write.
import { DICTS, TAGS } from "../../../packages/i18n/src/index";
import { icon, ICONS, mark, type IconName } from "../../../packages/ui/src/icons";

const ROOT = new URL("../../../", import.meta.url);
const OUT = new URL("../ui/gen/", import.meta.url);
const text = (p: string) => Bun.file(new URL(p, ROOT)).text();
const from = (p: string) => `/* Made by scripts/ui.ts from ${p}: change it there. */\n`;

/** The texts this app uses: its own sections of the dictionary, and a few it shares with the portal. */
const SHARED = ["you", "loading", "close", "cancel", "done", "copy", "copied", "sign_in", "sign_out", "untitled", "try_again", "language", "language_system", "nav_settings",
  "recording", "notes_soon", "continue", "signed_in", "err_generic", "dc", "today_at", "yesterday_at"];
const ours = (key: string) => /^(m|w|s|md|o|p|dc|e)_/.test(key) || SHARED.includes(key) || key === "back";
const strings = Object.fromEntries(Object.entries(DICTS).map(([locale, dict]) => [locale, Object.fromEntries(Object.entries(dict).filter(([k]) => ours(k)))]));

/** Latin, and what Portuguese and Spanish never need but names do (ext). */
const FONTS = ["latin", "latin-ext"];
const family = "packages/ui/node_modules/@fontsource-variable/instrument-sans";
const faces = [...(await text(`${family}/index.css`)).matchAll(/\/\* instrument-sans-([\w-]+)-wght-normal \*\/\s*(@font-face \{[^}]*\})/g)].filter((m) => FONTS.includes(m[1]!));

export const files: Record<string, string | Uint8Array> = {
  "design.css": from("packages/ui") + faces.map((m) => m[2]!.replace("Instrument Sans Variable", "Instrument Sans").replace("./files/", "./").replace("swap", "block")).join("\n") + "\n"
    + (await text("packages/ui/src/tokens.css")) + (await text("packages/ui/src/components.css")),
  "strings.js": `window.STRINGS = ${JSON.stringify(strings, null, 1)};\n`,
  "icons.js": from("packages/ui") + `window.ICONS = ${JSON.stringify(Object.fromEntries((Object.keys(ICONS) as IconName[]).map((k) => [k, icon(k)])), null, 1)};\nwindow.MARK = ${JSON.stringify(mark())};\nwindow.TAGS = ${JSON.stringify(TAGS)};\n`,
  "LICENSE-Instrument-Sans.txt": await text(`${family}/LICENSE`),
};
for (const f of FONTS) files[`instrument-sans-${f}-wght-normal.woff2`] = new Uint8Array(await Bun.file(new URL(`${family}/files/instrument-sans-${f}-wght-normal.woff2`, ROOT)).arrayBuffer());

if (import.meta.main) for (const [name, data] of Object.entries(files)) await Bun.write(new URL(name, OUT), data);
