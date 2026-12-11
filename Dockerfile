# Pinned to one release and its digest, so a rebuild always starts from the same image.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base

# Libraries the headless browser needs to render video, and fonts for token
# names in non-Latin scripts and emoji (the slim image ships no fonts).
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 \
    libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 \
    libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
    fontconfig fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app


FROM base AS build

COPY package.json package-lock.json ./
RUN npm ci
# Download the render browser before the source is copied, so this layer is
# reused until the dependencies change. It lands in node_modules/.remotion.
RUN node --input-type=module -e "import { ensureBrowser } from '@remotion/renderer'; await ensureBrowser();"

COPY . .
# A failing test stops the image, and so the deploy.
RUN npm test
RUN npm run setup:video
RUN npm run build
# The running server needs no test or build tooling.
RUN npm prune --omit=dev
# Next's build cache is not used by the running server. Dropping it here keeps
# it out of the final image.
RUN rm -rf .next/cache


FROM base

ENV NODE_ENV=production
COPY --from=build /app ./

# The code stays owned by root and read-only to the server. It writes only to
# the clip store and to Next's cache.
RUN mkdir -p data .next/cache && chown -R node:node data .next/cache

# Start script: the server and the render browser run as the unprivileged
# "node" user. The container still starts as root, because a volume mounted at
# DATA_DIR belongs to root: the script hands the clip store to "node" and then
# drops root. `exec` makes the server process 1, so it receives the stop signal
# directly.
#
# Nothing here may stop the server from starting. Root is dropped only when the
# clip store was handed over AND "node" proved it can write there; if the host
# refuses either step the server runs as root, as it did before, instead of
# running as a user that cannot save clips. There is deliberately no `set -e`.
# tests/start-script.test.ts runs this script against each of those cases.
RUN printf '%s\n' \
    '#!/bin/sh' \
    'dir="${DATA_DIR:-/app/data}"' \
    'if [ "$(id -u)" = 0 ]; then' \
    '  owned=1' \
    '  mkdir -p "$dir" || owned=0' \
    '  chown -R node:node "$dir" || owned=0' \
    '  probe="$dir/.oncomms-write-test"' \
    '  if [ "$owned" = 1 ] && setpriv --reuid=node --regid=node --init-groups touch "$probe" 2>/dev/null; then' \
    '    rm -f "$probe"' \
    '    export HOME=/home/node' \
    '    exec setpriv --reuid=node --regid=node --init-groups node node_modules/next/dist/bin/next start' \
    '  fi' \
    '  rm -f "$probe"' \
    '  echo "oncomms-start: could not hand the clip store to the node user or drop root, running as root" >&2' \
    'fi' \
    'exec node node_modules/next/dist/bin/next start' \
    > /usr/local/bin/oncomms-start \
  && chmod 755 /usr/local/bin/oncomms-start

CMD ["oncomms-start"]
