// The pages: one per product (meetings, dictation) in each of the three languages, and where each one lives.
import { LOCALES, type Locale } from "@recordem/i18n";
import { SITE } from "./links";

export type Kind = "meetings" | "dictation";
export const KINDS: Kind[] = ["meetings", "dictation"];
export const PATHS: Record<Locale, string> = { en: "/", pt: "/pt", es: "/es" };
export const pathOf = (l: Locale, kind: Kind = "meetings") => (kind === "meetings" ? PATHS[l] : `${l === "en" ? "" : PATHS[l]}/dictation`);
export const address = (l: Locale, kind: Kind = "meetings") => SITE + pathOf(l, kind);
/** The page at a path: "/pt/dictation" is the dictation page in Portuguese. */
export function pageAt(path: string): { locale: Locale; kind: Kind } {
  const p = path.replace(/\/$/, "") || "/";
  for (const locale of LOCALES) for (const kind of KINDS) if (pathOf(locale, kind) === p) return { locale, kind };
  return { locale: "en", kind: "meetings" };
}
