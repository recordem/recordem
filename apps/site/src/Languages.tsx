// The language choice, and the offer of another one to who reads the English page with a browser in Portuguese or
// Spanish. It never redirects, and it stays away once someone closes it or chooses a language.
import { detect, LOCALE_NAMES, LOCALES, TAGS, type Locale } from "@recordem/i18n";
import { Icon } from "@recordem/ui";
import { useEffect, useState } from "react";
import { pathOf } from "./locales";
import { usePage } from "./page";

const CHOSE = "recordem_site_language";
const chose = () => { try { return !!localStorage.getItem(CHOSE); } catch { return false; } };
const remember = (l: Locale) => { try { localStorage.setItem(CHOSE, l); } catch { /* storage is off: it asks again next time */ } };

export function LanguageChoice() {
  const { locale, kind, t } = usePage();
  return (
    <nav className="languages" aria-label={t("language")}>
      {LOCALES.map((l) => (
        <a key={l} href={pathOf(l, kind)} hrefLang={l} lang={TAGS[l]} aria-current={l === locale ? "page" : undefined} onClick={() => remember(l)}>{LOCALE_NAMES[l]}</a>
      ))}
    </nav>
  );
}

type Offer = { to: Locale; text: string; go: string; close: string };
/** `offers` has the words of the other pages, which the English one doesn't carry. */
export function Suggestion({ offers }: { offers: (l: Locale) => Promise<Offer> }) {
  const { locale, kind } = usePage();
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    const wants = detect(navigator.languages);
    if (locale === "en" && wants !== "en" && !chose()) offers(wants).then(setOffer, () => {});
  }, [locale, offers]);
  if (!offer) return null;
  return (
    <aside className="suggest" lang={TAGS[offer.to]} aria-label={LOCALE_NAMES[offer.to]}>
      <p>{offer.text}</p>
      <a className="btn btn-primary" href={pathOf(offer.to, kind)} hrefLang={offer.to} onClick={() => remember(offer.to)}>{offer.go}</a>
      <button className="btn btn-ghost btn-icon" aria-label={offer.close} onClick={() => { remember("en"); setOffer(null); }}><Icon name="close" /></button>
    </aside>
  );
}
