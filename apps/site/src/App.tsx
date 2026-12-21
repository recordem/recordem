// The landing pages (recordem.dev): one per product, with a switch between them at the top. Meetings: the line and the
// notes it ends in, then one block per thing the product does, each with its own screen, then a whole meeting to try,
// what developers get, and the price. Dictation: its own page (Dictation.tsx).
import { translator, type Locale } from "@recordem/i18n";
import { Icon, Logo } from "@recordem/ui";
import { useMemo } from "react";
import { Block } from "./Block";
import { CodeBlock, CodeTabs } from "./Code";
import type { Content } from "./content/types";
import { Dictation } from "./Dictation";
import { DICTATION, SHARING } from "./features";
import { LanguageChoice, Suggestion } from "./Languages";
import { AGENT, BACKEND, DESKTOP, DOCS, DOWNLOAD, GITHUB, inRepo, LICENSES, OPENAPI, SELF_HOST } from "./links";
import { usePortal } from "./source";
import { loadContent } from "./load";
import { KINDS, pathOf, PATHS, type Kind } from "./locales";
import { PageContext, usePage } from "./page";
import { Sample } from "./Sample";
import { AgentScreen, CallScreen, NotesScreen, ReadyScreen, VoicesScreen } from "./Screens";
import "@recordem/ui/styles.css";
import "./styles.css";

const offers = async (to: Locale) => ({ to, ...(await loadContent(to)).suggest, close: translator(to).t("close") });

function Home() {
  const { c, locale } = usePage();
  return <a className="home-link" href={PATHS[locale]} aria-label={c.home}><Logo /></a>;
}

/** Both are in the prerendered page; the `signed-in` class index.html puts on <html> picks one. */
function SignInOrOpen() {
  const { c, t } = usePage();
  return <><span className="if-out">{t("sign_in")}</span><span className="if-in">{c.openApp}</span></>;
}

/** Meeting notes or dictation: two pages, like two tabs. */
function Products() {
  const { c, locale, kind } = usePage();
  return (
    <nav className="products" aria-label={c.products.label}>
      {KINDS.map((k) => <a key={k} href={pathOf(locale, k)} aria-current={k === kind ? "page" : undefined}>{c.products[k]}</a>)}
    </nav>
  );
}

function Header() {
  const { c, kind } = usePage();
  const portal = usePortal();
  return (
    <header className="site-in top">
      <div className="brand"><Home /><Products /></div>
      <nav aria-label={c.nav.label}>
        {kind === "meetings" && <>
          <a className="wide" href="#developers">{c.nav.developers}</a>
          <a className="wide" href="#pricing">{c.nav.pricing}</a>
        </>}
        <a className="wide" href={GITHUB}>GitHub</a>
        <a className="btn" href={portal}><SignInOrOpen /></a>
      </nav>
    </header>
  );
}

function Hero() {
  const { c, t } = usePage();
  return (
    <section className="hero">
      <div className="hero-in">
        <h1><span>{c.headline[0]}</span>{" "}<span>{c.headline[1]}</span></h1>
        <p className="lede">{c.lede}</p>
        <div className="cta">
          <a className="btn btn-primary btn-lg" href={DOWNLOAD} data-umami-event="download">{t("get_app")}</a>
          <a className="btn btn-lg" href="#meeting">{c.seeMeeting}</a>
        </div>
        <p className="fine">{c.fine}</p>
        <ReadyScreen />
      </div>
    </section>
  );
}

function Developers() {
  const { c } = usePage();
  const { parts, tabs } = c.build;
  const list: [string, string, string][] = [
    ["API", parts.api, OPENAPI],
    ["SDK", parts.sdk, inRepo("packages/sdk")],
    ["Desktop SDK", parts.desktop, inRepo("packages/desktop-sdk")],
    ["CLI", parts.cli, inRepo("packages/cli")],
    ["MCP", parts.mcp, inRepo("apps/mcp")],
    ["Webhooks", parts.webhooks, `${inRepo("packages/sdk")}#readme`],
  ];
  return (
    <section className="dev" id="developers" aria-labelledby="dev-h">
      <div className="site-in">
        <div className="words"><h2 id="dev-h">{c.build.title}</h2><p>{c.build.text}</p></div>
        <div className="dev-grid">
          <ul className="parts">{list.map(([name, what, href]) => <li key={name}><a href={href}>{name}</a><span>{what}</span></li>)}</ul>
          <CodeTabs label={c.build.samples} tabs={[{ ...tabs.backend, code: BACKEND }, { ...tabs.desktop, code: DESKTOP }, { ...tabs.agent, code: AGENT }]} />
        </div>
        <div className="dev-grid own" id="self-host">
          <div>
            <h3>{c.host.title}</h3>
            <p>{c.host.text}</p>
            <dl>
              <div><dt>{c.host.server}</dt><dd>{c.host.serverLicense}</dd></div>
              <div><dt>{c.host.packages}</dt><dd>{c.host.packagesLicense}</dd></div>
            </dl>
          </div>
          <div className="editor" data-theme="dark"><CodeBlock code={SELF_HOST} /></div>
        </div>
      </div>
    </section>
  );
}

function Pricing() {
  const { c, t } = usePage();
  const { solo, own } = c.pricing;
  const plans = [{ ...solo, href: DOWNLOAD, button: t("get_app"), main: true }, { ...own, href: GITHUB, main: false }];
  return (
    <section className="site-in pricing" id="pricing" aria-labelledby="pricing-h">
      <div className="words"><h2 id="pricing-h">{c.pricing.title}</h2><p>{c.pricing.text}</p></div>
      <div className="plans">
        {plans.map((p) => (
          <div className="plan" key={p.name}>
            <h3>{p.name}</h3>
            <p className="price">{p.price}</p>
            <p className="t2">{p.text}</p>
            <ul>{p.points.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>
            <a className={`btn btn-lg${p.main ? " btn-primary" : ""}`} href={p.href} data-umami-event={p.main ? "download" : undefined}>{p.button}</a>
          </div>
        ))}
      </div>
    </section>
  );
}

function Footer() {
  const { c } = usePage();
  const portal = usePortal();
  return (
    <footer className="site-in foot">
      <div><Home /><p className="t2 sm">{c.foot.line}</p></div>
      <nav aria-label={c.foot.label}>
        <a href={GITHUB}>GitHub</a>
        <a href={DOCS}>{c.foot.docs}</a>
        <a href={LICENSES}>{c.foot.license}</a>
        <a href={portal}><SignInOrOpen /></a>
      </nav>
      <LanguageChoice />
    </footer>
  );
}

export function App({ locale, kind = "meetings", content: c }: { locale: Locale; kind?: Kind; content: Content }) {
  const page = useMemo(() => ({ locale, kind, c, t: translator(locale).t }), [locale, kind, c]);
  const { t } = page;
  const agents = usePortal("/agents");
  return (
    <PageContext value={page}>
      <div className="rc site">
        <a className="skip" href="#main">{c.skip}</a>
        <Header />
        {kind === "dictation" ? <Dictation /> : <main id="main">
          <Hero />
          <Block id="record" title={c.record.title} screen={<CallScreen />}>
            <p>{c.record.text}</p>
            <p className="aside">{t("o_tell")}</p>
          </Block>
          <Block id="notes" title={c.notes.title} screen={<NotesScreen />}>
            <p>{c.notes.text}</p>
            {SHARING && <p>{c.notes.share}</p>}
          </Block>
          <Block id="voices" title={c.voices.title} screen={<VoicesScreen />}><p>{c.voices.text}</p></Block>
          <Block id="agents" title={c.agents.title} screen={<AgentScreen />}>
            <p>{c.agents.text}</p>
            <p><a href={agents}>{c.agents.connect}</a></p>
          </Block>
          {DICTATION && <p className="site-in also">{c.dictation} <a href={pathOf(locale, "dictation")}>{c.dictationMore}</a></p>}
          <Block id="meeting" title={c.sample.title} screen={<Sample />}>
            <p>{c.sample.text}</p>
            <p className="aside">{c.sample.madeUp}</p>
          </Block>
          <Developers />
          <Pricing />
        </main>}
        <Footer />
        <Suggestion offers={offers} />
      </div>
    </PageContext>
  );
}
