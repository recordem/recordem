import { LOCALES, TAGS, type Locale } from "@recordem/i18n";
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { head } from "./head";
import { loadContent } from "./load";
import { KINDS, pathOf, type Kind } from "./locales";

export { KINDS, LOCALES, pathOf, TAGS };
export async function render(locale: Locale, kind: Kind) {
  const content = await loadContent(locale);
  return { head: head(locale, kind, content), body: renderToString(<StrictMode><App locale={locale} kind={kind} content={content} /></StrictMode>) };
}
