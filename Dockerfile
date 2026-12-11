# syntax=docker/dockerfile:1
#
# The production image (OPS6 step 4; Decision #512, ruled 2026-12-11; the release and rollback steps
# are documentation/architecture/DEPLOYMENT_RUNBOOK.md). It builds what `deno task start` builds and
# runs what `deno task serve` runs: `deno task build` writes apps/web/_fresh/, and deploy/server.ts
# serves it on port 3000 with the explicit permission set SYSTEM_ARCHITECTURE §Runtime & API Security
# names (#512 (f)): no -A, no run, no ffi, no write, read scoped to the app and Deno's cache.
#
#   docker build --platform linux/amd64 -t projective-web:<git sha> .
#
# One image serves every target: nothing environment-specific is built in. The host injects the env
# the runbook's `deploy:check` held to its rules; no .env file enters the build context
# (.dockerignore).
#
# Deno is pinned by tag and digest. Re-pin it monthly, beside the safety node's images: the runtime's
# security releases end around October 2027 (#512 (j)).

ARG DENO_IMAGE=denoland/deno:debian-2.9.6@sha256:2014dc167ece617ef7e7ba40631ac2234c59e75ce693e7cc2dc2602b3c87859d

# #region Build
FROM ${DENO_IMAGE} AS build
WORKDIR /app
COPY . .
# The lockfile is the contract: a dependency that is not in deno.lock fails the build.
RUN deno install --frozen
RUN deno task build
# Every module the server loads, cached, so the running container fetches no code.
RUN deno cache --frozen deploy/server.ts
# #endregion

# #region Runtime
FROM ${DENO_IMAGE}
WORKDIR /app
ENV DENO_NO_UPDATE_CHECK=1 \
	DENO_NO_PROMPT=1
COPY --from=build --chown=deno:deno /deno-dir /deno-dir
COPY --from=build /app /app
USER deno
EXPOSE 3000
# The same flags as deno.json "serve", with the read scope written for this image's paths
# (scripts/deploy-image.test.ts holds the two equal).
CMD ["serve", "--allow-net", "--allow-env", "--allow-read=/app,/deno-dir", "--unstable-kv", "--unstable-worker-options", "--port", "3000", "deploy/server.ts"]
# #endregion
