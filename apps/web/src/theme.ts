// Light, dark, or as the system. index.html applies it before the first paint; this changes it.
const KEY = "recordem.theme";
export type Theme = "system" | "light" | "dark";
export const theme = (): Theme => { const t = document.documentElement.dataset.theme; return t === "light" || t === "dark" ? t : "system"; };
export function setTheme(t: Theme) {
  if (t === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  try { t === "system" ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, t); } catch { /* storage is off: for this visit */ }
}
