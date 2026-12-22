# syntax=docker/dockerfile:1
# The pre-deploy web gate's tools (bin/web-check): pa11y-ci and Lighthouse CI on Debian's Chromium,
# so neither downloads its own browser.
FROM node:26-slim
COPY --from=ghcr.io/pnpm/pnpm:12.30.1@sha256:3124aecab7198bf53e203bad0cb9bb21e07840bffaad6482737bc7ec28c4a448 /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done
RUN apt-get update && apt-get install -y --no-install-recommends chromium && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_SKIP_DOWNLOAD=1 CHROME_PATH=/usr/bin/chromium
WORKDIR /web-check
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY lighthouserc.json .pa11yci.json ./
ENV PATH=/web-check/node_modules/.bin:$PATH
