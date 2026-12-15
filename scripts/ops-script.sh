#!/bin/sh
# Runs a TypeScript ops script of the image (prisma/bootstrap-admin.ts, prisma/seed-demo.ts, prisma/demo-reset.ts, ...).
#   ops-script prisma/seed-demo.ts --i-understand-this-creates-demo-accounts
cd /opt/ops && exec node node_modules/tsx/dist/cli.mjs "$@"
