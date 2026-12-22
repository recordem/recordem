// What someone with a link sees, without an account: the notes, and who said what when that was shared too.
import type { components } from "@recordem/sdk";
import { Icon, Logo, Timeline, voices, type Track } from "@recordem/ui";
import { useEffect, useMemo, useState } from "react";
import { clock, linesClass, duration, isVoice, speakerName } from "./format";
import { Loading } from "./Frame";
import { useT } from "./i18n";
import { NotesView } from "./NotesView";

type SharedMeeting = components["schemas"]["Shared"];
const SITE = __SITE_DOMAIN__ ? `https://${__SITE_DOMAIN__}` : "https://recordem.dev";

export function SharedPage({ token }: { token: string }) {
  const tr = useT(), { t } = tr;
  const [m, setM] = useState<SharedMeeting | null>(null);
  const [gone, setGone] = useState(false);
  const [soon, setSoon] = useState(false);   // the notes are being written
  const [error, setError] = useState(false);
  const [person, setPerson] = useState<string | null>(null);

  const load = () => {
    setError(false);
    fetch(`${__API_BASE__}/v1/shared/${encodeURIComponent(token)}`, { credentials: "omit", cache: "no-store" }).then(async (r) => {
      if (r.ok) { setM(await r.json()); setSoon(false); } else if (r.status === 409) setSoon(true); else if (r.status === 404 || r.status === 400) { setGone(true); setSoon(false); } else setError(true);
    }).catch(() => setError(true));
  };
  useEffect(load, [token]);
  // It completes itself: whoever opened it early only has to wait.
  useEffect(() => { if (!soon) return; const timer = setInterval(load, 5_000); return () => clearInterval(timer); }, [soon, token]);
  useEffect(() => { document.title = `${m?.title || t("shared_notes")} · Recordem`; }, [m, t]);

  const tracks = useMemo<Track[]>(() => {
    if (!m?.transcript) return [];
    const { people, lines } = m.transcript;
    const all = people.filter((p) => p.key !== "mic").map((p) => ({ channel: "system" as const, speaker: p.key }));
    const color = voices(people.map((p) => p.key), "mic");
    // Here nobody is "you": whoever recorded it goes by name, or as one more voice.
    return people.map((p) => ({
      key: p.key, voice: color.get(p.key)!, name: p.name ?? (p.key === "mic" ? t("shared_recorder") : speakerName(t, { channel: "system", speaker: p.key }, all)),
      spans: lines.filter((l) => l.person === p.key).map((l) => ({ start: l.start_ms, end: l.end_ms })),
    }));
  }, [m, t]);
  const of = (key: string) => tracks.find((x) => x.key === key);
  // A voice without a name, in notes shared without the transcript: its number is all there is to say.
  const owner = (o: string) => (!isVoice(o) ? o : of(o)?.name ?? (o === "mic" ? t("shared_recorder") : t("speaker_n", { n: o.split(":")[1] ?? "1" })));

  const cta = (
    <aside className="shared-cta">
      <div><b>{t("shared_cta")}</b><p className="t2">{t("shared_cta_sub")}</p></div>
      <a className="btn btn-primary btn-lg" href={`${SITE}/?utm_source=share&utm_medium=referral`}>{t("shared_cta_button")}</a>
    </aside>
  );
  return (
    <div className="shared">
      <a className="home-link" href={`${SITE}/?utm_source=share&utm_medium=referral`} aria-label="Recordem"><Logo /></a>
      {gone && <><main className="empty"><b>{t("shared_gone")}</b><p>{t("shared_gone_sub")}</p></main>{cta}</>}
      {soon && <><main className="empty" role="status"><b>{t("shared_soon")}</b><p>{t("shared_soon_sub")}</p></main>{cta}</>}
      {error && !soon && <main className="notice"><Icon name="alert" /><span className="body">{t("err_generic")}</span><button className="btn btn-sm" onClick={load}>{t("try_again")}</button></main>}
      {!m && !gone && !soon && !error && <Loading />}
      {m && (
        <>
          <main className="meeting">
            <div className="meeting-head"><div>
              <h1>{m.title || t("shared_notes")}</h1>
              <p>{[tr.day(m.starts_at), duration(m.starts_at, m.ends_at)].filter(Boolean).join(", ")}</p>
            </div></div>
            <NotesView t={t} notes={m.notes} owner={owner} />
            {m.transcript && (
              <>
                <Timeline t={t} tracks={tracks} total={Math.max(1, ...m.transcript.lines.map((l) => l.end_ms))} picked={person} onPick={(k) => setPerson((p) => (p === k ? null : k))} />
                {person && <p className="only"><span className="t2 sm">{t("only_person", { name: of(person)?.name ?? "" })}</span><button className="link sm" onClick={() => setPerson(null)}>{t("show_all")}</button></p>}
                <ol className={`${linesClass(m.transcript.lines)} transcript`} aria-label={t("transcript")}>
                  {m.transcript.lines.filter((l) => !person || l.person === person).map((l, i, ls) => (
                    <li key={i} className={`line ${of(l.person)?.voice ?? ""}${ls[i - 1]?.person === l.person ? " cont" : ""}`}>
                      {ls[i - 1]?.person !== l.person && <span className="who">{of(l.person)?.name}</span>}
                      <span className="at">{clock(l.start_ms)}</span>
                      <p>{l.text}</p>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </main>
          {cta}
        </>
      )}
    </div>
  );
}
