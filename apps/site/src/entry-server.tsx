import { LOCALES, TAGS, type Locale } from "@recordem/i18n";
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { head } from "./head";
import { loadContent } from "./load";

export { LOCALES, TAGS };
export async function render(locale: Locale) {
  const content = await loadContent(locale);
  return { head: head(locale, content), body: renderToString(<StrictMode><App locale={locale} content={content} /></StrictMode>) };
}
