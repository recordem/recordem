// The timeline: a month calendar (days with meetings marked) next to the meetings of the month or of the picked day.
import type { Meeting } from "@recordem/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { signOut } from "./auth";
import { callApp, day, dayKey, duration, monthTitle, time } from "./format";
import { link, navigate } from "./router";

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
  // The month, or the day picked in it, is in the address (?on=2026-12 or ?on=2026-12-04): back and reload keep it.
  const on = new URLSearchParams(location.search).get("on")?.match(/^\d{4}-(0[1-9]|1[0-2])(-\d\d)?$/)?.[0] ?? dayKey(new Date()).slice(0, 7);
  const show = (on: string) => navigate(`/?on=${on}`, true);
  const picked = on.length > 7 ? on : null;
  const monthKey = on.slice(0, 7);
  const month = useMemo(() => new Date(`${monthKey}-01T00:00:00`), [monthKey]);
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
        if (e.type === "recording.created" || e.type === "transcript.final" || e.type === "recording.deleted" || e.type === "meeting.updated" || e.type === "meeting.deleted") load();
      },
    });
    return () => ctl.abort();
  }, [load]);

  const isLive = (m: Meeting) => live.get(m.id)?.on ?? m.live;
  // A recorder that went silent sends no event: only the list tells.
  const anyLive = !!items?.some(isLive);
  useEffect(() => {
    if (!anyLive) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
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
    <div className="shell">
      <header className="top">
        <a className="brand" {...link("/")}><span className="dot" /> Recordem</a>
        <nav className="top-actions">
          <a className="muted small" {...link("/agents")}>Agents</a>
          <a className="muted small" {...link("/settings")}>Settings</a>
          <button className="ghost small" onClick={signOut}>Sign out</button>
        </nav>
      </header>
      <div className="home">
        <aside>
          <Calendar month={month} counts={byDay} picked={picked}
            onMonth={(d) => show(dayKey(d).slice(0, 7))}
            onPick={(k) => show(k === picked ? monthKey : k)} />
        </aside>
        <main>
          {error && <p className="error">{error}</p>}
          {!items && !error && <p className="muted">Loading…</p>}
          {items && !days.length && (
            <div className="empty">
              <p>No meetings {picked ? "on this day" : `in ${monthTitle(month)}`}.</p>
              <p className="muted">Recordings from the desktop recorder show up here as soon as a call starts.</p>
            </div>
          )}
          {days.map((k) => (
            <section key={k} className="day">
              <h2>{day(new Date(`${k}T12:00:00`))}</h2>
              <ul className="meetings">
                {byDay.get(k)!.map((m) => (
                  <li key={m.id}>
                    <a {...link(`/m/${m.id}`)}>
                      <span className="when">{time(m.starts_at)}</span>
                      <span className="what">
                        <b>{m.title || "Untitled meeting"}</b>
                        <span className="muted">{[callApp(m.call_key), duration(m.starts_at, m.ends_at)].filter(Boolean).join(" · ")}</span>
                      </span>
                      {isLive(m) && <span className="badge live">● Live</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </main>
      </div>
    </div>
  );
}

function Calendar(p: { month: Date; counts: Map<string, Meeting[]>; picked: string | null; onMonth: (d: Date) => void; onPick: (k: string) => void }) {
  const first = p.month;
  const lead = (first.getDay() + 6) % 7;                 // weeks start on Monday
  const total = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const today = dayKey(new Date());
  const cells = [...Array(lead).fill(null), ...Array.from({ length: total }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i + 1))];
  const shift = (n: number) => p.onMonth(new Date(first.getFullYear(), first.getMonth() + n, 1));
  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="ghost small" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
        <b>{monthTitle(first)}</b>
        <button className="ghost small" onClick={() => shift(1)} aria-label="Next month">›</button>
      </div>
      <div className="grid">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="dow">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const k = dayKey(d), n = p.counts.get(k)?.length ?? 0;
          return (
            <button key={i} className={`cell${n ? " has" : ""}${k === today ? " today" : ""}${k === p.picked ? " picked" : ""}`}
              disabled={!n} onClick={() => p.onPick(k)} title={n ? `${n} meeting${n > 1 ? "s" : ""}` : undefined}>
              {d.getDate()}
              {n > 0 && <i />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
