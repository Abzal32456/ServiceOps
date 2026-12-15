# syntax=docker/dockerfile:1

# Node 26 is an Active LTS line (since 2026-10-28; end of life 2029-04-30) and the line the project is developed on.
# Pinned to a minor version and an Alpine release so that a rebuild next month gives the same runtime; bump both on purpose.
ARG NODE_IMAGE=node:26.15-alpine3.25

# ---- base: Node + pnpm (corepack is no longer bundled with Node 25+, so pnpm comes from npm, pinned) ----
FROM ${NODE_IMAGE} AS base
RUN npm install --global --no-fund --no-audit pnpm@9.15.9
WORKDIR /app

# ---- deps: everything, for the build ----
FROM base AS deps
COPY package.json pnpm-lock.yaml prisma.config.ts ./
COPY prisma ./prisma
# postinstall runs `prisma generate` (needs the schema)
RUN pnpm install --frozen-lockfile

# ---- build: the Next.js production build ----
FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# `next build` imports the route modules, and the database client insists on a connection string when it is imported.
# This placeholder exists for the build only (it is set on this one command, not in the image) and nothing connects to it.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm build

# ---- prod-deps: production dependencies only (no devDependencies in the final image) ----
# `prisma` (migrations) and `tsx` (the TypeScript ops scripts) are production dependencies on purpose.
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml prisma.config.ts ./
COPY prisma ./prisma
# pnpm also downloads the glibc builds of the native packages (SWC, sharp); this image is musl, so drop them (about 120 MB).
RUN pnpm install --frozen-lockfile --prod \
 && rm -rf node_modules/.pnpm/@next+swc-linux-x64-gnu@* node_modules/.pnpm/@img+sharp-libvips-linux-x64@* node_modules/.pnpm/@img+sharp-linux-x64@*

# ---- runner ----
FROM ${NODE_IMAGE} AS runner
RUN apk add --no-cache su-exec
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    STORAGE_DIR=/data/uploads
WORKDIR /app
# A fixed non-root user. The entrypoint starts as root only to hand the mounted volume to this user, then drops to it:
# the application process never runs as root.
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app \
 && mkdir -p /data/uploads && chown -R app:app /data

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/src/generated ./src/generated
COPY --from=build /app/.next ./.next
COPY package.json prisma.config.ts tsconfig.json next.config.ts ./
COPY prisma ./prisma
COPY src ./src
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000
VOLUME ["/data/uploads"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
# Migrations are a separate command, run before the new version takes traffic (see docs/deploy.md):
#   node node_modules/prisma/build/index.js migrate deploy
CMD ["node", "node_modules/next/dist/bin/next", "start"]
