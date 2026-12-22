// Sign-in for the portal: OAuth 2.1 authorization code + PKCE as the first-party public client "recordem-web".
// Tokens live in localStorage, shared by the tabs; the access token is refreshed shortly before it expires, by one tab at a
// time: a refresh token works once.
const CLIENT_ID = "recordem-web";
const SCOPE = "openid profile email offline_access meetings:read meetings:write meetings:share transcripts:read audio:read calendars:read credentials:manage";
const TOKEN_URL = __TOKEN_URL__;
const KEY = "recordem.tokens";

type Tokens = { access: string; refresh: string | null; expiresAt: number };

const redirectUri = () => `${location.origin}/callback`;
const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function load(): Tokens | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; }
}
function save(t: Tokens | null) {
  try { t ? localStorage.setItem(KEY, JSON.stringify(t)) : localStorage.removeItem(KEY); } catch { /* storage is off */ }
  tellSite(!!t);
}
/** Lets the landing page, on the parent domain, offer "Open app" instead of "Sign in". Says only that: never who, never a token. */
function tellSite(on: boolean) {
  if (!__SITE_DOMAIN__) return;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `recordem_signed_in=1; Domain=${__SITE_DOMAIN__}; Path=/; Max-Age=${on ? 30 * 86400 : 0}; SameSite=Lax${secure}`;
}
tellSite(!!load());   // on every visit: signed in before this existed, or the cookie is about to expire

export const signedIn = () => !!load();

/** Whose tokens they are: the person and the workspace. */
function account(t: Tokens | null) {
  if (!t) return null;
  const { sub, workspace } = JSON.parse(atob(t.access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return `${sub} ${workspace}`;
}
/** Whose meetings these are: the person's id, as the owner of a recording is written. */
export const subject = () => account(load())?.split(" ")[0] ?? null;
/** Who this tab shows. Signed out, or in as someone else, in another tab: nothing of them stays on this one. */
let shown = account(load());
addEventListener("storage", (e) => { if (e.key === KEY && account(load()) !== shown) location.reload(); });

/** Campaign labels this visit arrived with: the sign-up page keeps them with a new account. In memory, no cookie. */
const labels = (() => {
  const q = new URLSearchParams(location.search), found: [string, string][] = [];
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content"]) { const v = q.get(k); if (v) found.push([k, v.slice(0, 100)]); q.delete(k); }
  if (found.length) history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "") + location.hash);
  return found;
})();

const TRIED = "recordem.tried", LEFT = "recordem.left";
/** Whether to look for a session at the identity provider without asking: whoever signed in to the Mac app did it in this
 * browser, and would be asked again here. Once per tab; not just after signing out (that session may still be ending),
 * nor for a visit from a campaign, whose labels the way there and back would lose. */
export function maySignInQuietly() {
  try { return !labels.length && !sessionStorage.getItem(TRIED) && Date.now() - Number(localStorage.getItem(LEFT) ?? 0) > 60_000; } catch { return false; }
}

/** `quiet`: only if nothing has to be asked; if something does, back to `returnTo` still signed out. */
export async function signIn(returnTo = location.pathname + location.search, quiet = false) {
  if (quiet) sessionStorage.setItem(TRIED, "1");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(`recordem.pkce.${state}`, JSON.stringify({ verifier, returnTo, quiet }));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({
    response_type: "code", client_id: CLIENT_ID, redirect_uri: redirectUri(), scope: SCOPE, state,
    code_challenge: challenge, code_challenge_method: "S256", resource: __API_AUDIENCE__,
    ...(quiet ? { prompt: "none" } : {}), ...Object.fromEntries(labels),
  });
  const url = `${__AUTH_URL__}/api/auth/oauth2/authorize?${q}`;
  // Nobody asked for the quiet one: "back" doesn't stop at it.
  if (quiet) location.replace(url); else location.assign(url);
}

/** Revokes the refresh token, forgets the tokens, and ends the identity provider's session (so the next sign-in asks). */
export async function signOut() {
  // After a refresh going on, which would sign back in.
  const t = await navigator.locks.request(KEY, () => {
    const t = load();
    try { localStorage.setItem(LEFT, String(Date.now())); } catch { /* storage is off */ }
    save(null);
    return t;
  });
  if (t?.refresh) {
    await fetch(TOKEN_URL.replace(/\/token$/, "/revoke"), {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, token: t.refresh, token_type_hint: "refresh_token" }),
    }).catch(() => {});
  }
  location.assign(`${__AUTH_URL__}/sign-out?${new URLSearchParams({ return_to: `${location.origin}/` })}`);
}

async function tokenRequest(body: Record<string, string>): Promise<Tokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, resource: __API_AUDIENCE__, ...body }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description ?? j.error ?? `token: ${res.status}`, { cause: res.status });
  return { access: j.access_token, refresh: j.refresh_token ?? null, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
}

let completing: Promise<string> | null = null;
/** Finishes the redirect back from the identity provider; returns where to go next. */
export const completeSignIn = () => (completing ??= complete().finally(() => (completing = null)));

async function complete(): Promise<string> {
  const q = new URLSearchParams(location.search);
  const state = q.get("state") ?? "";
  const saved = JSON.parse(sessionStorage.getItem(`recordem.pkce.${state}`) ?? "null") as { verifier: string; returnTo: string; quiet?: boolean } | null;
  if (q.get("error") && saved?.quiet) { sessionStorage.removeItem(`recordem.pkce.${state}`); return saved.returnTo; }
  if (q.get("error")) throw new Error(q.get("error_description") ?? q.get("error")!);
  // Used before (back, then signed in again): another one, which doesn't ask again.
  if (!saved) { await signIn("/"); return new Promise(() => {}); }
  sessionStorage.removeItem(`recordem.pkce.${state}`);
  const t = await tokenRequest({ grant_type: "authorization_code", code: q.get("code") ?? "", redirect_uri: redirectUri(), code_verifier: saved.verifier });
  // After a refresh going on in another tab, which would put back who was signed in.
  await navigator.locks.request(KEY, () => { save(t); shown = account(t); });
  return saved.returnTo === "/callback" ? "/" : saved.returnTo;
}

const fresh = (t: Tokens) => t.expiresAt - Date.now() > 60_000;

/** New tokens, unless another tab got them meanwhile; null when the sign-in is over. */
async function renew(): Promise<Tokens | null> {
  const t = load();
  if (!t || fresh(t)) return t;
  let n: Tokens | null = null;
  try {
    if (t.refresh) n = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh });
  } catch (e) {
    // Only a refusal ends it: offline or a server restarting doesn't.
    if (![400, 401].includes((e as Error).cause as number)) throw e;
  }
  if (n) n.refresh ??= t.refresh;
  save(n);
  return n;
}

/** A valid access token, refreshed when it is about to expire; sends the user to sign in when that is refused. */
export async function accessToken(): Promise<string> {
  let t = load();
  if (t && !fresh(t)) t = await navigator.locks.request(KEY, renew);
  if (!t) { await signIn(); throw new Error("signing in"); }
  // A tab that was asleep may not have heard of it yet.
  if (account(t) !== shown) { location.reload(); throw new Error("signed in as someone else"); }
  return t.access;
}
