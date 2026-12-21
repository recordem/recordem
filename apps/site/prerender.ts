// Writes every page from the built template, per product and language: dist/index.html, dist/pt/index.html,
// dist/dictation/index.html, dist/pt/dictation/index.html…
import { readdirSync, rmSync } from "node:fs";

const { render, KINDS, LOCALES, pathOf, TAGS } = await import("./.ssr/entry-server.js");
const dist = new URL("./dist/", import.meta.url);
const template = await Bun.file(new URL("index.html", dist)).text();

// The text's font before the stylesheet asks for it, so the page is drawn with it from the start.
const font = readdirSync(new URL("assets/", dist)).find((f) => /^instrument-sans-latin-wght-normal-.*\.woff2$/.test(f));
if (!font) throw new Error("the text's font is not in dist/assets");
const preload = `<link rel="preload" href="/assets/${font}" as="font" type="font/woff2" crossorigin />`;

const fill = (html: string, mark: string, text: string) => {
  if (!html.includes(mark)) throw new Error(`index.html has no ${mark}`);
  return html.replace(mark, () => text);
};
for (const k of KINDS) for (const l of LOCALES) {
  const { head, body } = await render(l, k);
  const html = [['lang="en"', `lang="${TAGS[l]}"`], ["<!--head-->", `${head}\n    ${preload}`], ["<!--app-->", body]]
    .reduce((page, [mark, text]) => fill(page, mark!, text!), template);
  const file = `${pathOf(l, k).slice(1)}/index.html`.replace(/^\//, "");
  await Bun.write(new URL(file, dist), html);
  console.log(`prerendered dist/${file}`);
}
rmSync(new URL("./.ssr", import.meta.url), { recursive: true });
