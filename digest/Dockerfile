# One Dockerfile, three images (docs/2026-09-24-web-tier-and-ops-decisions.md): `site`, `dev`, and
# `worker`, which stays the last stage so a build without --target is still the worker.
FROM node:26-slim AS base
# 1001 is the uid that owns news-digest-data and news-digest-claude in production (the retired Python
# pipeline image's appuser). node:26-slim already holds 1000, so a bare useradd lands on 1001 today only
# by accident; a different uid cannot write digest.db.
RUN useradd -u 1001 -m appuser
WORKDIR /app/digest

# pnpm only in the stages that install; the site and worker images carry none. Its store is a build
# cache mount, so no layer keeps it.
FROM base AS pnpm
COPY --from=ghcr.io/pnpm/pnpm:12.27.0@sha256:2515234560bfc2bd1e938a659df1fcf4f34a526cbfae285a5cb70b836aa0f5fb /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done

# Production dependencies only: pnpm's --prod installs no dev dependency and none of their platform
# binaries (npm's --omit=dev installed the linters' Go binaries, which failed the SBOM audit), and the
# build fails if a dev tool is there all the same.
FROM pnpm AS prod-deps
COPY digest/package.json digest/pnpm-lock.yaml digest/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm/store \
 && for d in esbuild @esbuild oxlint @oxlint oxlint-tsgolint @oxlint-tsgolint typescript vitest; do \
      if [ -e "node_modules/$d" ] || ls node_modules/.pnpm | grep -q "^$(echo "$d" | tr / +)[@+]"; then \
        echo "dev tool $d in the production install" >&2; exit 1; fi; done
# Temporal's core-bridge ships one native prebuilt per OS/arch in a single package (no per-platform
# optional packages to filter) plus its Rust sources; this keeps the one its own loader picks for this
# platform, and the require fails the build if that is not the one kept. Under pnpm it sits beside
# @temporalio/worker, which depends on it, not at the top of node_modules.
RUN cd "$(dirname "$(node -p "require.resolve('@temporalio/core-bridge/package.json', { paths: [require.resolve('@temporalio/worker')] })")")" \
 && keep="$(node -p "require('./common').getPrebuiltTargetName()")" \
 && find releases -mindepth 1 -maxdepth 1 ! -name "$keep" -exec rm -rf {} + \
 && rm -rf sdk-core src bridge-macros Cargo.toml Cargo.lock \
 && node -e "require('.').native"

FROM pnpm AS build
COPY digest/package.json digest/pnpm-lock.yaml digest/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY digest/ ./
# esbuild for the site, the site's SBOM from pnpm's and the bundle's
# metafile (an image with no node_modules gives a scanner nothing to read), the worker's bundle (react
# and react-email are inlined and tree-shaken; the dependencies stay external) and Temporal's prebuilt
# workflow bundle, then drop the dev toolchain; the worker takes its node_modules from prod-deps.
RUN pnpm run bundle:site && pnpm run sbom:site && pnpm run bundle:worker && rm -rf node_modules

# The web tier: the bundle, its assets and the two files it reads, and no node_modules. It needs node
# and nothing else (no shell, package manager or apt), so it runs on distroless's Node, which is the same Debian and
# Node major as `base`, as distroless's own non-root user (the site writes nothing, and reaches Postgres
# over the network). `node` is put on PATH so `docker exec <site> node ...` works as before.
FROM gcr.io/distroless/nodejs26-debian13:nonroot AS site
ENV PATH=/nodejs/bin:$PATH
WORKDIR /app/digest
COPY --from=build /app/digest/bundle/dist ./dist
COPY --from=build /app/digest/bundle/site.cdx.json /app/digest/bundle/meta.json ./
# Read relative to the bundle (site/assets.ts): dist/site/main.js -> ../../assets/site.
COPY digest/assets/site ./assets/site
COPY digest/catalogue/sources.json /app/sources.json
COPY design/tokens.css /app/design/tokens.css
ARG OCI_REVISION=""
LABEL org.opencontainers.image.revision="${OCI_REVISION}"
ENTRYPOINT []
CMD ["node", "dist/site/main.js"]

FROM base AS app
COPY --from=build /app/digest ./
COPY --from=prod-deps /app/digest/node_modules ./node_modules
# The feed catalogue fetch reads. The render's stylesheet came with digest/ above
# (digest/templates); the design tokens the email's colours come from live outside it.
COPY digest/catalogue/sources.json /app/sources.json
COPY design/tokens.css /app/design/tokens.css
# Below the build: these change every commit. GIT_SHA is what runs.git_sha records;
# the revision label names the commit.
ARG GIT_SHA
ENV GIT_SHA=${GIT_SHA}
ARG OCI_REVISION=""
LABEL org.opencontainers.image.revision="${OCI_REVISION}"
# The worker runs the bundle (worker.ts picks workflow-bundle.js beside it); the CLIs the deploy and
# compose run (src/cli, src/devmail) stay on src/ with the production node_modules, and a dependency-cruiser
# rule keeps react out of their reach.
COPY --from=build /app/digest/bundle/dist/worker ./dist/worker
USER appuser
CMD ["node", "dist/worker/main.js"]

# Local only: the Codex judge is a native binary, and the slim image has no system CA store for it
# (Node and the Bun-built Claude CLI carry their own).
FROM app AS dev
USER root
COPY --from=ghcr.io/pnpm/pnpm:12.27.0@sha256:2515234560bfc2bd1e938a659df1fcf4f34a526cbfae285a5cb70b836aa0f5fb /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done
# Dev-stack CLIs run from src/ and some render emails, so this image carries every dependency, react included.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --store-dir /pnpm/store
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
# The eval runner (mise run eval:band/planted/judges/replay), from evals/'s own lockfile: promptfoo's tree has
# advisories the deploy's osv-scanner would refuse, so it stays out of digest/'s lock and the worker image.
COPY evals/package.json evals/pnpm-lock.yaml evals/pnpm-workspace.yaml /app/evals/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    cd /app/evals && pnpm install --frozen-lockfile --store-dir /pnpm/store && chown -R appuser /app/evals
USER appuser

FROM app AS worker
# Healthy while the worker polls (worker.ts touches the file each 5 s while RUNNING), so Kamal counts
# a new worker deployed only then. No network call: find prints the file only when under a minute old.
# The start period covers the migration below.
HEALTHCHECK --interval=30s --timeout=5s --start-period=300s --start-interval=2s \
  CMD test -n "$(find /tmp/worker-alive -mmin -1)"
# Renders a real email with the bundle and the production node_modules, so a bundle that cannot render
# fails the image build instead of the first run.
RUN node dist/worker/email-smoke.js
# The schema first: a failed migration exits the container before the worker polls, so it never turns
# healthy and Kamal stops the deploy with the old worker still running.
CMD ["sh", "-c", "node src/cli/migrate.ts && exec node dist/worker/main.js"]
