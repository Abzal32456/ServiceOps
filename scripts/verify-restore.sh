#!/bin/sh
# Proves that a backup can be restored: restores the newest (or given) backup into a scratch database and a scratch
# directory, then compares it with the live system. Nothing live is modified.
#
#   DATABASE_URL=<live db> SCRATCH_DATABASE_URL=<an EMPTY scratch db, same server> STORAGE_DIR=<live uploads> \
#   BACKUP_DIR=/backups sh scripts/verify-restore.sh [<stamp>]
#
# Prints the row counts of the business tables and the number and total size of the uploaded files for both sides and fails
# if they differ. (Rows written after the backup was taken make a live system differ: run it right after backing up, or
# read the numbers instead of the verdict.)
set -eu

: "${DATABASE_URL:?}"; : "${SCRATCH_DATABASE_URL:?}"; : "${STORAGE_DIR:?}"; : "${BACKUP_DIR:?}"
scratch_dir="$(mktemp -d)"
trap 'rm -rf "$scratch_dir"' EXIT

DATABASE_URL="$SCRATCH_DATABASE_URL" STORAGE_DIR="$scratch_dir/uploads" sh "$(dirname "$0")/restore.sh" "$BACKUP_DIR" "$@"

summary() { # <database url> <uploads dir>
  psql "$1" -At -F ' ' -c "
    SELECT 'organization', count(*) FROM organization UNION ALL
    SELECT 'user', count(*) FROM \"user\" UNION ALL
    SELECT 'customer', count(*) FROM customer UNION ALL
    SELECT 'work_order', count(*) FROM work_order UNION ALL
    SELECT 'audit_log', count(*) FROM audit_log UNION ALL
    SELECT 'attachment', count(*) FROM attachment ORDER BY 1"
  files="$(find "$2" -type f | wc -l | tr -d ' ')"
  bytes="$(find "$2" -type f -exec cat {} + 2>/dev/null | wc -c | tr -d ' ')"
  echo "uploaded_files $files"
  echo "uploaded_bytes $bytes"
}
summary "$DATABASE_URL" "$STORAGE_DIR" > "$scratch_dir/live.txt"
summary "$SCRATCH_DATABASE_URL" "$scratch_dir/uploads" > "$scratch_dir/restored.txt"
echo "--- live | restored"
paste -d '|' "$scratch_dir/live.txt" "$scratch_dir/restored.txt"
if diff -q "$scratch_dir/live.txt" "$scratch_dir/restored.txt" >/dev/null; then
  echo "OK: the restored copy matches the live system."
else
  echo "DIFFERENT: see the table above." >&2
  exit 1
fi
