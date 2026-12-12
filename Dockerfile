FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm ci --no-audit && npm run build && npm prune --omit=dev --offline --no-audit \
    && mkdir -p /release/web && mv node_modules build package.json /release/ && mv web/out /release/web/
FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000
COPY --from=build --chown=node:node /release/ ./
USER node
EXPOSE 3000
CMD ["node","build/main.js"]
