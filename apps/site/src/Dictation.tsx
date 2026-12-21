// The dictation page (recordem.dev/dictation): hold a key, talk, and the text goes where you type. Its pictures are made
// of the app's own pieces, like the meetings page's: the pill, the settings, the list of recent dictations.
import { Icon, Wave } from "@recordem/ui";
import { Block } from "./Block";
import { DOWNLOAD } from "./links";
import { pathOf } from "./locales";
import { usePage } from "./page";
import { NotesScreen, Screen, Titlebar } from "./Screens";

/** Dictation's pill as the app shows it at the foot of the screen while it listens. */
const Pill = () => <span className="pill"><span className="dot live" /><Wave /><span className="kbd">Esc</span></span>;

function HeroScreen() {
  const { c, t } = usePage();
  const { hero } = c.dictate;
  return (
    <Screen label={hero.screen} className="hero-shot dictate-shot">
      <div className="window">
        <Titlebar>{hero.subject}</Titlebar>
        <div className="mail">
          <p><span className="t2">{hero.toLabel}</span> {hero.to}</p>
          <p><span className="t2">{hero.subjectLabel}</span> {hero.subject}</p>
          <p className="mail-body">{hero.body}<span className="caret" /></p>
        </div>
      </div>
      <Pill />
    </Screen>
  );
}

function SettingsScreen() {
  const { c, t } = usePage();
  const { anywhere, clean } = c.dictate;
  return (
    <Screen label={anywhere.screen} className="window">
      <Titlebar>Recordem</Titlebar>
      <div className="shot-in">
        <div className="group">
          <div className="setting"><div className="lab"><b>{t("dc_dictate")}</b><span>{t("dc_sub")}</span></div><input type="checkbox" className="switch" checked readOnly /></div>
          <div className="setting"><div className="lab"><b>{t("dc_shortcut")}</b><span>{t("dc_shortcut_sub")}</span></div><span className="kbd">{anywhere.shortcut}</span></div>
          <div className="setting"><div className="lab"><b>{t("dc_fillers")}</b><span>{t("dc_fillers_sub")}</span></div><input type="checkbox" className="switch" checked readOnly /></div>
          <div className="setting"><div className="lab"><b>{t("dc_words")}</b></div><span className="hstack words-list">{clean.words.map((w) => <span key={w} className="badge">{w}</span>)}</span></div>
        </div>
      </div>
    </Screen>
  );
}

function CleanScreen() {
  const { c } = usePage();
  const { clean } = c.dictate;
  return (
    <Screen label={clean.screen} className="chat clean" dark>
      <p className="chat-did t2 sm"><Icon name="mic" />{clean.said}</p>
      <p className="written">{clean.written}</p>
    </Screen>
  );
}

function RecentScreen() {
  const { c, t } = usePage();
  const { mac } = c.dictate;
  return (
    <Screen label={mac.screen} className="window">
      <Titlebar>app.recordem.dev</Titlebar>
      <div className="recent">
        <p className="shot-title">{t("dt_title")}</p>
        {mac.recent.map((r) => (
          <div key={r.text} className="row">
            <span className="main"><span className="said-text">{r.text}</span><span className="t2 sm">{r.when}</span></span>
            <span className="btn btn-sm"><Icon name="play" />{t("play")}</span>
          </div>
        ))}
      </div>
    </Screen>
  );
}

function LanguagesScreen() {
  const { c } = usePage();
  const { languages } = c.dictate;
  return (
    <Screen label={languages.screen} className="chat" dark>
      {languages.lines.map((l) => <p key={l} className="chat-ask">{l}</p>)}
    </Screen>
  );
}

export function Dictation() {
  const { c, t, locale } = usePage();
  const d = c.dictate;
  return (
    <main id="main">
      <section className="hero">
        <div className="hero-in">
          <h1><span>{d.headline[0]}</span>{" "}<span>{d.headline[1]}</span></h1>
          <p className="lede">{d.lede}</p>
          <div className="cta">
            <a className="btn btn-primary btn-lg" href={DOWNLOAD} data-umami-event="download">{t("get_app")}</a>
            <a className="btn btn-lg" href="#anywhere">{d.seeHow}</a>
          </div>
          <p className="fine">{d.fine}</p>
          <HeroScreen />
        </div>
      </section>
      <Block id="anywhere" title={d.anywhere.title} screen={<SettingsScreen />}><p>{d.anywhere.text}</p></Block>
      <Block id="clean" title={d.clean.title} screen={<CleanScreen />}><p>{d.clean.text}</p></Block>
      <Block id="private" title={d.mac.title} screen={<RecentScreen />}><p>{d.mac.text}</p></Block>
      <Block id="languages" title={d.languages.title} screen={<LanguagesScreen />}><p>{d.languages.text}</p></Block>
      <Block id="calls" title={d.calls.title} screen={<NotesScreen />}>
        <p>{d.calls.text}</p>
        <p><a href={pathOf(locale, "meetings")}>{d.calls.link}</a></p>
      </Block>
    </main>
  );
}
