// The identity provider: users, sessions, workspaces (better-auth organizations) and the OAuth 2.1 server that
// issues the JWT access tokens the API verifies against /api/auth/jwks.
import { oauthProvider } from "@better-auth/oauth-provider";
import { AGENT_SCOPES, CLAIMS, SCOPES } from "@recordem/contract";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { Pool } from "pg";

const env = (k: string, d?: string) => process.env[k] ?? d ?? (() => { throw new Error(`${k} is not set`); })();
export const AUTH_URL = env("AUTH_URL", "http://localhost:39410");
export const API_URL = env("API_URL", "http://localhost:39411");
/** The MCP server (apps/mcp), when there is one: a second resource, whose tokens the API also accepts. */
export const MCP_RESOURCE = process.env.MCP_URL ? `${process.env.MCP_URL}/mcp` : null;

// The issuer the OAuth metadata announces is https for any non-loopback host (even on a plain-http dev box), so the
// JWTs are signed with that same value; it is an identifier, never fetched.
export const ISSUER = (() => {
  const u = new URL(`${AUTH_URL}/api/auth`);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) u.protocol = "https:";
  return u.toString();
})();

const IDENTITY_SCOPES = ["openid", "profile", "email", "offline_access"];
/** Every scope a client may ask for, and the ones an agent gets when it doesn't choose: MCP clients (Codex, Cursor…) ask
 * for every advertised one, or name none, so only what reading meetings needs is advertised and is the default. A client
 * that names more (the portal, the CLI) still gets it, with the person's consent. */
const ALL_SCOPES = [...IDENTITY_SCOPES, ...Object.keys(SCOPES)];
const AGENT_DEFAULT = [...IDENTITY_SCOPES, ...AGENT_SCOPES];

export const pool = new Pool({ connectionString: env("AUTH_DATABASE_URL") });

/** The client metadata key holding a machine client's workspace (machine.ts). */
export const WORKSPACE_KEY = "recordem_workspace";

const ALLOWLIST = (process.env.SIGNUP_ALLOWLIST ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const signupAllowed = (email: string) => {
  if (!ALLOWLIST.length) return true;
  const e = email.toLowerCase();
  return ALLOWLIST.some((a) => (a.startsWith("@") ? e.endsWith(a) : e === a));
};

/** The first workspace a user belongs to: the default when a session starts. */
async function firstWorkspace(userId: string): Promise<string | null> {
  const { rows } = await pool.query(`SELECT "organizationId" FROM member WHERE "userId" = $1 ORDER BY "createdAt" LIMIT 1`, [userId]);
  return rows[0]?.organizationId ?? null;
}

// Bound after `auth` exists: its hooks can't reference `auth` directly without making its type circular.
let createPersonalWorkspace: (userId: string) => Promise<string | null>;

export const auth = betterAuth({
  baseURL: AUTH_URL,
  secret: env("BETTER_AUTH_SECRET"),
  database: pool,
  emailAndPassword: { enabled: true },
  // The OAuth token endpoint replaces better-auth's own /token.
  disabledPaths: ["/token"],
  // The portal calls the token endpoint from its own origin.
  trustedOrigins: [AUTH_URL, ...(process.env.WEB_ORIGINS ?? "http://localhost:39412").split(",")],
  hooks: {
    // A client that registers without an application_type counts as "web", which may only return to https. MCP clients
    // on the person's computer return to http://127.0.0.1 and often don't say what they are: they are native apps.
    before: createAuthMiddleware(async (ctx) => {
      // A request that names no scope would get every scope its client registered with, and a self-registered client
      // registers with all of them: it gets the agent's instead.
      if (ctx.path === "/oauth2/authorize" && !ctx.query?.scope && !ctx.query?.request_uri) {
        return { context: { query: { ...ctx.query, scope: AGENT_DEFAULT.join(" ") } } };
      }
      if (ctx.path !== "/oauth2/register" || ctx.body?.application_type) return;
      const uris: unknown = ctx.body?.redirect_uris;
      if (!Array.isArray(uris) || !uris.some((u) => /^http:/i.test(String(u)))) return;
      return { context: { body: { ...ctx.body, application_type: "native" } } };
    }),
  },
  databaseHooks: {
    user: {
      create: {
        // A public server limits who may sign up (SIGNUP_ALLOWLIST: emails and/or @domains); unset, anyone may.
        before: async (user) => {
          if (!signupAllowed(user.email)) throw new APIError("FORBIDDEN", { code: "SIGNUPS_CLOSED", message: "Sign-ups are closed on this server." });
          return { data: user };
        },
      },
    },
    session: {
      create: {
        // A session starts in the user's first workspace; everyone gets a personal one on their first session.
        before: async (session) => {
          let ws = await firstWorkspace(session.userId);
          ws ??= await createPersonalWorkspace(session.userId);
          return { data: { ...session, activeOrganizationId: ws } };
        },
      },
    },
  },
  plugins: [
    organization(),
    jwt({ jwt: { issuer: ISSUER } }),
    oauthProvider({
      loginPage: "/sign-in",
      consentPage: "/consent",
      scopes: ALL_SCOPES,
      advertisedMetadata: { scopes_supported: AGENT_DEFAULT },
      resources: [API_URL, ...(MCP_RESOURCE ? [MCP_RESOURCE] : [])],
      // The API is the one resource; scopes and the user's consent decide what a client gets, not a per-client link.
      enforcePerClientResources: false,
      // MCP clients (Claude…) and the CLI register themselves before anyone signs in.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // A refresh token works once, and one used again ends every sign-in of that app for that person, on every device.
      // A refresh the server answered but whose answer never arrived (a reload or a sleeping laptop mid-request) sends
      // the old one again: for a few minutes that gets the same answer back instead of signing the person out.
      refreshTokenReuseInterval: 300,
      // A token acts in one workspace: the one active when the user authorized the client.
      postLogin: {
        page: "/select-workspace",
        shouldRedirect: ({ session }) => !session.activeOrganizationId,
        consentReferenceId: ({ session }) => {
          const ws = session.activeOrganizationId as string | undefined;
          if (!ws) throw new APIError("BAD_REQUEST", { error: "set_organization", error_description: "pick a workspace" });
          return ws;
        },
      },
      // A person's token: the workspace they authorized it in. A client_credentials token (no user): the workspace in
      // the client's metadata, which only machine.ts writes, marked as a machine.
      customAccessTokenClaims: ({ user, referenceId, metadata }) => {
        if (referenceId) return { [CLAIMS.workspace]: referenceId };
        const ws = !user && typeof metadata?.[WORKSPACE_KEY] === "string" ? metadata[WORKSPACE_KEY] : null;
        return ws ? { [CLAIMS.workspace]: ws, [CLAIMS.machine]: true } : {};
      },
    }),
  ],
});

createPersonalWorkspace = async (userId) => {
  const org = await auth.api.createOrganization({ body: { name: "Personal", slug: `personal-${userId.slice(0, 8).toLowerCase()}`, userId } });
  return org?.id ?? null;
};
