// What the page says. Each language has its own file, written in that language rather than translated, and this type
// keeps them the same shape. Words of the product's own screens come from @recordem/i18n.
import type { Lines } from "../example";

type Block = { title: string; text: string };
export type Notes = {
  title: string;
  /** Day and length, as the portal writes them. */
  when: string;
  summary: string;
  actions: { who: string; what: string }[];
  topics: { title: string; points: string[] }[];
};

export type Content = {
  meta: { title: string; description: string; ogAlt: string; ogLine: string; jsonLd: string; offer: string };
  skip: string;
  home: string;
  nav: { label: string; developers: string; pricing: string };
  /** Between the two products, at the top of both pages. */
  products: { label: string; meetings: string; dictation: string };
  openApp: string;

  headline: [string, string];
  lede: string;
  seeMeeting: string;
  fine: string;

  record: Block & { screen: string; clock: string };
  notes: Block & { share: string; screen: string; example: Notes };
  voices: Block & { screen: string };
  agents: Block & { connect: string; screen: string; question: string; searched: string; answer: string };
  dictation: string;
  dictationMore: string;

  sample: Block & { madeUp: string; goTo: string; transcript: string; meeting: Notes; lines: Lines };

  build: Block & {
    samples: string;
    parts: { api: string; sdk: string; desktop: string; cli: string; mcp: string; webhooks: string };
    tabs: { backend: { label: string; note: string }; desktop: { label: string; note: string }; agent: { label: string; note: string } };
  };
  host: Block & { server: string; serverLicense: string; packages: string; packagesLicense: string };

  pricing: Block & {
    solo: { name: string; price: string; text: string; points: string[] };
    own: { name: string; price: string; text: string; points: string[]; button: string };
  };

  /** The dictation page. */
  dictate: {
    meta: { title: string; description: string; jsonLd: string };
    headline: [string, string];
    lede: string;
    fine: string;
    seeHow: string;
    /** The hero's picture: an email being written by voice. */
    hero: { screen: string; toLabel: string; to: string; subjectLabel: string; subject: string; body: string };
    anywhere: Block & { screen: string; shortcut: string };
    clean: Block & { screen: string; said: string; written: string; words: string[] };
    mac: Block & { screen: string; recent: { text: string; when: string }[] };
    languages: Block & { screen: string; lines: string[] };
    calls: Block & { link: string };
  };

  foot: { label: string; line: string; docs: string; license: string };
  /** On the English page, to someone whose browser asks for this language. */
  suggest: { text: string; go: string };
};
