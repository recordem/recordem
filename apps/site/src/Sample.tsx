// The whole sample meeting, working as the portal's meeting page does, only without sound: a name shows that person's
// lines, a time or a track moves the playhead and the transcript follows it.
import { Timeline } from "@recordem/ui";
import { useEffect, useRef, useState } from "react";
import { usePage } from "./page";
import { ANSWER, clock, SAID, TOTAL, type Person } from "./example";
import { Line, nameOf, Notes, Titlebar, tracks } from "./Screens";

export function Sample() {
  const { c, t } = usePage();
  const { meeting, transcript } = c.sample;
  const [at, setAt] = useState<number>(SAID[ANSWER]![1]);
  const [picked, setPicked] = useState<Person | null>(null);
  const box = useRef<HTMLDivElement>(null), moved = useRef(false);

  const shown = SAID.map((_, i) => i).filter((i) => !picked || SAID[i]![0] === picked);
  const now = shown.findLast((i) => SAID[i]![1] <= at) ?? shown[0]!;
  const go = (s: number) => { moved.current = true; setAt(s); };

  // Only the transcript's own box scrolls, never the page.
  useEffect(() => {
    const el = box.current, line = el?.querySelector<HTMLElement>(`[data-line="${now}"]`);
    if (!el || !line || !moved.current) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: line.offsetTop - el.clientHeight / 3, behavior: smooth ? "smooth" : "auto" });
  }, [now, at, picked]);

  return (
    <div className="window sample-window">
      <Titlebar>app.recordem.dev</Titlebar>
      <div className="shot-in">
        <div><h3 className="shot-title">{meeting.title}</h3><p className="t2 sm">{meeting.when}</p></div>
        <Notes notes={meeting} topics />
        <Timeline tracks={tracks(t)} total={TOTAL * 1000} at={at * 1000} t={t}
          picked={picked} onPick={(k) => { moved.current = true; setPicked((p) => (p === k ? null : k as Person)); }}
          onSeek={(ms) => go(ms / 1000)}
          head={<>
            <span className="sm grow" role="status">{picked ? t("only_person", { name: nameOf(picked, t) }) : t("who_spoke")}</span>
            {picked && <button className="btn btn-sm" onClick={() => setPicked(null)}>{t("show_all")}</button>}
            <span className="t2 sm">{clock(at)} / {clock(TOTAL)}</span>
          </>} />
        <div className="said" ref={box} tabIndex={0} role="region" aria-label={transcript}>
          <ol className="lines">{shown.map((i) => <Line key={i} i={i} now={i === now} onAt={go} />)}</ol>
        </div>
      </div>
    </div>
  );
}
