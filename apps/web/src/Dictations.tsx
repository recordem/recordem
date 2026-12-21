// What the person dictated on their Mac, newest first and by day: the text to copy again, the audio to hear again, and a
// search over the words (?q=, in the address like the meetings' search). Only theirs: the API never lists anyone else's.
import type { components } from "@recordem/sdk";
import { Icon } from "@recordem/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { dayKey } from "./format";
import { Frame, Loading } from "./Frame";
import { Marked, SearchBox } from "./Home";
import { useT } from "./i18n";
import { navigate, usePath } from "./router";

type Dictation = components["schemas"]["Dictation"];

export function Dictations() {
  const tr = useT(), { t } = tr;
  usePath();
  const q = new URLSearchParams(location.search).get("q") ?? "";
  const [page, setPage] = useState<{ q: string; items: Dictation[]; next: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const load = useCallback((cursor?: string) => {
    const n = ++asked.current;
    api.dictations.list({ q: q || undefined, limit: 50, cursor }).then(
      (r) => { if (n === asked.current) { setError(null); setPage((p) => ({ q, items: cursor && p?.q === q ? [...p.items, ...r.items] : r.items, next: r.next })); } },
      (e: Error) => { if (n === asked.current) setError(e.message); });
  }, [q]);
  useEffect(() => { load(); }, [load]);

  const byDay = useMemo(() => {
    const m = new Map<string, Dictation[]>();
    for (const d of page?.items ?? []) {
      const k = dayKey(new Date(d.started_at));
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return m;
  }, [page]);
  const gone = (id: string) => setPage((p) => p && { ...p, items: p.items.filter((d) => d.id !== id) });

  return (
    <Frame>
      <main className="settings dictations">
        <div><h1>{t("dt_title")}</h1><p className="t2 sub">{t("dt_sub")}</p></div>
        <SearchBox value={q} placeholder={t("dt_search")} onChange={(next) => navigate(next ? `/dictations?${new URLSearchParams({ q: next })}` : "/dictations", true)} />
        {error && <p className="notice error">{error}</p>}
        {!page && !error && <Loading />}
        {page && !page.items.length && (q
          ? <div className="empty"><b>{t("search_none", { q })}</b></div>
          : <div className="empty"><b>{t("dt_none")}</b><p>{t("dt_none_sub")}</p></div>)}
        <div className="days" aria-busy={!!page && page.q !== q}>
          {[...byDay].map(([k, items]) => (
            <section key={k}>
              <h2 className="day-label">{tr.day(new Date(`${k}T12:00:00`))}</h2>
              <ul className="list">{items.map((d) => <Item key={d.id} d={d} q={page!.q} onGone={() => gone(d.id)} />)}</ul>
            </section>
          ))}
        </div>
        {page?.next && <button className="btn more" onClick={() => load(page.next!)}>{t("dt_more")}</button>}
      </main>
    </Frame>
  );
}

function Item({ d, q, onGone }: { d: Dictation; q: string; onGone: () => void }) {
  const tr = useT(), { t } = tr;
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const copy = () => navigator.clipboard.writeText(d.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => setFailed(t("copy_failed")));
  const remove = () => api.dictations.delete(d.id).then(onGone, (e: Error) => setFailed(e.message));
  const about = [tr.time(d.started_at), d.app && t("dt_in", { app: d.app }), d.language?.toUpperCase(), `${Math.max(1, Math.round(d.duration_ms / 1000))} s`].filter(Boolean).join(" · ");
  return (
    <li className="dictation" data-id={d.id}>
      <p className="said">{q ? <Marked text={d.text} q={q} /> : d.text}</p>
      <div className="dictation-foot">
        <span className="t2 sm">{about}</span>
        <span className="hstack">
          {d.audio ? <Player id={d.id} /> : <span className="badge">{t("dt_text_only")}</span>}
          <button className="btn btn-sm" onClick={copy}><Icon name={copied ? "check" : "copy"} />{copied ? t("copied") : t("copy")}</button>
          {asking
            ? <><button className="btn btn-sm btn-rec" onClick={remove}>{t("dt_delete_ask")}</button><button className="btn btn-ghost btn-sm" onClick={() => setAsking(false)}>{t("cancel")}</button></>
            : <button className="btn btn-ghost btn-icon btn-sm" aria-label={t("md_delete")} title={t("md_delete")} onClick={() => setAsking(true)}><Icon name="trash" /></button>}
        </span>
      </div>
      {failed && <p className="notice error">{failed}</p>}
    </li>
  );
}

/** Asks for the audio's short-lived link only when it is played. */
function Player({ id }: { id: string }) {
  const { t } = useT();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const toggle = async () => {
    if (!audio.current) {
      const { url } = await api.dictations.getDictationAudioUrl(id);
      const a = new Audio(url);
      a.onplay = () => setPlaying(true);
      a.onpause = a.onended = () => setPlaying(false);
      audio.current = a;
    }
    const a = audio.current;
    if (a.paused) void a.play().catch(() => {}); else a.pause();
  };
  useEffect(() => () => audio.current?.pause(), []);
  return <button className="btn btn-sm" aria-pressed={playing} onClick={toggle}><Icon name={playing ? "pause" : "play"} />{playing ? t("pause") : t("play")}</button>;
}
