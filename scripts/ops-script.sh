#!/bin/sh
# Runs a TypeScript ops script of the image (prisma/bootstrap-admin.ts, prisma/seed-demo.ts, prisma/demo-reset.ts, ...).
#   ops-script prisma/seed-demo.ts --i-understand-this-creates-demo-accounts
# `fly ssh console` and `fly machine exec` start as root. The scripts that build the demo world write photos into the uploads
# volume, and files owned by root there would make every later upload by the app (user `app`) fail with EACCES (found on the
# live demo on 2026-12-15), so a root caller is dropped to the app user first, like docker-entrypoint.sh does for the server.
if [ "$(id -u)" = "0" ]; then
  cd /opt/ops && exec su-exec app node node_modules/tsx/dist/cli.mjs "$@"
fi
cd /opt/ops && exec node node_modules/tsx/dist/cli.mjs "$@"
