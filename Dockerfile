# Stage 1: Build the static Svelte + Vite frontend
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build

# Stage 2: Production Node.js server
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_DRIVER=auto \
    SQLITE_PATH=/app/data/pkgpulse.db

COPY package.json ./
RUN npm install --omit=dev --legacy-peer-deps --no-audit --no-fund && \
    mkdir -p /app/data && \
    chown -R node:node /app

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --chown=node:node server.ts ./
COPY --chown=node:node server ./server
COPY --chown=node:node src/lib ./src/lib

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/storage/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.ts"]
