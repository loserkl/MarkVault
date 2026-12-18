FROM node:22-bookworm-slim AS builder
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git && rm -rf /var/lib/apt/lists/*

# Copy shared MarkVault core/sync/shared modules and mobile project
COPY src/shared ./src/shared
COPY src/main/core ./src/main/core
COPY src/main/sync ./src/main/sync
COPY mobile/package.json mobile/package-lock.json* ./mobile/

WORKDIR /repo/mobile
RUN npm install

COPY mobile ./
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=builder /repo/mobile/package.json ./
COPY --from=builder /repo/mobile/node_modules ./node_modules
COPY --from=builder /repo/mobile/dist ./dist

ENV NODE_ENV=production
ENV PORT=3789
ENV HOST=0.0.0.0
ENV MARKVAULT_MOBILE_HOME=/data

VOLUME ["/data"]
EXPOSE 3789

CMD ["node", "dist/server/index.mjs"]
