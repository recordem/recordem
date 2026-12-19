// The portal's language: the one picked in Settings, else the browser's. The pick also goes in a cookie on the domain
// shared with the sign-in pages and the landing page, so they speak the same one.
import { detect, isLocale, translator, type Locale } from "@recordem/i18n";
import { useSyncExternalStore } from "react";

const KEY = "recordem.lang";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export type Choice = Locale | "system";
let choice: Choice = isLocale(read()) ? (read() as Locale) : "system";
let current = translator(choice === "system" ? detect(navigator.languages) : choice);
const listeners = new Set<() => void>();

function tell() {
  document.documentElement.lang = current.tag;
  const domain = __SITE_DOMAIN__ ? `; Domain=${__SITE_DOMAIN__}` : "";
  document.cookie = `recordem_lang=${choice === "system" ? "" : choice}${domain}; Path=/; Max-Age=${choice === "system" ? 0 : 365 * 86400}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}
function apply(next: Choice) {
  choice = next;
  current = translator(next === "system" ? detect(navigator.languages) : next);
  tell();
  listeners.forEach((l) => l());
}
tell();

export function setLanguage(next: Choice) {
  try { next === "system" ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, next); } catch { /* storage is off: for this visit */ }
  apply(next);
}
// Picked in another tab, or the browser's languages changed.
addEventListener("storage", (e) => { if (e.key === KEY) apply(isLocale(e.newValue) ? e.newValue : "system"); });
addEventListener("languagechange", () => { if (choice === "system") apply("system"); });

const subscribe = (l: () => void) => (listeners.add(l), () => { listeners.delete(l); });
export const useT = () => useSyncExternalStore(subscribe, () => current);
export const useLanguage = () => useSyncExternalStore(subscribe, () => choice);
