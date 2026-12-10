# Stage 1: Build the static Svelte + Vite frontend with Bun (on host platform, output is arch-independent)
FROM --platform=$BUILDPLATFORM oven/bun:1-slim AS builder

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build

# Stage 2: Production Bun server
FROM oven/bun:1-slim AS runner

LABEL org.opencontainers.image.title="Omniver"

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_DRIVER=auto \
    SQLITE_PATH=/app/data/pkgpulse.db

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && \
    mkdir -p /app/data && \
    chown -R bun:bun /app

COPY --from=builder --chown=bun:bun /app/dist ./dist
COPY --chown=bun:bun server.ts ./
COPY --chown=bun:bun server ./server
COPY --chown=bun:bun src/lib ./src/lib

USER bun

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:3000/api/storage/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "server.ts"]
