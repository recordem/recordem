# Recordem

Open-source meeting memory: a local desktop recorder, a server that owns meetings, transcripts and calendars, and one
OpenAPI contract that every client (web, CLI, MCP, SDK, integrations) is a thin layer over.

## Layout

```
apps/auth/          identity provider: better-auth, organizations (= workspaces), OAuth 2.1 provider, JWKS
apps/api/           Hono + @hono/zod-openapi: REST (/v1) and SSE (/v1/stream); verifies tokens, never logs anyone in. src/ask/ answers
                    questions about the meetings; evals/ checks it on made-up calls (`bun evals/run.ts`): run it before and after
                    changing its prompt, tools or model
apps/worker/        BullMQ workers: webhook delivery; meeting notes from a language model (any OpenAI-compatible API)
apps/web/           portal (Vite + React): calendar, meeting page, live transcript; a client of packages/sdk
apps/site/          landing page at recordem.dev (Vite + React, prerendered to static HTML; `bun run --filter @recordem/site dev`)
apps/mcp/           MCP server for agents (streamable HTTP, /mcp): an OAuth protected resource, a client of packages/sdk
apps/recorder/      macOS menu-bar recorder (Tauri 2, Rust): the app around recordem-desktop, the engine that detects calls,
                    records, transcribes locally and sends with an upload token (the Desktop SDK; see its README)
packages/contract/  zod schemas + route definitions → openapi.json
packages/sdk/       TypeScript client: types generated from openapi.json (`bun run --filter @recordem/sdk generate`); on npm
                    as @recordem/sdk (npm pack builds dist/; the monorepo imports the source)
packages/db/        Drizzle schema + migrations of the api database
packages/ui/        design system: tokens.css (light and dark), components.css under `.rc`, icons, React components without data. The
                    portal, the site, the sign-in pages and the Mac app share it; ui.test.ts checks that every text can be read
packages/i18n/      the interface in en, pt, es: same keys in the three (TypeScript fails when one is missing), plurals, dates by Intl
packages/cli/       `recordem` CLI: sign in (loopback PKCE), search, meetings, transcripts, notes; a client of packages/sdk
packages/desktop-sdk/ `@recordem/desktop-sdk`: Node/Electron client of recordem-desktop (record calls from your app)
skills/             agent skills (`npx skills add recordem/recordem`): how to use the CLI
compose.yaml        Postgres and Redis for dev and self-hosting
```

## Rules

- **Contract first.** A route is defined in `packages/contract` before `apps/api` implements it; clients only call
  what is in `openapi.json`. `/v1` only grows; breaking changes go to `/v2`.
- **Identity is separate.** `apps/auth` owns users, sessions, workspaces, OAuth clients and API keys in schema `auth`, under
  its own role. `apps/api` only verifies: JWTs against the auth JWKS (reading `sub`, `workspace`, `scope`, `machine`),
  and API keys (`rk_live_…`) by asking auth's internal port. Machine credentials: [docs/desktop-sdk-server.md](docs/desktop-sdk-server.md).
- **No text written in a screen.** It is a key of `packages/i18n`, in the three languages, each written natively. The language of the
  interface is not the language of a call: notes come out in the call's.
- **Colors, sizes and type only from the tokens.** Red means recording (and the logo's dot), never an error or a person.
- **Nothing is public by itself.** A recording's notes are shown to others only through a link its owner made
  (`apps/api/src/shares.ts`), which answers field by field, never the audio.
- **A server measures only itself, and only if told to** (`apps/worker/src/measure.ts`, `MEASUREMENT_URL` and `MEASUREMENT_KEY`): codes and
  dates, never who or what was said.
- **Every api row has a `workspace_id`**, and every query filters by it.
- **Integrations are clients**: they keep their own data and store Recordem ids plus the opaque `ref` they gave us.
- **Self-hosting is first-class.** Hosted-only concerns (billing, limits) plug in from outside this repository.

## Dev

```bash
docker compose up -d && bun install     # defaults in .env.development; yours in .env.local
bun run db:migrate && bun run dev        # auth :39410, api :39411, mcp :39414
bun run smoke                            # OAuth sign-up → token → record a call → read it back → isolation
bun run smoke:agents                     # search, the CLI's sign-in and commands, the MCP server's OAuth and tools
bun run smoke:sdk                        # API keys, client_credentials, a backend's recording sent with an upload token, webhooks
```

The portal runs on https (a self-signed cert in `apps/web/.cert/`): OAuth refuses plain-http redirect URIs off
loopback. Its dev server proxies `/v1`, `/files` and the token endpoint (`/idp`) so the browser sees one origin.

Ports are uncommon on purpose (auth 39410, api 39411, web 39412, mcp 39414, site 39415; Postgres 39420, Redis 39421).

## Testing

**Done means `bin/verify` passes**: a whole Recordem from this checkout (needs only Docker, no keys), the smokes and the portal's e2e
(`e2e/`, Playwright); screenshots, traces and logs in `.verify/`. Deploys don't wait on it: run it before calling a change done; the Verify
workflow runs it on demand (`gh workflow run verify.yml --ref <branch>`). Tests tagged `@critical` are what must never break (signing in,
keeping what was recorded, each person seeing only theirs); keep those few. A bug found by hand gets a test
there first. Each test signs up its own person (`user` in `e2e/fixtures.ts`); wait for what the page shows, never for a time; never loosen a
check to make a test pass.

**To use it as a person would**: `bin/verify up` (it prints how to attach `playwright-cli` to the copy's browser), `bin/verify down`. Sign up
with any email. Calls come from the recorder: on a signed-in page, `playwright-cli eval '() => recorded({ title: "Sync", said: [["Ana Souza",
"Hi"], ["me", "Hello"]] })'` sends one (`e2e/recorder.js`, already in every page; `live: true` leaves it going on). `life()` sends 90 days of
meetings and says what the calendar should count; reload to see it. Notes come from fixed answers (`e2e/llm.ts`).

**The recorder** builds only on macOS (`mac push`, then `mac run`): `cd apps/recorder && cargo +1.94.1 check -p recordem-recorder`. Newer Rust
breaks tauri-build's sidecar copy ("Operation not permitted"); empty executable `src-tauri/binaries/<name>-aarch64-apple-darwin` stubs are
enough for a check.

## License

Server apps AGPL-3.0; `apps/recorder` and `packages/*` MIT. See [LICENSING.md](LICENSING.md).
