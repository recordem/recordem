// "Which app do you use?", then that app's steps. Shared by the site and the portal: it only uses the color variables
// both define (--fg, --muted, --panel, --line, --soft, --accent). The picked app is the URL's hash, so a guide can be linked.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { guides, type Guide, type Step, type Urls } from "./guides";
import "./guide.css";

const INLINE = /(\[(?:[^\]]+)\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/;

/** **bold**, `code` and [links](url). */
function rich(s: string): ReactNode {
  return s.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    const link = part.match(/^\[(.+)\]\((.+)\)$/);
    if (link) return <a key={i} className="g-link" href={link[2]}>{rich(link[1])}</a>;
    return part.startsWith("`") ? <code key={i} className="g-inline">{part.slice(1, -1)}</code> : <b key={i}>{part.slice(2, -2)}</b>;
  });
}

function Copy({ code }: { code: string }) {
  const [state, setState] = useState<"Copy" | "Copied" | "Selected">("Copy");
  const text = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("Copied");
    } catch {   // no clipboard on a plain-http page: select the text, ready for the person's own copy
      getSelection()?.selectAllChildren(text.current!);
      setState("Selected");
    }
    setTimeout(() => setState("Copy"), 2000);
  };
  return (
    <div className="g-code">
      <pre><code ref={text}>{code}</code></pre>
      <button type="button" onClick={copy} aria-label={`Copy: ${code}`}><span aria-live="polite">{state}</span></button>
    </div>
  );
}

const Line = ({ step }: { step: Step }) => <><p>{rich(step.text)}</p>{step.code && <Copy code={step.code} />}</>;

function Steps({ g, hidden }: { g: Guide; hidden: boolean }) {
  return (
    <article id={g.id} className="g-guide" hidden={hidden} aria-labelledby={`${g.id}-h`}>
      <h2 id={`${g.id}-h`}>{g.name}</h2>
      <p className="g-who">{g.who}</p>
      {g.notice && <p className="g-notice">{rich(g.notice)}</p>}
      <h3>Before you start</h3>
      <ul>{g.need.map((n) => <li key={n}>{rich(n)}</li>)}</ul>
      <h3>Steps</h3>
      <ol>{g.steps.map((s) => <li key={s.text}><Line step={s} /></li>)}</ol>
      {g.check && <><h3>Check that it works</h3><Line step={g.check} /></>}
      {g.access && <><h3>What it can see</h3><p>{rich(g.access)}</p></>}
      {g.disconnect && <><h3>Disconnect</h3>{g.disconnect.map((s) => <Line key={s.text} step={s} />)}</>}
      {g.problems && <><h3>If something goes wrong</h3>
        <dl>{g.problems.map(([q, a]) => <Fragment key={q}><dt>{rich(q)}</dt><dd>{rich(a)}</dd></Fragment>)}</dl></>}
    </article>
  );
}

export function ConnectGuide({ urls }: { urls: Urls }) {
  const groups = guides(urls);
  const all = groups.flatMap((x) => x.items);
  const [at, setAt] = useState(all[0].id);   // what the server renders; the hash is only known in the browser
  const [jump, setJump] = useState(0);
  useEffect(() => {
    const read = () => {
      const id = location.hash.slice(1);
      if (!id) setAt(all[0].id);   // back to the page as it opened
      else if (all.some((g) => g.id === id)) { setAt(id); setJump((n) => n + 1); }
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  // The browser couldn't scroll to a guide that was still hidden when its link was clicked.
  useEffect(() => { if (jump) document.getElementById(at)?.scrollIntoView(); }, [jump, at]);

  return (
    <div className="guide">
      <nav className="g-pick" aria-labelledby="g-pick-h">
        <h2 id="g-pick-h">Which app do you use?</h2>
        {groups.map((x) => (
          <div key={x.title}>
            <h3>{x.title}</h3>
            <ul>{x.items.map((g) => (
              <li key={g.id}><a href={`#${g.id}`} aria-current={g.id === at || undefined}><b>{g.name}</b><span>{g.hint}</span></a></li>
            ))}</ul>
          </div>
        ))}
      </nav>
      <div className="g-body">{all.map((g) => <Steps key={g.id} g={g} hidden={g.id !== at} />)}</div>
    </div>
  );
}
