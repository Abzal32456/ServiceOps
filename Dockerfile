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

# ---- ops: the tools and code that run outside the web server (migrations, ops scripts) ----
# The traced standalone server carries only what the web server loads. `prisma` (migrate deploy) and `tsx` (the TypeScript
# scripts bootstrap:admin, db:seed:demo, demo:reset) need their own node_modules, with the libraries the domain modules
# import (zod, the Prisma client and its pg adapter...). They are the production dependencies of package.json minus the
# user-interface ones (a denylist, so a new library used by a service is included by default). Versions come from the
# same pnpm-lock.yaml, so the Prisma client here is the one that generated src/generated.
FROM base AS ops
COPY package.json pnpm-lock.yaml ./
RUN node -e '\
  const pkg = require("./package.json");\
  const ui = ["next","react","react-dom","lucide-react","@base-ui/react","class-variance-authority","clsx","tailwind-merge","qrcode"];\
  const dependencies = Object.fromEntries(Object.entries(pkg.dependencies).filter(([name]) => !ui.includes(name)));\
  require("fs").writeFileSync("package.json", JSON.stringify({ name: "ops", private: true, type: pkg.type, dependencies }, null, 2));\
 ' \
 && pnpm install --prod --no-frozen-lockfile \
 && rm -rf node_modules/.pnpm/@next+swc-* node_modules/.pnpm/@img+sharp-*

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

# The server: Next's traced standalone output (server.js and only the node_modules it really loads).
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# The landing page's pictures (public/landing); the standalone output does not include this folder by itself.
COPY --from=build /app/public ./public
# The ops tree: its own node_modules plus the code the scripts run (the same source, the generated Prisma client).
COPY --from=ops /app/node_modules /opt/ops/node_modules
COPY --from=ops /app/package.json /opt/ops/package.json
COPY tsconfig.json prisma.config.ts /opt/ops/
COPY prisma /opt/ops/prisma
COPY src /opt/ops/src
COPY --from=build /app/src/generated /opt/ops/src/generated
COPY scripts/ops-script.sh /usr/local/bin/ops-script
COPY scripts/ops-migrate.sh /usr/local/bin/ops-migrate
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh /usr/local/bin/ops-script /usr/local/bin/ops-migrate

EXPOSE 3000
VOLUME ["/data/uploads"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
# Migrations are a separate command, run before the new version takes traffic (see docs/deploy.md):
#   ops-migrate
# and the TypeScript ops scripts as `ops-script prisma/bootstrap-admin.ts` (docs/deploy.md).
CMD ["node", "server.js"]
