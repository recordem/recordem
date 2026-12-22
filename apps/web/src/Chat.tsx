// Asking the meetings: a conversation (its questions, answers and where each thing was said), on the home page about all
// of them and beside a meeting about that one.
import type { Translator } from "@recordem/i18n";
import type { Chat, ChatStep, ChatTurn, Citation, Transcript } from "@recordem/sdk";
import { Icon } from "@recordem/ui";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { ask, forget, onChats, useChat } from "./chats";
import { clock, linesClass, speakerName } from "./format";
import { useT } from "./i18n";
import { link, list, navigate } from "./router";

/** Where a citation is in the portal. */
export const placeOf = (c: Citation) => `/m/${c.meeting.id}?r=${c.recording_id}${c.start_ms === null ? "" : `&t=${c.start_ms}`}`;

/** Too narrow for two columns: a panel covers the page instead of sitting beside it. */
const NARROW = "(max-width: 900px)";
export function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW), on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

type Cite = (c: Citation) => void;

/** An answer: paragraphs, lists and bold, with a button where it says [^n]. Nothing else of Markdown, and never HTML. */
function Answer({ turn, here, open, onCite }: { turn: ChatTurn; here?: string; open?: Citation | null; onCite: Cite }) {
  const { t } = useT();
  const inline = (text: string) => {
    let last = "";   // the call cited just before: its name isn't said twice in a row
    return text.split(/(\*\*[^*]+\*\*|\s*\[\^\d+\])/).map((p, i): ReactNode => {
      const n = p.match(/^\s*\[\^(\d+)\]$/)?.[1];
      if (n) {
        const c = turn.citations.find((x) => x.n === Number(n));
        if (!c) return null;
        const at = c.start_ms === null ? null : clock(c.start_ms), title = c.meeting.title || t("untitled");
        const known = c.meeting.id === here || c.recording_id === last;
        last = c.recording_id;
        return (
          <Fragment key={i}> <button className="cite" title={at ? `${title}, ${at}` : title} aria-pressed={open === c} onClick={() => onCite(c)}>
            {!known && <span>{title}</span>}{known ? at ?? t("cite_notes") : at && ` ${at}`}
          </button></Fragment>
        );
      }
      if (p.trim()) last = "";
      return p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b> : p;
    });
  };
  const blocks: { list: "ul" | "ol" | null; lines: string[] }[] = [];
  for (const raw of (turn.answer ?? "").split("\n")) {
    const line = raw.trim().replace(/^#+\s+/, "");
    if (!line) { blocks.push({ list: null, lines: [] }); continue; }
    const item = line.match(/^(?:([-*•])|\d+[.)])\s+(.*)$/);
    const kind = item ? (item[1] ? "ul" : "ol") : null;
    const block = blocks.at(-1);
    if (block?.lines.length && block.list === kind) block.lines.push(item?.[2] ?? line);
    else blocks.push({ list: kind, lines: [item?.[2] ?? line] });
  }
  return blocks.filter((b) => b.lines.length).map((b, i) => {
    if (!b.list) return <p key={i}>{inline(b.lines.join(" "))}</p>;
    const List = b.list;
    return <List key={i}>{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</List>;
  });
}

/** What it looked at, in a line: the words, then the meetings. */
function stepsText({ t }: Translator, steps: ChatStep[], others: boolean) {
  const quoted = [...new Set(steps.flatMap((s) => (s.query ?? "").split(/\s+or\s+/i)).map((w) => w.replaceAll('"', "").trim()))].filter(Boolean).map((w) => `"${w}"`);
  const words = quoted.length > 3 ? t("step_more", { words: quoted.slice(0, 3).join(", "), n: quoted.length - 3 }) : quoted.join(", ");
  const names = [...new Set(steps.flatMap((s) => (s.meeting ? [s.meeting.title || t("untitled")] : [])))];
  const read = names.length > 3 ? t("step_more", { words: names.slice(0, 3).join(", "), n: names.length - 3 }) : names.join(", ");
  return [
    steps.some((s) => s.kind === "list") && t("step_list"), steps.some((s) => s.kind === "tasks") && t("step_tasks"),
    words && t(others ? "step_search_others" : "step_search", { words }), read && t("step_read", { name: read }),
  ].filter((x): x is string => !!x);
}

function Thread({ id, meeting, live, focus = true, open, onCite, suggestions }: {
  id: string; meeting?: string; live?: boolean; focus?: boolean; open?: Citation | null; onCite: Cite; suggestions: string[];
}) {
  const tr = useT(), { t } = tr;
  const { turns, error } = useChat(id);
  const end = useRef<HTMLDivElement>(null);
  const last = turns?.at(-1), busy = last?.status === "answering";
  // The answer stays in view as it grows, until its question would leave by the top.
  const asked = useRef<HTMLDivElement>(null);
  const size = (last?.answer?.length ?? 0) + (last?.steps.length ?? 0);
  useEffect(() => {
    if (!busy || !asked.current || !end.current) return;
    const box = asked.current.closest(".thread-box"), top = box ? box.getBoundingClientRect().top : 0;
    if (asked.current.getBoundingClientRect().top - top > 24) end.current.scrollIntoView({ block: "end" });
  }, [busy, size, turns?.length]);
  const send = (q: string) => void ask(id, q, meeting);
  return (
    <>
      <div className="thread-box">
        <div className="thread" aria-live="polite" aria-busy={busy}>
          {!turns?.length && <p className="t2">{t("ask_empty")}</p>}
          {turns?.map((turn, i) => (
            <div className="turn" key={turn.id === "new" ? `new${i}` : turn.id} ref={turn === last ? asked : undefined}>
              {turn.during_ms !== null && !live && <p className="asked t2">{t("ask_during", { time: clock(turn.during_ms) })}</p>}
              <p className="q">{turn.question}</p>
              <div className="a">
                {turn.steps.length > 0 && <p className="steps">{stepsText(tr, turn.steps, !!meeting).map((s) => <span key={s}>{s}</span>)}</p>}
                {turn.status === "answering" && !turn.answer && <p className="t2 looking"><Icon name="spark" />{t("ask_looking")}</p>}
                {turn.answer && <Answer turn={turn} here={meeting} open={open} onCite={onCite} />}
                {turn.status === "failed" && <p className="hstack"><span className="t2">{t("ask_failed")}</span>{turn === last && <button className="btn btn-sm" onClick={() => send(turn.question)}>{t("try_again")}</button>}</p>}
              </div>
            </div>
          ))}
          {error === "too_many" && <p className="notice">{t("ask_too_many")}</p>}
          {error === "failed" && <p className="notice error">{t("ask_failed")}</p>}
        </div>
        <div ref={end} className="thread-end" />
      </div>
      <div className="ask-foot">
        {(!turns?.length || live) && !busy && (
          <div className="sugg">{suggestions.map((q) => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>
        )}
        <Composer busy={busy} placeholder={turns?.length ? t("ask_more") : meeting ? t(live ? "ask_live" : "ask_this") : t("ask_any")} focus={focus} onAsk={send} />
      </div>
    </>
  );
}

function Composer({ busy, placeholder, focus, onAsk }: { busy: boolean; placeholder: string; focus: boolean; onAsk: (q: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  // Ready to type where a keyboard is at hand; on a phone it would cover the page.
  useEffect(() => { if (focus && matchMedia("(hover: hover)").matches) box.current?.focus({ preventScroll: true }); }, []);
  const send = () => { const q = text.trim(); if (!q || busy) return; setText(""); onAsk(q); };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={box} rows={1} value={text} maxLength={2000} placeholder={placeholder} aria-label={placeholder} enterKeyHint="send" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <button className="btn btn-primary" disabled={busy || !text.trim()}><Icon name="spark" />{t("ask")}</button>
    </form>
  );
}

/** A conversation about every meeting, in the place of the home page's list. */
export function HomeChat({ id, open, onCite }: { id: string; open: Citation | null; onCite: Cite }) {
  const { t } = useT();
  const { turns } = useChat(id);
  const remove = async () => { if (confirm(t("chat_delete_ask"))) await forget(id).then(() => navigate(list()), () => {}); };
  return (
    <div className="chat">
      <div className="chat-head">
        <a className="back" {...link(list())}><Icon name="left" />{t("nav_all")}</a>
        {!!turns?.length && turns.at(-1)!.status !== "answering" && <button className="btn btn-ghost btn-icon btn-sm" aria-label={t("chat_delete")} title={t("chat_delete")} onClick={remove}><Icon name="trash" /></button>}
      </div>
      <Thread key={id} id={id} open={open} onCite={onCite} suggestions={[t("q_decided"), t("q_mine"), t("q_last")]} />
    </div>
  );
}

/** The latest conversations, by their first question. */
export function Chats({ current }: { current: string | null }) {
  const { t } = useT();
  const [chats, setChats] = useState<Chat[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const load = useCallback(() => { api.chats.list({ limit: 8 }).then((r) => { setChats(r.items); setNext(r.next); }, () => {}); }, []);
  useEffect(() => { load(); return onChats(load); }, [load]);
  const more = () => api.chats.list({ limit: 30, cursor: next! }).then((r) => { setChats((c) => [...c, ...r.items]); setNext(r.next); }, () => {});
  if (!chats.length) return null;
  return (
    <nav className="talks" aria-label={t("chats")}>
      <h2 className="day-label">{t("chats")}</h2>
      {chats.map((c) => <a key={c.id} aria-current={c.id === current ? "page" : undefined} {...link(`/ask/${c.id}`)}>{c.title}</a>)}
      {next && <button className="link sm" onClick={more}>{t("search_more")}</button>}
    </nav>
  );
}

/** The lines around what a citation points at, without leaving the conversation. */
export function Source({ cite, onClose }: { cite: Citation; onClose: () => void }) {
  const tr = useT(), { t } = tr;
  const [script, setScript] = useState<Transcript | null>(null);
  useEffect(() => {
    let wanted = true;
    setScript((s) => (s?.recording_id === cite.recording_id ? s : null));
    if (cite.start_ms !== null) api.recordings.getTranscript(cite.recording_id).then((x) => { if (wanted) setScript(x); }, () => {});
    return () => { wanted = false; };
  }, [cite]);
  const segs = script?.segments ?? [], i = segs.findLastIndex((s) => s.start_ms <= (cite.start_ms ?? -1)), from = Math.max(0, i - 2);
  return (
    <aside className="source" aria-label={cite.meeting.title || t("untitled")}>
      <header>
        <div><b>{cite.meeting.title || t("untitled")}</b><p className="t2 sm">{tr.when(cite.meeting.starts_at)}</p></div>
        <button className="btn btn-ghost btn-icon btn-sm" aria-label={t("close")} onClick={onClose}><Icon name="close" /></button>
      </header>
      {i >= 0 && (
        <ol className={linesClass(segs.slice(from, i + 3))}>
          {segs.slice(from, i + 3).map((s, j) => (
            <li key={j} className={`line${from + j === i ? " is-now" : ""}`}>
              <span className="who">{speakerName(t, s, segs, script!.speakers)}</span><span className="at">{clock(s.start_ms)}</span><p>{s.text}</p>
            </li>
          ))}
        </ol>
      )}
      <a className="btn" {...link(placeOf(cite))}>{t("cite_open")}</a>
    </aside>
  );
}

/** The conversation about a meeting, beside it, or over it on a phone. The same one during the call and after. */
export function MeetingChat({ meeting, live, focus, onCite, onClose }: { meeting: string; live: boolean; focus: boolean; onCite: Cite; onClose: () => void }) {
  const { t } = useT();
  const narrow = useNarrow();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    api.chats.list({ meeting_id: meeting, limit: 1 }).then((r) => setId(r.items[0]?.id ?? crypto.randomUUID()), () => setId(crypto.randomUUID()));
  }, [meeting]);
  useEffect(() => {
    if (!narrow) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [narrow, onClose]);
  const panel = (
    <aside className="ask-panel" aria-label={t("ask")}>
      <header>
        <b><Icon name="spark" />{t("ask")}</b><span className="t2 sm">{t("ask_private")}</span>
        <button className="btn btn-ghost btn-icon btn-sm" aria-label={t("close")} onClick={onClose}><Icon name="close" /></button>
      </header>
      {id && <Thread id={id} meeting={meeting} live={live} focus={focus} onCite={onCite}
        suggestions={live ? [t("q_missed"), t("q_so_far"), t("q_next")] : [t("q_who"), t("q_pending"), t("q_before")]} />}
    </aside>
  );
  // Out of the page's container, which a fixed panel would otherwise be placed by.
  return narrow ? createPortal(<><div className="ask-shade" onClick={onClose} />{panel}</>, document.body) : panel;
}
