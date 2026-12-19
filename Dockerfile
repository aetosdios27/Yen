FROM node:24.21.0-bookworm-slim AS base
WORKDIR /app

FROM base AS pnpm-base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH"
RUN npm install -g pnpm@12.6.0

FROM pnpm-base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY contracts/package.json ./contracts/package.json
COPY packages/api-client/package.json ./packages/api-client/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/eventlog/package.json ./packages/eventlog/package.json
COPY packages/identity/package.json ./packages/identity/package.json
COPY packages/ledger/package.json ./packages/ledger/package.json
COPY packages/load-tests/package.json ./packages/load-tests/package.json
COPY packages/notifications/package.json ./packages/notifications/package.json
COPY packages/policy/package.json ./packages/policy/package.json
COPY packages/queue/package.json ./packages/queue/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/verifier/package.json ./packages/verifier/package.json

FROM manifests AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter @yen/api... --ignore-scripts

FROM manifests AS builder
COPY tsconfig.base.json ./
RUN pnpm install --frozen-lockfile --filter @yen/api... --ignore-scripts

COPY apps/api ./apps/api
COPY packages/db ./packages/db
COPY packages/eventlog ./packages/eventlog
COPY packages/ledger ./packages/ledger
COPY packages/notifications ./packages/notifications
COPY packages/policy ./packages/policy
COPY packages/queue ./packages/queue
COPY packages/shared ./packages/shared

ARG YEN_BUILD_SHA
ARG YEN_BUILD_ID
ARG YEN_ARTIFACT_DIGEST=""
ARG YEN_RELEASE_TAG=""
ARG YEN_PROVENANCE_URL=""

RUN YEN_BUILD_ID="${YEN_BUILD_ID:-$YEN_BUILD_SHA}" pnpm --filter @yen/api... run build

FROM base AS runtime
ARG YEN_BUILD_SHA
ARG SENTRY_RELEASE

ENV NODE_ENV=production \
    PORT=3001 \
    SENTRY_RELEASE=${SENTRY_RELEASE:-$YEN_BUILD_SHA}

COPY --from=prod-deps /app/ ./
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/db/dist ./packages/db/dist
COPY --from=builder /app/packages/db/migrations ./packages/db/migrations
COPY --from=builder /app/packages/eventlog/dist ./packages/eventlog/dist
COPY --from=builder /app/packages/ledger/dist ./packages/ledger/dist
COPY --from=builder /app/packages/notifications/dist ./packages/notifications/dist
COPY --from=builder /app/packages/policy/dist ./packages/policy/dist
COPY --from=builder /app/packages/queue/dist ./packages/queue/dist
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist

USER node
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/api/dist/server.js"]
