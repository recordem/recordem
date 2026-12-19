// The three pages: where each one lives.
import { LOCALES, type Locale } from "@recordem/i18n";
import { SITE } from "./links";

export const PATHS: Record<Locale, string> = { en: "/", pt: "/pt", es: "/es" };
export const address = (l: Locale) => SITE + PATHS[l];
export const localeAt = (path: string): Locale => LOCALES.find((l) => l !== "en" && path.replace(/\/$/, "") === PATHS[l]) ?? "en";
