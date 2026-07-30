# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH="${PNPM_HOME}:${PATH}"

RUN corepack enable \
  && corepack prepare pnpm@11.9.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html vite.config.js ./
COPY src ./src
COPY public ./public

RUN pnpm build \
  && pnpm prune --prod

FROM node:22-bookworm-slim AS runtime

ARG YT_DLP_VERSION=2026.7.4

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates ffmpeg python3 python3-venv \
  && python3 -m venv /opt/yt-dlp \
  && /opt/yt-dlp/bin/pip install --no-cache-dir "yt-dlp[default]==${YT_DLP_VERSION}" \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV YT_DLP_PATH=/opt/yt-dlp/bin/yt-dlp
ENV YT_DLP_JS_RUNTIME=node
ENV FFMPEG_PATH=/usr/bin/ffmpeg

WORKDIR /app

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node server.js ./
COPY --chown=node:node server ./server

RUN mkdir -p /app/temp_audio \
  && chown node:node /app/temp_audio

USER node

EXPOSE 3001

CMD ["node", "server.js"]
