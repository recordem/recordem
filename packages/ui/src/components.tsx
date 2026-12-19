// React components without data or routes: what they show comes in as props, what they do goes out as callbacks.
import type { Translator } from "@recordem/i18n";
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { FILLED, ICONS, MARK, MARK_SMALL, type IconName } from "./icons";
import { initial } from "./voices";

export const Icon = ({ name }: { name: IconName }) => (
  <svg className={`icon${FILLED.has(name) ? " fill" : ""}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
);
export const Mark = ({ small, mono }: { small?: boolean; mono?: boolean }) => (
  <svg className={`mark${mono ? " mono" : ""}`} viewBox={small ? "0 0 16 16" : "0 0 32 32"} aria-hidden="true" dangerouslySetInnerHTML={{ __html: small ? MARK_SMALL : MARK }} />
);
export const Logo = () => <span className="logo"><Mark />recordem</span>;

export const Avatar = ({ name, voice, text }: { name: string; voice?: string; text?: string }) => (
  <span className={`avatar${voice ? ` ${voice}` : ""}`} aria-hidden="true">{text ?? initial(name)}</span>
);

const HEIGHTS = [0.35, 0.7, 1, 0.5, 0.85, 0.4, 0.95, 0.6, 0.3, 0.75, 0.45, 0.9, 0.55];
export const Wave = ({ bars = 11, live = true }: { bars?: number; live?: boolean }) => (
  <span className={`wave${live ? " live" : ""}`} aria-hidden="true">
    {Array.from({ length: bars }, (_, i) => <i key={i} style={{ "--i": (i * 2) % 7, "--h": HEIGHTS[i % HEIGHTS.length] } as CSSProperties} />)}
  </span>
);

/** A text of the dictionaries with its <b> in bold and its <a> as a link. Nothing else is markup. */
export function Rich({ text, href }: { text: string; href?: string }): ReactNode {
  return text.split(/(<b>.*?<\/b>|<a>.*?<\/a>)/).map((part, i) => {
    const m = part.match(/^<([ab])>(.*)<\/\1>$/);
    if (!m) return <Fragment key={i}>{part}</Fragment>;
    return m[1] === "b" ? <b key={i}>{m[2]}</b> : <a key={i} href={href} target="_blank" rel="noreferrer">{m[2]}</a>;
  });
}

export type Track = { key: string; name: string; voice: string; spans: { start: number; end: number }[] };
export const minutes = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** Spans closer than `gap` drawn as one: a call has hundreds of lines, and a track a few hundred pixels. */
export function joined(spans: Track["spans"], gap: number) {
  const out: Track["spans"] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start - last.end <= gap) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/** Who spoke when: a track per person. Clicking a track goes to that moment, clicking a name picks the person. Without
 * `onSeek` (no audio) it only shows; `head` is the player's row. */
export function Timeline({ tracks, total, at, picked, onPick, onSeek, head, t }: {
  tracks: Track[]; total: number; at?: number; picked?: string | null; onPick?: (key: string) => void;
  onSeek?: (ms: number) => void; head?: ReactNode; t: Translator["t"];
}) {
  const pct = (ms: number) => `${Math.min(100, (ms / total) * 100)}%`;
  return (
    <section className="timeline" aria-label={t("who_spoke")}>
      {head && <div className="tl-head">{head}</div>}
      {tracks.map((p) => {
        const name = <><Avatar name={p.name} /><span>{p.name}</span></>;
        return (
          <div key={p.key} className={`tl-row ${p.voice}${picked && picked !== p.key ? " is-dim" : ""}`}>
            {onPick
              ? <button className="tl-who" aria-pressed={picked === p.key} title={t("only_person", { name: p.name })} onClick={() => onPick(p.key)}>{name}</button>
              : <span className="tl-who">{name}</span>}
            <div className={`tl-track${onSeek ? "" : " is-still"}`} onClick={onSeek && ((e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onSeek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total);
            })}>
              {joined(p.spans, total / 300).map((s, i) => <i key={i} style={{ left: pct(s.start), width: `max(3px, ${pct(s.end - s.start)})` }} />)}
              {at !== undefined && <u style={{ left: pct(at) }} />}
            </div>
            <span className="tl-min">{minutes(p.spans.reduce((n, s) => n + s.end - s.start, 0))}</span>
          </div>
        );
      })}
    </section>
  );
}
