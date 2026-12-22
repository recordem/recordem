// A recording's notes: the summary, who does what next, and the topics, folded. Also as plain text, to copy.
import type { Translator } from "@recordem/i18n";
import type { Notes } from "@recordem/sdk";

type Shown = Pick<Notes, "summary" | "action_items" | "topics"> & { language?: string | null };
/** The name of who took an action item, which may be kept as a voice ("system:1"). */
export type Owner = (owner: string) => string;

export function NotesView({ t, notes: n, owner }: { t: Translator["t"]; notes: Shown; owner: Owner }) {
  return (
    <section className="notes" lang={n.language ?? undefined}>
      <h2>{t("summary")}</h2>
      <p>{n.summary}</p>
      {n.action_items.length > 0 && (
        <>
          <h2>{t("actions")}</h2>
          <ul>{n.action_items.map((a, i) => <li key={i}>{a.owner && <><b>{owner(a.owner)}</b>: </>}{a.text}</li>)}</ul>
        </>
      )}
      {n.topics.length > 0 && <h2>{t("topics")}</h2>}
      {n.topics.map((x, i) => (
        <details key={i}>
          <summary>{x.title}</summary>
          <ul>{x.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
        </details>
      ))}
    </section>
  );
}

/** Where the notes will be, while they are written. */
export const NotesSoon = ({ t }: { t: Translator["t"] }) => (
  <section className="notes" aria-hidden="true">
    <h2>{t("summary")}</h2>
    <div className="lines-soon"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>
    <h2>{t("actions")}</h2>
    <div className="lines-soon"><span className="skeleton" /><span className="skeleton" /></div>
  </section>
);

export const notesText = (t: Translator["t"], title: string, n: Shown, owner: Owner) =>
  [
    title, n.summary,
    n.action_items.length && `${t("actions")}\n${n.action_items.map((a) => `- ${a.owner ? `${owner(a.owner)}: ` : ""}${a.text}`).join("\n")}`,
    ...n.topics.map((x) => `${x.title}\n${x.points.map((p) => `- ${p}`).join("\n")}`),
  ].filter(Boolean).join("\n\n");
