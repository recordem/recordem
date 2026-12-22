// The timeline: a month calendar (days with meetings marked) and the conversations, next to the meetings of the month or of
// the picked day, what a search found, or a conversation (/ask/<id>).
import type { Translator } from "@recordem/i18n";
import type { Citation, components, Meeting } from "@recordem/sdk";
import { Icon } from "@recordem/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { Chats, HomeChat, placeOf, Source, useNarrow } from "./Chat";
import { ask, useCanAsk } from "./chats";
import { clock, dayKey, duration, meetingName, peopleLine } from "./format";
import { Frame, Loading } from "./Frame";
import { useT } from "./i18n";
import { link, navigate, usePath } from "./router";

type Hit = components["schemas"]["SearchHit"];

async function monthMeetings(month: Date): Promise<Meeting[]> {
  const from = new Date(month.getFullYear(), month.getMonth(), 1);
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  const out: Meeting[] = [];
  let cursor: string | undefined;
  do {
    const data = await api.meetings.list({ from: from.toISOString(), to: to.toISOString(), limit: 200, cursor });
    out.push(...data.items);
    cursor = data.next ?? undefined;
  } while (cursor);
  return out;
}

export function Home() {
  const tr = useT(), { t } = tr;
  const path = usePath();   // back and forward change the address, and what is read from it below
  // The month, or the day picked in it, and the search are in the address (?on=2026-12-04&q=…): back and reload keep them.
  const params = new URLSearchParams(location.search);
  const on = params.get("on")?.match(/^\d{4}-(0[1-9]|1[0-2])(-\d\d)?$/)?.[0] ?? dayKey(new Date()).slice(0, 7);
  const q = params.get("q") ?? "";
  const show = (next: { on?: string; q?: string }) =>
    navigate(`/?${new URLSearchParams({ on: next.on ?? on, ...((next.q ?? q) && { q: next.q ?? q }) })}`, true);
  const picked = on.length > 7 ? on : null;
  const monthKey = on.slice(0, 7);
  const month = useMemo(() => new Date(`${monthKey}-01T00:00:00`), [monthKey]);
  const canAsk = useCanAsk();
  const chat = path.match(/^\/ask\/([0-9a-f-]{36})/)?.[1] ?? null;
  const [cite, setCite] = useState<Citation | null>(null);
  const narrow = useNarrow();
  useEffect(() => setCite(null), [chat]);
  // Without a question, an empty conversation, which suggests some.
  const start = (question: string) => {
    const id = crypto.randomUUID();
    if (question) void ask(id, question);
    navigate(`/ask/${id}`);
  };
  const [items, setItems] = useState<Meeting[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Calls that started or ended, and when: newer than the list, which says which ones were live when it was read.
  const [live, setLive] = useState<Map<string, { on: boolean; at: number }>>(new Map());

  // Only the last answer asked for counts: an earlier one may come later, with another month.
  const asked = useRef(0);
  const load = useCallback(() => {
    const n = ++asked.current, at = Date.now();
    monthMeetings(month).then(
      (x) => {
        if (n !== asked.current) return;
        setItems(x); setError(null);
        setLive((m) => new Map([...m].filter(([, e]) => e.at >= at)));
      },
      (e: Error) => { if (n === asked.current) setError(e.message); });
  }, [month]);
  useEffect(() => { setItems(null); setError(null); load(); }, [load]);

  // New recordings appear, and meetings being recorded show as live, without reloading.
  useEffect(() => {
    const ctl = new AbortController();
    const mark = (id: string, on: boolean) => setLive((m) => new Map(m).set(id, { on, at: Date.now() }));
    void api.stream({
      signal: ctl.signal,
      onOpen: load,
      onEvent: (e) => {
        if (e.type === "transcript.live") mark(e.meeting_id, true);
        if (e.type === "recording.ended" || e.type === "transcript.final") mark(e.meeting_id, false);
        if (["recording.created", "transcript.final", "transcript.speakers", "recording.deleted", "meeting.updated", "meeting.deleted"].includes(e.type)) load();
      },
    });
    return () => ctl.abort();
  }, [load]);

  const isLive = (m: Meeting) => live.get(m.id)?.on ?? m.live;
  // A recorder that went silent sends no event: only the list tells.
  const anyLive = !!items?.some(isLive);
  useEffect(() => {
    if (!anyLive) return;
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [anyLive, load]);

  const byDay = useMemo(() => {
    const m = new Map<string, Meeting[]>();
    for (const x of items ?? []) {
      const k = dayKey(new Date(x.starts_at));
      m.set(k, [...(m.get(k) ?? []), x]);
    }
    return m;
  }, [items]);
  const days = [...byDay.keys()].filter((k) => !picked || k === picked);

  return (
    <Frame back={false}>
      <div className={`home${chat ? " talking" : ""}${chat && cite ? " citing" : ""}`}>
        <aside className="home-side">
          <Calendar month={month} counts={byDay} picked={picked} tr={tr}
            onMonth={(d) => show({ on: dayKey(d).slice(0, 7), q: "" })}
            onPick={(k) => show({ on: k === picked ? monthKey : k, q: "" })} />
          {canAsk && <Chats current={chat} />}
        </aside>
        {chat && <main><HomeChat id={chat} open={cite} onCite={(c) => (narrow || c.start_ms === null ? navigate(placeOf(c)) : setCite(c))} /></main>}
        {chat && cite && <Source cite={cite} onClose={() => setCite(null)} />}
        {!chat && <main>
          <SearchBox value={q} onChange={(q) => show({ q })} onAsk={canAsk ? start : undefined} placeholder={canAsk ? t("ask_search") : undefined} />
          {q ? <Results q={q} canAsk={!!canAsk} /> : (
            <div className="days">
              {error && <p className="notice error">{error}</p>}
              {!items && !error && <Loading />}
              {items && !days.length && (
                <div className="empty">
                  <b>{picked ? t("none_day") : t("none_month", { month: tr.month(month) })}</b>
                  <p>{t("none_sub")}</p>
                  {!items.length && <a className="btn" href="https://github.com/recordem/recordem/releases/latest/download/Recordem.dmg">{t("get_app")}</a>}
                </div>
              )}
              {days.map((k) => (
                <section key={k}>
                  <h2 className="day-label">{tr.day(new Date(`${k}T12:00:00`))}</h2>
                  <ul className="list meetings">
                    {byDay.get(k)!.map((m) => (
                      <li key={m.id}>
                        <a className="row" {...link(`/m/${m.id}`)}>
                          <span className="when">{tr.time(m.starts_at)}</span>
                          <span className="main">
                            <b>{meetingName(tr, m)}</b>
                            {m.title && m.people.length > 0 && <span>{peopleLine(tr, m.people)}</span>}
                          </span>
                          {isLive(m)
                            ? <span className="badge badge-rec"><span className="dot live" />{t("recording")}</span>
                            : <span className="t2 sm long">{duration(m.starts_at, m.ends_at)}</span>}
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </main>}
      </div>
    </Frame>
  );
}

/** Searches a moment after the last key. Enter asks it as a question, where that can be done; else it searches at once. */
export function SearchBox({ value, placeholder, onChange, onAsk }: { value: string; placeholder?: string; onChange: (q: string) => void; onAsk?: (q: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState(value);
  const sent = useRef(value);
  // The address changed by other means (back, a day picked in the calendar).
  useEffect(() => { if (value !== sent.current) { sent.current = value; setText(value); } }, [value]);
  const send = (q: string) => { if (q !== sent.current) { sent.current = q; onChange(q); } };
  useEffect(() => {
    const timer = setTimeout(() => send(text.trim()), 250);
    return () => clearTimeout(timer);
  });
  // The page to come back to is the list, not a search for a question.
  const askIt = () => { setText(""); send(""); onAsk!(text.trim()); };
  return (
    <form className={`search${onAsk ? " asks" : ""}`} role="search" onSubmit={(e) => { e.preventDefault(); if (onAsk && text.trim()) askIt(); else send(text.trim()); }}>
      <Icon name="search" />
      <input className="input" type="text" value={text} maxLength={500} placeholder={placeholder ?? t("search")} aria-label={placeholder ?? t("search")} enterKeyHint={onAsk ? "go" : "search"}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setText(""); send(""); } }} />
      <span className="acts">
      {text && <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={t("search_clear")} onClick={() => { setText(""); send(""); }}><Icon name="close" /></button>}
      {onAsk && <button type="button" className="btn btn-primary ask" onClick={askIt}><Icon name="spark" /><span>{t("ask")}</span></button>}
      </span>
    </form>
  );
}

/** Hits grouped by meeting, in the order the first of each came. */
function Results({ q, canAsk }: { q: string; canAsk: boolean }) {
  const tr = useT(), { t, tn } = tr;
  const [found, setFound] = useState<{ q: string; hits: Hit[]; next: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let wanted = true;
    setError(null);
    api.search({ q, limit: 50 }).then(
      (r) => { if (wanted) setFound({ q, hits: r.items, next: r.next }); },
      (e: Error) => { if (wanted) setError(e.message); });
    return () => { wanted = false; };
  }, [q]);
  const more = async () => {
    const r = await api.search({ q, limit: 50, cursor: found!.next! }).catch((e: Error) => { setError(e.message); return null; });
    if (r) setFound((f) => (f?.q === q ? { q, hits: [...f.hits, ...r.items], next: r.next } : f));
  };
  if (error) return <p className="notice error">{error}</p>;
  if (!found) return <Loading />;
  if (!found.hits.length) return <div className="empty"><b>{t("search_none", { q: found.q })}</b><p>{t(canAsk ? "ask_none_sub" : "search_none_sub")}</p></div>;
  const groups = new Map<string, Hit[]>();
  for (const h of found.hits) groups.set(h.meeting.id, [...(groups.get(h.meeting.id) ?? []), h]);
  return (
    <section aria-label={t("search")} aria-busy={found.q !== q}>
      <h2 className="day-label" role="status">{found.next ? `${found.hits.length}+` : tn("results", found.hits.length)}</h2>
      <ul className="list found">
        {[...groups.values()].map((hits) => {
          const m = hits[0]!.meeting;
          const to = (h: Hit) => `/m/${m.id}${h.recording_id ? `?r=${h.recording_id}${h.segment ? `&t=${h.segment.start_ms}` : ""}` : ""}`;
          return (
            <li key={m.id}>
              <a className="hit-title" {...link(to(hits[0]!))}><b>{m.title || t("untitled")}</b><span className="t2 sm">{tr.when(m.starts_at)}</span></a>
              {hits.filter((h) => h.field !== "title").slice(0, 4).map((h, i) => (
                <a key={i} className="hit" {...link(to(h))}>
                  <span className="t2 sm">{h.segment ? `${clock(h.segment.start_ms)}  ${h.segment.speaker === "mic" ? t("you") : h.segment.speaker_name ?? ""}` : h.field === "attendees" ? "" : t("search_in_notes")}</span>
                  <span>{h.field === "attendees" ? t("search_in_people", { q: found.q }) : <Marked text={h.segment?.text ?? h.notes?.text ?? ""} q={found.q} />}</span>
                </a>
              ))}
            </li>
          );
        })}
      </ul>
      {found.next && <button className="btn more" onClick={more}>{t("search_more")}</button>}
    </section>
  );
}

const ACCENTED: Record<string, string> = { a: "[aàáâãäå]", c: "[cç]", e: "[eèéêë]", i: "[iìíîï]", n: "[nñ]", o: "[oòóôõö]", u: "[uùúûü]", y: "[yýÿ]" };

/** The words searched for, marked; a long text is cut around the first one. */
export function Marked({ text, q }: { text: string; q: string }) {
  const words = [...new Set(q.match(/[\p{L}\p{N}]+/gu) ?? [])].sort((a, b) => b.length - a.length);
  if (!words.length) return text;
  // As the search matches them: any accent, and from 4 letters on the start of a word, without a final "s".
  const loose = words.map((w) => {
    const letters = [...w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()], long = letters.length >= 4;
    if (letters.length >= 5 && letters.at(-1) === "s") letters.pop();
    return letters.map((l) => ACCENTED[l] ?? l).join("") + (long ? "[\\p{L}\\p{N}]*" : "");
  });
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${loose.join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const at = text.search(re);
  const from = at > 90 ? text.lastIndexOf(" ", at - 60) + 1 : 0;
  const cut = text.slice(from, from + 220);
  return (
    <>{from > 0 && "… "}{cut.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}{from + 220 < text.length && " …"}</>
  );
}

function Calendar({ month: first, counts, picked, onMonth, onPick, tr }: {
  month: Date; counts: Map<string, Meeting[]>; picked: string | null; onMonth: (d: Date) => void; onPick: (k: string) => void; tr: Translator;
}) {
  const { t, tn } = tr;
  const lead = (first.getDay() - tr.firstDay + 7) % 7;
  const total = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const today = dayKey(new Date());
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length: total }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1))];
  const shift = (n: number) => onMonth(new Date(first.getFullYear(), first.getMonth() + n, 1));
  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="btn btn-ghost btn-icon btn-sm" onClick={() => shift(-1)} aria-label={t("month_prev")}><Icon name="left" /></button>
        <span>{tr.month(first)}</span>
        <button className="btn btn-ghost btn-icon btn-sm" onClick={() => shift(1)} aria-label={t("month_next")}><Icon name="right" /></button>
      </div>
      <div className="cal-grid">
        {tr.weekdays().map((d, i) => <small key={i}>{d}</small>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const k = dayKey(d), n = counts.get(k)?.length ?? 0;
          return (
            <button key={i} className={[n && "has", k === today && "today", k === picked && "picked"].filter(Boolean).join(" ")}
              disabled={!n} aria-pressed={k === picked} onClick={() => onPick(k)} title={n ? tn("meetings", n) : undefined}>{d.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}
