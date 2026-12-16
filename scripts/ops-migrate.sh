#!/bin/sh
# Applies the database migrations of this image (the release command on Fly, the migrate service in compose).
#
# The release machine starts cold and the database may not accept connections for a few seconds (seen on Fly: Prisma P1001
# "Can't reach database server"). Only that kind of failure is retried, with growing pauses; a migration that fails for any other
# reason stops at once, so a broken migration is never run again and again. docs/decisions/0007-release-command-retry.md.
#
# MIGRATE_ATTEMPTS (default 5) and MIGRATE_FIRST_PAUSE (seconds, default 5, doubled after every failed attempt).
cd "${OPS_DIR:-/opt/ops}" || exit 1

attempts="${MIGRATE_ATTEMPTS:-5}"
pause="${MIGRATE_FIRST_PAUSE:-5}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

attempt=1
while :; do
  node node_modules/prisma/build/index.js migrate deploy >"$log" 2>&1
  status=$?
  cat "$log"
  [ "$status" -eq 0 ] && exit 0
  # P1001: cannot reach the server; P1002: it was reached but did not answer in time.
  if ! grep -qE "P1001|P1002|Can't reach database server" "$log"; then exit "$status"; fi
  if [ "$attempt" -ge "$attempts" ]; then
    echo "ops-migrate: the database is still unreachable after $attempt attempts" >&2
    exit "$status"
  fi
  echo "ops-migrate: database unreachable (attempt $attempt of $attempts), retrying in ${pause}s" >&2
  sleep "$pause"
  pause=$((pause * 2))
  attempt=$((attempt + 1))
done
