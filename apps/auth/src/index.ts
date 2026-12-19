// The identity provider's HTTP server: better-auth under /api/auth, its discovery documents, and the few pages an
// OAuth flow needs (sign in, pick a workspace, consent). Pages are server-rendered forms: no client bundle.
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { SCOPES } from "@recordem/contract";
import { Hono, type Context } from "hono";
import { translator, type Key } from "@recordem/i18n";
import { cors } from "hono/cors";
import { AUTH_URL, auth, pool } from "./auth";
import { ensureFirstParty } from "./first-party";
import { INTERNAL_PORT, internal } from "./internal";
import { ensureMachineTables } from "./machine";
import { ensureSignupSources, keepSource, sourceOf } from "./signups";
import { esc, FONT, localeOf, page, rich } from "./page";

const app = new Hono();

// The portal exchanges codes and refreshes tokens from the browser.
const ORIGINS = (process.env.WEB_ORIGINS ?? "http://localhost:39412").split(",");
app.use("/api/auth/oauth2/*", cors({ origin: ORIGINS, allowHeaders: ["content-type", "authorization"], maxAge: 600 }));

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
app.get("/.well-known/openid-configuration", (c) => oauthProviderOpenIdConfigMetadata(auth)(c.req.raw));
app.get("/.well-known/oauth-authorization-server", (c) => oauthProviderAuthServerMetadata(auth)(c.req.raw));
// The same, where RFC 8414 puts them for an issuer with a path (/api/auth): MCP clients look there.
app.get("/.well-known/oauth-authorization-server/api/auth", (c) => oauthProviderAuthServerMetadata(auth)(c.req.raw));
app.get("/.well-known/openid-configuration/api/auth", (c) => oauthProviderOpenIdConfigMetadata(auth)(c.req.raw));
app.get("/healthz", (c) => c.text("ok"));
app.get("/font.woff2", () => new Response(FONT, { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000" } }));

const lang = (c: Context) => localeOf({ cookie: c.req.header("cookie"), accept: c.req.header("accept-language") });
const field = (label: string, input: string) => `<div class="field"><label for="${input.match(/name="(\w+)"/)![1]}">${label}</label><input class="input" id="${input.match(/name="(\w+)"/)![1]}" ${input}></div>`;

/** Calls a better-auth endpoint as the browser would (its cookies), and passes back the cookies it sets. */
async function call(c: Context, path: string, body: unknown) {
  const res = await auth.handler(new Request(`${AUTH_URL}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: c.req.header("cookie") ?? "", origin: AUTH_URL },
    body: JSON.stringify(body),
  }));
  for (const v of res.headers.getSetCookie()) c.header("set-cookie", v, { append: true });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { ok: res.ok, data };
}

/** Where a flow goes next: the URL better-auth answered with, or the page itself again with an error. */
const next = (c: Context, r: { ok: boolean; data: Record<string, any> }, back: string) =>
  r.ok && typeof r.data.url === "string" ? c.redirect(r.data.url)
  : r.ok ? c.redirect(back)
  : c.redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(r.data.code ?? "failed")}`);

/** The flow's signed query, as it came. Without the `error` added by `next`: it isn't signed, and a retry would be refused. */
const query = (c: Context) => new URL(c.req.url).search.slice(1).split("&").filter((p) => !p.startsWith("error=")).join("&");

/** The same for a person signing in. It expires 10 minutes after the page opened: then the flow starts again from what the
 * app asked for, which gives a new one. */
async function liveQuery(c: Context) {
  const q = query(c), p = new URLSearchParams(q);
  if (!p.has("exp") || Number(p.get("exp")) * 1000 > Date.now() + 5_000) return q;
  for (const k of ["sig", "exp", "ba_iat", "ba_pl", "ba_param"]) p.delete(k);
  const res = await auth.handler(new Request(`${AUTH_URL}/api/auth/oauth2/authorize?${p}`, { headers: { accept: "text/html" } }));
  const to = new URL(res.headers.get("location") ?? "/", AUTH_URL);
  return to.pathname === "/sign-in" ? to.search.slice(1) : q;
}

app.get("/sign-in", (c) => {
  const q = query(c), l = lang(c), { t } = translator(l);
  return c.html(page(l, "sign_in", `
    <form method="post" action="/sign-in?${q}">
      ${field(t("email"), 'name="email" type="email" required autofocus autocomplete="email"')}
      ${field(t("password"), 'name="password" type="password" required minlength="8" autocomplete="current-password"')}
      <button class="btn btn-primary">${t("sign_in")}</button>
    </form>
    <p class="t2 after">${t("new_here")} <a href="/sign-up?${q}">${t("create_account")}</a></p>`, c.req.query("error")));
});

app.post("/sign-in", async (c) => {
  const f = await c.req.parseBody();
  const q = await liveQuery(c);
  const r = await call(c, "/sign-in/email", { email: f.email, password: f.password, oauth_query: q || undefined });
  return next(c, r, `/sign-in?${q}`);
});

app.get("/sign-up", (c) => {
  const q = query(c), l = lang(c), { t } = translator(l);
  return c.html(page(l, "create_account", `
    <form method="post" action="/sign-up?${q}">
      ${field(t("name"), 'name="name" autofocus autocomplete="name"')}
      ${field(t("email"), 'name="email" type="email" required autocomplete="email"')}
      ${field(t("password"), 'name="password" type="password" required minlength="8" autocomplete="new-password"')}
      <button class="btn btn-primary">${t("create_account_button")}</button>
    </form>
    <p class="t2 after">${t("have_account")} <a href="/sign-in?${q}">${t("sign_in")}</a></p>`, c.req.query("error")));
});

app.post("/sign-up", async (c) => {
  const f = await c.req.parseBody();
  const q = await liveQuery(c);
  const r = await call(c, "/sign-up/email", { email: f.email, password: f.password, name: f.name || String(f.email).split("@")[0], oauth_query: q || undefined });
  const source = r.ok ? sourceOf(q) : null;
  if (source) {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM "user" WHERE email = $1`, [String(f.email).toLowerCase()]);
    if (rows[0]) await keepSource(rows[0].id, source).catch((e) => console.error("sign-up source:", e));
  }
  return next(c, r, `/sign-up?${q}`);
});

// Ends the session here too, or the next sign-in would go straight back in as the same person. Only returns to a
// portal origin.
app.get("/sign-out", async (c) => {
  await call(c, "/sign-out", {});
  const to = c.req.query("return_to") ?? "";
  return c.redirect(ORIGINS.some((o) => to === o || to.startsWith(`${o}/`)) ? to : "/sign-in");
});

app.get("/select-workspace", async (c) => {
  const orgs = (await auth.api.listOrganizations({ headers: c.req.raw.headers })) ?? [];
  const l = lang(c);
  return c.html(page(l, "pick_workspace", `
    <form method="post" action="/select-workspace?${query(c)}">
      <div class="group">${orgs.map((o: { id: string; name: string }, i: number) => `<label class="pick"><input type="radio" name="workspace" value="${o.id}" ${i ? "" : "checked"}> ${esc(o.name)}</label>`).join("")}</div>
      <button class="btn btn-primary">${translator(l).t("continue")}</button>
    </form>`, c.req.query("error")));
});

app.post("/select-workspace", async (c) => {
  const f = await c.req.parseBody();
  const set = await call(c, "/organization/set-active", { organizationId: f.workspace });
  if (!set.ok) return next(c, set, `/select-workspace?${query(c)}`);
  return next(c, await call(c, "/oauth2/continue", { postLogin: true, oauth_query: query(c) }), `/select-workspace?${query(c)}`);
});

/** What each scope lets an app do, in its user's words. `openid` and `profile` read as one line. */
const CONSENT: Record<string, Key> = {
  profile: "can_profile",
  "meetings:read": "can_meetings_read",
  "meetings:write": "can_meetings_write",
  "meetings:share": "can_share",
  "transcripts:read": "can_transcripts",
  "audio:read": "can_audio",
  "calendars:read": "can_calendars",
  "claims:write": "can_claims",
  "webhooks:manage": "can_webhooks",
  "credentials:manage": "can_credentials",
  offline_access: "can_offline",
};

app.get("/consent", async (c) => {
  const l = lang(c), { t } = translator(l);
  const asked = new Set((c.req.query("scope") ?? "").split(" ").filter(Boolean));
  if (asked.has("openid")) asked.add("profile");
  const lines = Object.keys(CONSENT).filter((s) => asked.delete(s)).map((s) => t(CONSENT[s]!));
  lines.push(...[...asked].filter((s) => s !== "openid"));   // a scope this page has no words for: as it is
  // The name the client registered with (e.g. "Recordem CLI"), not its id; who is signing in, and to which workspace.
  const id = c.req.query("client_id");
  const name = id && (await pool.query<{ name: string | null }>(`SELECT name FROM "oauthClient" WHERE "clientId" = $1`, [id])).rows[0]?.name;
  const s = await auth.api.getSession({ headers: c.req.raw.headers });
  const ws = s?.session.activeOrganizationId
    ? ((await auth.api.listOrganizations({ headers: c.req.raw.headers })) ?? []).find((o: { id: string }) => o.id === s.session.activeOrganizationId)?.name
    : undefined;
  const app = name || t("consent_an_app");
  return c.html(page(l, "allow_access", `
    <p>${ws ? rich(l, "consent_wants_in", { app, workspace: ws }) : rich(l, "consent_wants", { app })}</p>
    ${s ? `<p class="t2 sm">${rich(l, "consent_as", { email: s.user.email })}</p>` : ""}
    <p class="t2" style="margin-top:20px">${t("consent_able")}</p>
    <ul class="perms">${lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    <form method="post" action="/consent?${query(c)}" class="two">
      <button class="btn" name="accept" value="no">${t("deny")}</button><button class="btn btn-primary" name="accept" value="yes">${t("allow")}</button>
    </form>
    <p class="t2 sm after">${t("consent_trust")}</p>`, c.req.query("error")));
});

app.post("/consent", async (c) => {
  const f = await c.req.parseBody();
  return next(c, await call(c, "/oauth2/consent", { accept: f.accept === "yes", oauth_query: query(c) }), `/consent?${query(c)}`);
});

await ensureMachineTables();
await ensureSignupSources();
await ensureFirstParty(pool, { id: "recordem-web", name: "Recordem", type: "web", redirectUris: ORIGINS.map((o) => `${o}/callback`) });
await ensureFirstParty(pool, { id: "recordem-recorder", name: "Recordem recorder", type: "native", redirectUris: ["recordem://oauth", "recordem-dev://oauth"] });

// The api's own door (upload tokens): another port, so the public route to this server never reaches it.
Bun.serve({ port: INTERNAL_PORT, hostname: process.env.AUTH_INTERNAL_HOST ?? "127.0.0.1", fetch: internal.fetch });

const port = Number(process.env.AUTH_PORT ?? 39410);
console.log(`auth on :${port} (issuer ${AUTH_URL}), internal on :${INTERNAL_PORT}`);
export default { port, hostname: "0.0.0.0", fetch: app.fetch };
