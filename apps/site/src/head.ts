// The part of <head> that changes with the page: title, description, the link preview, and where the other languages are.
import { LOCALES, TAGS, type Locale } from "@recordem/i18n";
import type { Content } from "./content/types";
import { DOWNLOAD, GITHUB, LICENSES, SITE } from "./links";
import { address, type Kind } from "./locales";

// Link previews have their own list of languages, with no Spanish for Latin America other than es_LA.
const OG: Record<Locale, string> = { en: "en_US", pt: "pt_BR", es: "es_LA" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function head(locale: Locale, kind: Kind, c: Content): string {
  const { meta, headline } = kind === "dictation" ? c.dictate : c;
  const url = address(locale, kind), image = `${SITE}/og-${locale}.png`, title = headline.join(" ");
  const named = (name: string, content: string) => `<meta name="${name}" content="${esc(content)}" />`;
  const og = (property: string, content: string) => `<meta property="og:${property}" content="${esc(content)}" />`;
  const alternate = (lang: string, href: string) => `<link rel="alternate" hreflang="${lang}" href="${href}" />`;
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication", name: "Recordem", url, inLanguage: TAGS[locale], description: meta.jsonLd,
        applicationCategory: "BusinessApplication", operatingSystem: "macOS 14.4 or later (Apple silicon)",
        downloadUrl: DOWNLOAD, image, license: LICENSES, publisher: { "@type": "Organization", name: "Recordem", url: address("en"), logo: `${SITE}/icon-512.png` },
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD", description: c.meta.offer },
      },
      { "@type": "SoftwareSourceCode", name: "recordem", codeRepository: GITHUB, programmingLanguage: ["TypeScript", "Rust"] },
    ],
  };
  return [
    `<title>${esc(meta.title)}</title>`,
    named("description", meta.description),
    `<link rel="canonical" href="${url}" />`,
    ...LOCALES.map((l) => alternate(l, address(l, kind))),
    alternate("x-default", address("en", kind)),
    og("type", "website"), og("site_name", "Recordem"), og("url", url), og("title", title), og("description", meta.description),
    og("locale", OG[locale]), ...LOCALES.filter((l) => l !== locale).map((l) => og("locale:alternate", OG[l])),
    og("image", image), og("image:width", "1200"), og("image:height", "630"), og("image:alt", c.meta.ogAlt),
    named("twitter:card", "summary_large_image"), named("twitter:image", image),
    `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`,
  ].join("\n    ");
}
