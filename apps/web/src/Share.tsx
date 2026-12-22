// Sharing a recording's notes by link: off until the person makes one, with the transcript only when they say so.
import { RecordemError, type components } from "@recordem/sdk";
import { Icon } from "@recordem/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { signIn } from "./auth";
import { Loading } from "./Frame";
import { useT } from "./i18n";

type Share = components["schemas"]["Share"];

export function ShareDialog({ recording, ready, onClose }: { recording: string; /** Its notes are there. */ ready: boolean; onClose: () => void }) {
  const { t } = useT();
  const box = useRef<HTMLDialogElement>(null);
  const [share, setShare] = useState<Share | null | undefined>(undefined);   // undefined: not known yet
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { box.current?.showModal(); }, []);
  // Signed in before sharing existed: the permission comes with a new sign-in, which asks for nothing.
  const old = (e: unknown) => e instanceof RecordemError && e.code === "insufficient_scope";
  // "Not shared" is said only when the server says so: a failure isn't an answer.
  const [unknown, setUnknown] = useState(false);
  const look = useCallback(() => {
    setUnknown(false);
    api.recordings.getShare(recording).then(setShare, (e) => {
      if (e instanceof RecordemError && e.status === 404) setShare(null); else if (old(e)) void signIn(); else setUnknown(true);
    });
  }, [recording]);
  useEffect(look, [look]);

  const run = async (what: () => Promise<Share | null>) => {
    setBusy(true); setNote(null); setCopied(false);
    try { setShare(await what()); }
    catch (e) {
      if (old(e)) return signIn();
      setNote(e instanceof RecordemError && e.status === 409 ? t("share_not_ready") : (e as Error).message);
    } finally { setBusy(false); }
  };
  const url = share ? `${location.origin}/s/${share.token}` : "";
  const copy = () => navigator.clipboard.writeText(url).then(() => setCopied(true), () => setNote(t("copy_failed")));

  return (
    <dialog ref={box} className="dialog" aria-label={t("share_title")} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
      <h2>{t("share_title")}</h2>
      {share === undefined && !unknown && <Loading />}
      {unknown && <div className="notice" role="alert"><span className="body">{t("err_generic")}</span><button className="btn btn-sm" onClick={look}>{t("try_again")}</button></div>}
      {share === null && <p className="t2">{t("share_off")}</p>}
      {share && (
        <>
          <p className="t2">{t(ready ? "share_on" : "share_early")}</p>
          <div className="copy">
            <input className="input" readOnly value={url} aria-label={t("share_copy")} onFocus={(e) => e.currentTarget.select()} />
            <button className="btn btn-primary" onClick={copy}><Icon name={copied ? "check" : "link"} />{copied ? t("copied") : t("share_copy")}</button>
          </div>
          <label className="setting">
            <span className="lab">{t("share_transcript")}<span>{t("share_transcript_sub")}</span></span>
            <input type="checkbox" className="switch" checked={share.transcript} disabled={busy}
              onChange={(e) => { const transcript = e.target.checked; void run(() => api.recordings.putShare(recording, { transcript })); }} />
          </label>
        </>
      )}
      {note && <p className="notice" role="alert">{note}</p>}
      <div className="dialog-acts">
        {share && <button className="btn" disabled={busy} title={t("share_stop_sub")} onClick={() => run(async () => { await api.recordings.deleteShare(recording); return null; })}>{t("share_stop")}</button>}
        {share === null && <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.recordings.putShare(recording, { transcript: false }))}><Icon name="link" />{t("share_make")}</button>}
        <button className="btn" onClick={() => box.current?.close()}>{t(share ? "done" : "cancel")}</button>
      </div>
    </dialog>
  );
}
