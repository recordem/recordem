// The identity provider's pages: server-rendered, in the person's language and in the same design as the portal. No
// script, nothing from another server.
import { detect, isLocale, translator, type Key, type Locale, type Vars } from "@recordem/i18n";
import { mark } from "@recordem/ui/icons";

const text = (path: string) => Bun.file(new URL(import.meta.resolve(path))).text();
const CSS = `${await text("@recordem/ui/tokens.css")}${await text("@recordem/ui/components.css")}
@font-face { font-family: "Instrument Sans"; src: url("/font.woff2") format("woff2"); font-weight: 400 700; font-display: swap; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 16px; box-sizing: border-box; background: var(--bg); }
main { width: 100%; max-width: 372px; }
main > .logo { font-size: 21px; margin-bottom: 32px; }
.rc h1 { font-size: var(--title-md); line-height: var(--lh-title-md); letter-spacing: var(--track-title); font-weight: var(--weight-bold); margin-bottom: var(--space-5); }
form { display: grid; gap: var(--space-4); }
.rc .field .input { min-height: var(--control-lg); font-size: 16px; }
.rc .btn { min-height: var(--control-lg); font-size: var(--text-md); }
.rc .pick { display: flex; align-items: center; gap: var(--space-3); min-height: 50px; padding: 0 var(--space-4); cursor: pointer; }
.rc .pick + .pick { border-top: 1px solid var(--line); }
.after { margin-top: var(--space-5) !important; }
.rc .notice { margin-bottom: var(--space-4); }
.perms { list-style: none; margin: var(--space-3) 0 var(--space-5) !important; padding: var(--space-1) var(--space-4) !important; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
.perms li { padding: var(--space-3) 0; }
.perms li + li { border-top: 1px solid var(--line); }
.two { grid-template-columns: 1fr 1fr; gap: var(--space-2); }
`;
export const FONT = Bun.file(new URL(import.meta.resolve("@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2")));

export const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The language picked in the portal (its cookie, on the shared domain), else the browser's. */
export function localeOf(headers: { cookie?: string; accept?: string }): Locale {
  const picked = headers.cookie?.match(/(?:^|;\s*)recordem_lang=(\w+)/)?.[1];
  return isLocale(picked) ? picked : detect(headers.accept);
}

/** What went wrong, by the code it came with. Never the text of the address: that can say anything. */
const ERRORS: Record<string, Key> = {
  INVALID_EMAIL_OR_PASSWORD: "err_credentials",
  USER_ALREADY_EXISTS: "err_exists",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "err_exists",
  SIGNUPS_CLOSED: "err_closed",
  PASSWORD_TOO_SHORT: "err_password_short",
};

export function page(locale: Locale, title: Key, body: string, error?: string) {
  const { t, tag } = translator(locale);
  return `<!doctype html>
<html lang="${tag}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>${esc(t(title))} · Recordem</title><style>${CSS}</style></head>
<body class="rc"><main><div class="logo">${mark()}recordem</div><h1>${esc(t(title))}</h1>
${error ? `<div class="notice error" role="alert">${esc(t(ERRORS[error] ?? "err_generic"))}</div>` : ""}${body}</main></body></html>`;
}

/** A text with its <b> kept and its values escaped. */
export const rich = (locale: Locale, key: Key, vars: Vars) =>
  translator(locale).t(key, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, esc(String(v))])));
