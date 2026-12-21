# One image for the server: auth (identity provider), api, mcp, the portal's static files (served by apps/web/serve.ts)
# and the landing page's (apps/site/serve.ts).
# Each Deployment runs its own command; migrations run as initContainers. The portal is built in a first stage with
# the public addresses baked in (Vite); the final stage installs on its own, since bun's isolated linker leaves
# symlinks a multi-stage COPY would break.
FROM oven/bun:1.3.11 AS web
WORKDIR /app
ARG AUTH_URL=https://auth.recordem.dev
ARG API_URL=https://api.recordem.dev
ARG MCP_URL=https://mcp.recordem.dev
ARG SITE_DOMAIN=recordem.dev
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/contract/package.json packages/contract/
COPY packages/db/package.json packages/db/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
COPY packages/i18n/package.json packages/i18n/
COPY packages/cli/package.json packages/cli/
COPY packages/desktop-sdk/package.json packages/desktop-sdk/engine.json packages/desktop-sdk/
COPY packages/desktop-sdk/scripts packages/desktop-sdk/scripts
COPY apps/auth/package.json apps/auth/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/site/package.json apps/site/
COPY apps/mcp/package.json apps/mcp/
# The Desktop SDK is a workspace too; its engine (macOS) is not for this image.
RUN RECORDEM_DESKTOP_SKIP_DOWNLOAD=1 bun install --frozen-lockfile
COPY packages packages
COPY apps/web apps/web
COPY apps/site apps/site
# Umami for recordem.dev: empty website id = no tracker (the default for self-hosting).
ARG UMAMI_WEBSITE_ID=
ARG UMAMI_SRC=https://analytics.rklosowski.com/umami
RUN cd apps/site && UMAMI_WEBSITE_ID=$UMAMI_WEBSITE_ID UMAMI_SRC=$UMAMI_SRC bun run build
RUN cd apps/web && AUTH_URL=$AUTH_URL API_URL=$API_URL MCP_URL=$MCP_URL SITE_DOMAIN=$SITE_DOMAIN VITE_API_BASE=$API_URL VITE_TOKEN_URL=$AUTH_URL/api/auth/oauth2/token bunx vite build

FROM oven/bun:1.3.11
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/contract/package.json packages/contract/
COPY packages/db/package.json packages/db/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
COPY packages/i18n/package.json packages/i18n/
COPY packages/cli/package.json packages/cli/
COPY packages/desktop-sdk/package.json packages/desktop-sdk/engine.json packages/desktop-sdk/
COPY packages/desktop-sdk/scripts packages/desktop-sdk/scripts
COPY apps/auth/package.json apps/auth/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/site/package.json apps/site/
COPY apps/mcp/package.json apps/mcp/
# The Desktop SDK is a workspace too; its engine (macOS) is not for this image.
RUN RECORDEM_DESKTOP_SKIP_DOWNLOAD=1 bun install --frozen-lockfile
COPY packages packages
COPY apps/auth apps/auth
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY apps/mcp apps/mcp
# The reader profiles the api serves to recorders (GET /v1/recorder/profiles).
COPY apps/recorder/crates/scrape/profiles apps/recorder/crates/scrape/profiles
COPY apps/web/serve.ts apps/web/
COPY --from=web /app/apps/web/dist apps/web/dist
COPY apps/site/serve.ts apps/site/
COPY --from=web /app/apps/site/dist apps/site/dist
ENV NODE_ENV=production
# The commit this image is built from, reported by the api's GET /healthz (deploy.yml passes the image tag).
ARG BUILD_SHA=dev
ENV BUILD_SHA=$BUILD_SHA
USER bun
CMD ["bun", "apps/api/src/index.ts"]
