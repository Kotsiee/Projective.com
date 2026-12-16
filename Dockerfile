# syntax=docker/dockerfile:1
#
# The production image (Decisions #512, #756, #768): it builds the app and serves it on Node.js through
# deploy/server.ts (documentation/architecture/deployment-runbook.md).
#
#   docker build --platform linux/amd64 -t projective-web:<git sha> .
#
# One image serves every target: nothing environment-specific is built in. The host injects the env
# the runbook's `deploy:check` held to its rules; no .env file enters the build context
# (.dockerignore).
#
# Node.js 26 or later: the media decoder's sandbox refuses the network only from Node 25, and below
# it no decoder starts (#756 (E)(d)); core/cache.ts calls Promise.try, Node 24 and later (#757).
# Pinned by tag and digest. Re-pin monthly, beside the safety node's images.

ARG NODE_IMAGE=node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f

# #region Build
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY . .
# The lockfile is the contract: a dependency that is not in package-lock.json fails the build.
RUN npm ci
RUN npm run build
# #endregion

# #region Production dependencies
# Production dependencies only: no vite, typescript, vitest, tsx, the e2e lane's tools or the Supabase
# CLI (about 290 MB of platform binaries, which only development's db:reset runs).
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY . .
RUN npm ci --omit=dev --ignore-scripts
# #endregion

# #region Runtime
FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=deps /app /app
COPY --from=build /app/apps/web/_fresh /app/apps/web/_fresh
USER node
EXPOSE 3000
# Node's permission model, the set #512 (f) records (SYSTEM_ARCHITECTURE §Runtime & API Security): read
# scoped to the app, the network open, and child processes for the media decoder, which runs under a
# narrower read of its own. No write, worker, addon or WASI grant; Node has no env scope. DEP0040 is
# the one warning silenced: tr46, bundled with supabase-js, imports Node's deprecated `punycode`.
# scripts/deploy-image.test.ts holds this line, package.json's `serve` and that set equal.
CMD ["node", "--permission", "--allow-fs-read=/app", "--allow-net", "--allow-child-process", "--disable-warning=DEP0040", "deploy/server.ts"]
# #endregion
