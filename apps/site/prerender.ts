// Writes each server-rendered page into its file in dist/, in place of <!--app-->.
import { rmSync } from "node:fs";

const { pages } = await import("./.ssr/entry-server.js") as { pages: Record<string, () => string> };
for (const [name, render] of Object.entries(pages)) {
  const file = Bun.file(new URL(`./dist/${name}`, import.meta.url));
  const markup = render();
  await Bun.write(file, (await file.text()).replace("<!--app-->", () => markup));
  console.log(`prerendered dist/${name}`);
}
rmSync(new URL("./.ssr", import.meta.url), { recursive: true });
