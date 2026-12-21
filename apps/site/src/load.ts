// Each language's words come in a file of their own, so a page only downloads its own.
import type { Locale } from "@recordem/i18n";
import type { Content } from "./content/types";

const FILES: Record<Locale, () => Promise<{ content: Content }>> = {
  en: () => import("./content/en"),
  pt: () => import("./content/pt"),
  es: () => import("./content/es"),
};
export const loadContent = async (l: Locale) => (await FILES[l]()).content;
