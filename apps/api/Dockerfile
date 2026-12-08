# syntax=docker/dockerfile:1.7
# SolarOS CRM API + worker image (same image; worker runs `node dist/worker.js`).
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /repo

FROM base AS build
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
RUN pnpm --filter api build \
 && pnpm --filter api deploy --prod --legacy /prod/api \
 && rm -rf /prod/api/dist && cp -r apps/api/dist /prod/api/dist

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    API_PORT=4000 \
    MIGRATE_ON_START=false
WORKDIR /app
COPY --from=build --chown=node:node /prod/api ./
# writable location for the local attachment driver (mount a volume here)
RUN mkdir -p /app/storage && chown node:node /app/storage
ENV LOCAL_STORAGE_DIR=/app/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${API_PORT}/api/v1/health || exit 1
# MIGRATE_ON_START=true runs pending TypeORM migrations before the API starts.
# In multi-replica deployments run migrations once (job/one replica) instead.
CMD ["sh", "-c", "if [ \"$MIGRATE_ON_START\" = \"true\" ]; then node node_modules/typeorm/cli.js -d dist/database/data-source.js migration:run || exit 1; fi; exec node dist/main.js"]
