// Settings: the language and look of the portal, signing out, and keys for the workspace's own apps, e.g. a backend that records calls on its users' behalf (the Desktop SDK).
// A key (API key) is a long-lived Bearer token, made in a dialog and shown once. Machine clients (client_credentials)
// stay in the API for policies that forbid long-lived keys, but not here. Only the workspace's owners and admins see
// the keys.
import { LOCALE_NAMES, LOCALES, type Key } from "@recordem/i18n";
import { RecordemError, type components } from "@recordem/sdk";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { signIn, signOut } from "./auth";
import { Frame, Loading } from "./Frame";
import { setLanguage, useLanguage, useT, type Choice } from "./i18n";
import { setTheme, theme, type Theme } from "./theme";

type ApiKey = components["schemas"]["ApiKey"];
type Scope = ApiKey["scopes"][number];
type Make = (name: string, scopes: Scope[]) => Promise<[string, string][]>;

const SCOPES: { scope: Scope; label: Key; hint: Key; on: boolean }[] = [
  { scope: "meetings:write", label: "scope_record", hint: "scope_record_sub", on: true },
  { scope: "meetings:read", label: "scope_meetings", hint: "scope_meetings_sub", on: true },
  { scope: "transcripts:read", label: "scope_transcripts", hint: "scope_transcripts_sub", on: true },
  { scope: "webhooks:manage", label: "scope_notify", hint: "scope_notify_sub", on: true },
  { scope: "audio:read", label: "scope_audio", hint: "scope_audio_sub", on: false },
  { scope: "calendars:read", label: "scope_calendars", hint: "scope_calendars_sub", on: false },
  { scope: "claims:write", label: "scope_claims", hint: "scope_claims_sub", on: false },
];

const Row = ({ label, sub, children }: { label: string; sub?: string; children: ReactNode }) => (
  <div className="setting"><div className="lab">{label}{sub && <span>{sub}</span>}</div>{children}</div>
);

export function Settings() {
  const { t, tn, date } = useT();
  const language = useLanguage();
  const [look, setLook] = useState<Theme>(theme);
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsScope, setNeedsScope] = useState(false);
  const [making, setMaking] = useState(false);
  const [showRevoked, setShowRevoked] = useState(false);

  const load = useCallback(async () => {
    try {
      setKeys((await api.apiKeys.list()).items); setError(null);
    } catch (e) {
      setNeedsScope(e instanceof RecordemError && e.code === "insufficient_scope"); setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const makeKey: Make = async (name, scopes) => {
    const k = await api.apiKeys.create({ name, scopes });
    await load(); return [[t("key"), k.key]];
  };
  const active = keys?.filter((k) => !k.revoked_at) ?? [];
  const revoked = keys?.filter((k) => k.revoked_at) ?? [];

  return (
    <Frame>
      <main className="settings">
        <h1>{t("nav_settings")}</h1>
        <div className="group">
          <Row label={t("language")} sub={t("set_language_sub")}>
            <select className="select" aria-label={t("language")} value={language} onChange={(e) => setLanguage(e.target.value as Choice)}>
              <option value="system">{t("language_system")}</option>
              {LOCALES.map((l) => <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>)}
            </select>
          </Row>
          <Row label={t("set_theme")}>
            <select className="select" aria-label={t("set_theme")} value={look} onChange={(e) => { const x = e.target.value as Theme; setTheme(x); setLook(x); }}>
              {(["system", "light", "dark"] as const).map((x) => <option key={x} value={x}>{t(`theme_${x}`)}</option>)}
            </select>
          </Row>
          <Row label={t("set_account")}><button className="btn" onClick={signOut}>{t("sign_out")}</button></Row>
        </div>
        <section>
          <div className="section-head">
            <div>
              <h2>{t("keys")}</h2>
              <p className="t2">{t("keys_sub")}</p>
            </div>
            {active.length > 0 && <button className="btn" onClick={() => setMaking(true)}>{t("key_new")}</button>}
          </div>
          {error && (needsScope
            ? <p className="notice"><span className="body">{t("keys_scope")}</span><button className="btn btn-sm" onClick={() => signIn("/settings")}>{t("sign_in")}</button></p>
            : <p className="notice error">{error}</p>)}
          {!keys && !error && <Loading />}
          {keys && (active.length > 0 ? (
            <ul className="list creds">
              {active.map((k) => (
                <Item key={k.id} name={k.name} id={`${k.prefix}…`} scopes={k.scopes}
                  when={k.last_used_at ? t("key_used", { date: date(k.last_used_at) }) : t("key_unused", { date: date(k.created_at) })}
                  action={[t("key_revoke"), async () => {
                    if (!confirm(t("key_revoke_ask", { name: k.name }))) return;
                    await api.apiKeys.revoke(k.id); await load();
                  }]} />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <b>{t("keys_none")}</b>
              <p>{t("keys_none_sub")}</p>
              <button className="btn" onClick={() => setMaking(true)}>{t("key_make")}</button>
            </div>
          ))}
          {revoked.length > 0 && <>
            <button className="link sm" onClick={() => setShowRevoked((x) => !x)}>{showRevoked ? t("revoked_hide") : tn("revoked_show", revoked.length)}</button>
            {showRevoked && <ul className="list creds off">
              {revoked.map((k) => <Item key={k.id} name={k.name} id={`${k.prefix}…`} scopes={k.scopes} when={t("key_revoked", { date: date(k.revoked_at!) })} />)}
            </ul>}
          </>}
        </section>
        {making && <MakeDialog make={makeKey} onClose={() => setMaking(false)} />}
      </main>
    </Frame>
  );
}

function Item({ name, id, scopes, when, action }: {
  name: string; id: string; scopes: Scope[]; when: string; action?: [string, () => Promise<void>];
}) {
  const { t } = useT();
  const label = (s: Scope) => { const x = SCOPES.find((x) => x.scope === s); return x ? t(x.label) : s; };
  return (
    <li>
      <div className="cred-main">
        <div><b>{name}</b> <code>{id}</code></div>
        <div className="perms">{scopes.map((s) => <span key={s} className="badge">{label(s)}</span>)}</div>
      </div>
      <div className="cred-side">
        <span className="t2 sm">{when}</span>
        {action && <button className="btn btn-sm" onClick={action[1]}>{action[0]}</button>}
      </div>
    </li>
  );
}

/** Name it and pick what it can do; then what was made, shown once, to copy. */
function MakeDialog({ make, onClose }: { make: Make; onClose: () => void }) {
  const { t } = useT();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(SCOPES.filter((s) => s.on).map((s) => s.scope));
  const [made, setMade] = useState<[string, string][] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null); setBusy(true);
    try { setMade(await make(name.trim(), scopes)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const copy = async (k: string, v: string) => {
    try { await navigator.clipboard.writeText(v); setCopied(k); setError(null); }
    catch { setCopied(null); setError(t("copy_failed")); }
  };
  return (
    <dialog ref={box} className="dialog" aria-label={t("key_new")} onClose={onClose}>
      {made ? (
        <>
          <h2>{t("key_made")}</h2>
          <p className="t2">{t("key_made_sub")}</p>
          {made.map(([k, v]) => <div key={k} className="secret copy"><code>{v}</code>
            <button className="btn btn-primary" onClick={() => copy(k, v)}>{copied === k ? t("copied") : t("copy")}</button></div>)}
          {error && <p className="notice error">{error}</p>}
          <div className="dialog-acts"><button className="btn" onClick={() => box.current?.close()}>{t("done")}</button></div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <h2>{t("key_new")}</h2>
          <div className="field">
            <label htmlFor="key-name">{t("name")}</label>
            <input id="key-name" className="input" placeholder={t("key_name_hint")} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
          </div>
          <fieldset>
            <legend>{t("key_can")}</legend>
            {SCOPES.map((s) => (
              <label key={s.scope}><input type="checkbox" checked={scopes.includes(s.scope)}
                onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s.scope] : x.filter((y) => y !== s.scope)))} />
                <span>{t(s.label)}<span className="t2 sm">{t(s.hint)}</span></span></label>
            ))}
          </fieldset>
          {error && <p className="notice error">{error}</p>}
          <div className="dialog-acts">
            <button type="button" className="btn" onClick={() => box.current?.close()}>{t("cancel")}</button>
            <button className="btn btn-primary" disabled={busy || !name.trim() || !scopes.length}>{t("key_create")}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
