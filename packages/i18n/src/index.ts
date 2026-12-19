// The interface in English, Portuguese (Brazil) and Spanish: one dictionary per language with the same keys, plurals,
// dates and times through Intl, and a guess from the browser's or the system's languages. The language of the interface
// has nothing to do with the languages spoken in a call: notes come out in the call's.
import { en } from "./en";
import { es } from "./es";
import { pt } from "./pt";

export type Key = keyof typeof en;
export const LOCALES = ["en", "pt", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", pt: "Português", es: "Español" };
/** What Intl and <html lang> get. Spanish without a country: dates and the 24 h clock fit most of Latin America. */
export const TAGS: Record<Locale, string> = { en: "en-US", pt: "pt-BR", es: "es-419" };
export const DICTS: Record<Locale, Record<Key, string>> = { en, pt, es };

type Base<K> = K extends `${infer B}_one` ? B : never;
/** Keys with plural forms (key_one, key_other), for tn. */
export type PluralKey = Base<Key>;
export type Vars = Record<string, string | number>;

export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

/** The first supported language of a list like navigator.languages, or of an Accept-Language header. */
export function detect(prefs: readonly string[] | string | null | undefined, fallback: Locale = "en"): Locale {
  const list = typeof prefs === "string" ? prefs.split(",").map((p) => p.split(";")[0]!.trim()) : prefs ?? [];
  for (const p of list) {
    const l = p.slice(0, 2).toLowerCase();
    if (isLocale(l)) return l;
  }
  return fallback;
}

export function translator(locale: Locale) {
  const dict = DICTS[locale], tag = TAGS[locale];
  const rules = new Intl.PluralRules(tag);
  const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);
  const t = (key: Key, vars?: Vars) => fill(dict[key], vars);
  const fmt = (o: Intl.DateTimeFormatOptions) => { const f = new Intl.DateTimeFormat(tag, o); return (d: Date | string) => f.format(new Date(d)); };
  const time = fmt({ hour: "numeric", minute: "2-digit" });
  const shortDate = fmt({ day: "numeric", month: "short" }), longDate = fmt({ day: "numeric", month: "short", year: "numeric" });
  const list = new Intl.ListFormat(tag, { type: "conjunction" });
  return {
    locale, tag, t,
    /** A text that depends on a count. Zero is plural in the three languages, though Intl calls it "one" in Portuguese. */
    tn: (key: PluralKey, count: number, vars?: Vars) =>
      fill(dict[`${key}_${count !== 0 && rules.select(count) === "one" ? "one" : "other"}` as Key], { count: new Intl.NumberFormat(tag).format(count), ...vars }),
    time,
    /** Thursday, December 17 */
    day: fmt({ weekday: "long", day: "numeric", month: "long" }),
    month: fmt({ month: "long", year: "numeric" }),
    /** Dec 17, with the year when it isn't this one */
    date: (d: Date | string) => (new Date(d).getFullYear() === new Date().getFullYear() ? shortDate : longDate)(d),
    /** Today, 1:15 PM; yesterday; then the date. */
    when: (d: Date | string, now = new Date()) => {
      const at = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const days = Math.round((at(now) - at(new Date(d))) / 864e5);
      return days === 0 ? t("today_at", { time: time(d) }) : days === 1 ? t("yesterday_at", { time: time(d) }) : `${(new Date(d).getFullYear() === now.getFullYear() ? shortDate : longDate)(d)}, ${time(d)}`;
    },
    /** 0 = Sunday: the first column of a calendar. */
    firstDay: locale === "es" ? 1 : 0,
    /** The letters over a calendar's columns, from its first day. */
    weekdays: () => {
      const f = new Intl.DateTimeFormat(tag, { weekday: "narrow", timeZone: "UTC" });
      return Array.from({ length: 7 }, (_, i) => f.format(Date.UTC(2026, 10, 1 + i + (locale === "es" ? 1 : 0))));   // Nov 1, 2026 is a Sunday
    },
    /** Ana, Bruno and Carla */
    and: (names: string[]) => list.format(names),
    /** Ana, Bruno, Carla */
    names: (names: string[]) => names.join(", "),
  };
}
export type Translator = ReturnType<typeof translator>;
