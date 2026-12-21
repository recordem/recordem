// Pictures of the product, made of its own components, so they change when it does. They are pictures: `inert` keeps
// their buttons out of the way of keyboards and screen readers, which get the figure's label instead.
import { Avatar, Icon, Mark, Timeline, voices, type Track } from "@recordem/ui";
import type { ReactNode } from "react";
import type { Notes as NotesText } from "./content/types";
import { SHARING } from "./features";
import { usePage, type Page } from "./page";
import { ANSWER, clock, NAMES, PILOT, QUESTION, RELEASE, SAID, TOTAL, type Person } from "./example";

export const PEOPLE: Person[] = ["ana", "bruno", "you", "carla"];
const VOICE = voices(SAID.map(([who]) => who), "you");
export const voiceOf = (p: Person) => VOICE.get(p)!;
export const nameOf = (p: Person, t: Page["t"]) => (p === "you" ? t("you") : NAMES[p]);
export const tracks = (t: Page["t"]): Track[] => PEOPLE.map((p) => ({
  key: p, name: nameOf(p, t), voice: voiceOf(p),
  spans: SAID.filter(([who]) => who === p).map(([, start, end]) => ({ start: start * 1000, end: end * 1000 })),
}));

export function Screen({ label, className, dark, children }: { label: string; className: string; dark?: boolean; children: ReactNode }) {
  return <figure className="screen" role="img" aria-label={label}><div className={className} data-theme={dark ? "dark" : undefined} inert>{children}</div></figure>;
}

export const Titlebar = ({ children }: { children: ReactNode }) => <div className="titlebar" aria-hidden="true"><i /><i /><i /><span>{children}</span></div>;

/** Summary, action items and, with `topics`, the topics. */
export function Notes({ notes, topics }: { notes: NotesText; topics?: boolean }) {
  const { t } = usePage();
  return (
    <div className="notes">
      <h3>{t("summary")}</h3>
      <p>{notes.summary}</p>
      <h3>{t("actions")}</h3>
      <ul>{notes.actions.map((a) => <li key={a.who}><b>{a.who}</b>: {a.what}</li>)}</ul>
      {topics && <>
        <h3>{t("topics")}</h3>
        {notes.topics.map((x, i) => <details key={x.title} open={i === 0}><summary>{x.title}</summary><ul>{x.points.map((p) => <li key={p}>{p}</li>)}</ul></details>)}
      </>}
    </div>
  );
}

const Dismiss = () => <span className="btn btn-ghost btn-icon btn-sm"><Icon name="close" /></span>;

export function ReadyScreen() {
  const { c, t } = usePage();
  const { meeting } = c.sample;
  return (
    <Screen label={c.notes.screen} className="hero-shot">
      <div className="callcard enter">
        <span className="glyph ok"><Icon name="check" /></span>
        <div className="body"><span>{t("m_notes_ready")}</span><b>{meeting.title}</b></div>
        <div className="acts"><span className="btn btn-primary">{t("m_open_button")}</span><Dismiss /></div>
      </div>
      <div className="window">
        <Titlebar>app.recordem.dev</Titlebar>
        <div className="shot-in">
          <div><p className="shot-title">{meeting.title}</p><p className="t2 sm">{meeting.when}</p></div>
          <Notes notes={meeting} />
        </div>
      </div>
    </Screen>
  );
}

export function CallScreen() {
  const { c, t } = usePage();
  return (
    <Screen label={c.record.screen} className="desk call-desk">
      <div className="menubar"><span>Google Chrome</span><span className="mb-item"><Mark small mono /></span><span className="t2">{c.record.clock}</span></div>
      <div className="call-stage">
        <div className="callcard">
          <span className="glyph"><span className="dot" /></span>
          <div className="body"><span>{t("m_call_in", { app: "Google Meet" })}</span><b>{c.sample.meeting.title}</b><span className="link">{t("m_other")}</span></div>
          <div className="acts"><span className="btn btn-rec">{t("m_record")}</span><Dismiss /></div>
        </div>
        <div className="callwin">
          <Titlebar>Google Meet</Titlebar>
          <div className="tiles">
            {(["ana", "bruno", "carla", "you"] as const).map((p) => (
              <div key={p} className={`tile ${voiceOf(p)}${p === "ana" ? " speaking" : ""}`}><Avatar name={nameOf(p, t)} />{nameOf(p, t)}</div>
            ))}
          </div>
        </div>
      </div>
    </Screen>
  );
}

export function NotesScreen() {
  const { c, t } = usePage();
  const n = c.notes.example;
  return (
    <Screen label={c.notes.screen} className="window">
      <Titlebar>app.recordem.dev</Titlebar>
      <div className="shot-in">
        <div className="shot-head">
          <div><p className="shot-title">{n.title}</p><p className="t2 sm">{n.when}</p></div>
          <span className="hstack">
            <span className="btn"><Icon name="copy" />{t("copy_notes")}</span>
            {SHARING && <span className="btn btn-primary"><Icon name="share" />{t("share")}</span>}
          </span>
        </div>
        <Notes notes={n} topics />
      </div>
    </Screen>
  );
}

/** One line of the sample meeting. With `onAt`, its time is a button. */
export function Line({ i, now, onAt }: { i: number; now?: boolean; onAt?: (s: number) => void }) {
  const { c, t } = usePage();
  const [who, start] = SAID[i]!;
  return (
    <li className={`line ${voiceOf(who)}${now ? " is-now" : ""}`} aria-current={now || undefined} data-line={i}>
      <span className="who">{nameOf(who, t)}</span>
      {onAt
        ? <button className="at" aria-label={c.sample.goTo.replace("{time}", clock(start))} onClick={() => onAt(start)}>{clock(start)}</button>
        : <span className="at">{clock(start)}</span>}
      <p>{c.sample.lines[i]}</p>
    </li>
  );
}

export function VoicesScreen() {
  const { c, t } = usePage();
  const at = SAID[ANSWER]![1];
  return (
    <Screen label={c.voices.screen} className="voices-screen">
      <Timeline tracks={tracks(t)} total={TOTAL * 1000} at={at * 1000} t={t} head={<>
        <span className="btn btn-primary btn-sm"><Icon name="play" />{t("play")}</span>
        <span className="t2 sm grow hintline">{t("timeline_hint")}</span>
        <span className="t2 sm">{clock(at)} / {clock(TOTAL)}</span>
      </>} />
      <ol className="lines">{[QUESTION, ANSWER, PILOT, RELEASE].map((i) => <Line key={i} i={i} now={i === ANSWER} />)}</ol>
    </Screen>
  );
}

export function AgentScreen() {
  const { c } = usePage();
  const { title } = c.sample.meeting;
  return (
    <Screen label={c.agents.screen} className="chat" dark>
      <p className="chat-ask">{c.agents.question}</p>
      <p className="chat-did t2 sm"><Mark small />{c.agents.searched}</p>
      <p>{c.agents.answer}</p>
      <p className="chat-from">{[ANSWER, PILOT].map((i) => <span key={i} className="badge"><Icon name="play" />{title}, {clock(SAID[i]![1])}</span>)}</p>
    </Screen>
  );
}
