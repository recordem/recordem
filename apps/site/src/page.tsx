// What every part of the page reads: its language's words, and the product's own.
import type { Locale, Translator } from "@recordem/i18n";
import { createContext, useContext } from "react";
import type { Content } from "./content/types";
import type { Kind } from "./locales";

export type Page = { locale: Locale; kind: Kind; c: Content; t: Translator["t"] };
export const PageContext = createContext<Page | null>(null);
export const usePage = () => useContext(PageContext)!;
