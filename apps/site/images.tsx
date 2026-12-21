// Draws the pictures in public/ from the page's own words and components: a link preview per language and the icons.
// Run it after a build when either changes, and commit what it writes:
//   CHROMIUM=/path/to/chromium bun images.tsx
import { LOCALES, TAGS, translator } from "@recordem/i18n";
import { Logo, MARK } from "@recordem/ui";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { renderToStaticMarkup } from "react-dom/server";
import { loadContent } from "./src/load";
import { PageContext } from "./src/page";
import { Notes } from "./src/Screens";

const dir = new URL("./", import.meta.url).pathname;
const chromium = process.env.CHROMIUM ?? "chromium";
const css = readdirSync(`${dir}dist/assets`).find((f) => f.endsWith(".css"));
const pages = new Map<string, string>();
const page = (lang: string, style: string, body: string) =>
  `<!doctype html><html lang="${lang}" data-theme="light"><meta charset="utf-8"><link rel="stylesheet" href="/assets/${css}"><style>${style}</style><body>${body}</body></html>`;

const OG = `
  .og { position: relative; width: 1200px; height: 630px; overflow: hidden; background: var(--bg); }
  .og > * { position: absolute; }
  .og .logo { left: 64px; top: 60px; font-size: 34px; }
  .og h1 { left: 64px; top: 146px; width: 540px; font-size: 68px; line-height: 0.99; letter-spacing: -0.045em; font-weight: 600; text-wrap: balance; }
  .og h1 span { display: block; }
  .og .line { display: block; left: 64px; bottom: 64px; width: 500px; padding: 0; font-size: 30px; line-height: 1.26; color: var(--text-2); }
  /* Zoomed, so left and top are in its own, larger pixels. */
  .og .sheet { zoom: 1.5; left: 426px; top: 210px; transform: translateY(-50%); width: 334px; display: grid; gap: 14px; padding: 20px 22px; border-radius: 16px; background: var(--surface-float); box-shadow: var(--shadow-3); }
  .og h2 { font-size: 20px; line-height: 26px; letter-spacing: -0.02em; font-weight: 600; }`;
for (const locale of LOCALES) {
  const c = await loadContent(locale), { meeting } = c.sample;
  pages.set(`og-${locale}`, page(TAGS[locale], OG, renderToStaticMarkup(
    <PageContext value={{ locale, kind: "meetings", c, t: translator(locale).t }}>
      <div className="rc og">
        <Logo />
        <h1>{c.headline.map((x) => <span key={x}>{x}</span>)}</h1>
        <p className="line">{c.meta.ogLine}</p>
        <div className="sheet"><div><h2>{meeting.title}</h2><p className="t2 sm">{meeting.when}</p></div><Notes notes={meeting} /></div>
      </div>
    </PageContext>)));
}
const icon = (size: number, mark: number, ground: string) =>
  page("en", `body { width: ${size}px; height: ${size}px; display: grid; place-items: center; background: ${ground}; } svg { width: ${mark}px; fill: var(--text); } .mark-dot { fill: var(--rec); }`, `<svg viewBox="0 0 32 32">${MARK}</svg>`);
pages.set("apple-touch-icon", icon(180, 124, "var(--bg)"));
pages.set("icon-512", icon(512, 340, "var(--bg)"));
pages.set("favicon-32", icon(32, 32, "transparent"));

const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch(req) {
    const path = new URL(req.url).pathname;
    const html = pages.get(path.slice(1));
    return html ? new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response(Bun.file(`${dir}dist${path}`));
  },
});
const SIZE: Record<string, string> = { "apple-touch-icon": "180,180", "icon-512": "512,512", "favicon-32": "32,32" };
for (const name of pages.keys()) {
  const out = name === "favicon-32" ? `${tmpdir()}/recordem-${name}.png` : `${dir}public/${name}.png`;
  const p = Bun.spawn([chromium, "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000", "--virtual-time-budget=5000", `--window-size=${SIZE[name] ?? "1200,630"}`, `--screenshot=${out}`, `${server.url}${name}`], { stderr: "ignore" });
  if (await p.exited !== 0) throw new Error(`${name}: the browser exited with ${p.exitCode}`);
  console.log(name);
}
// An .ico is a 22-byte header around the PNG.
const png = new Uint8Array(await Bun.file(`${tmpdir()}/recordem-favicon-32.png`).arrayBuffer());
const head = new DataView(new ArrayBuffer(22));
[[2, 1], [4, 1], [10, 1], [12, 32]].forEach(([at, v]) => head.setUint16(at!, v!, true));
head.setUint8(6, 32); head.setUint8(7, 32);
head.setUint32(14, png.length, true); head.setUint32(18, 22, true);
await Bun.write(`${dir}public/favicon.ico`, new Blob([head.buffer, png]));
server.stop(true);
