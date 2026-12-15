#!/bin/sh
# Restores a backup made by scripts/backup.sh into an EMPTY database and an empty uploads directory.
#
#   DATABASE_URL=postgresql://.../target_db STORAGE_DIR=/data/uploads sh scripts/restore.sh <backup dir> [<stamp>]
#
# <stamp> is the timestamp in the file names (default: the newest backup in the directory). The checksums are verified first.
# It refuses a database that already has tables and a non-empty uploads directory: restoring over live data is a decision
# for a person (drop the database first), not a side effect of a script. Afterwards run the checks in docs/operations.md.
set -eu

: "${DATABASE_URL:?DATABASE_URL (the EMPTY target database) is required}"
: "${STORAGE_DIR:?STORAGE_DIR (the empty target directory) is required}"
dir="${1:?usage: restore.sh <backup dir> [<stamp>]}"
if [ -n "${2:-}" ]; then
  stamp="$2"
else
  newest="$(ls -1 "$dir"/serviceops-2*.dump | sort | tail -n 1)"
  stamp="$(basename "$newest" .dump)"; stamp="${stamp#serviceops-}"
fi
dump="$dir/serviceops-$stamp.dump"
uploads="$dir/serviceops-uploads-$stamp.tar.gz"
sums="serviceops-$stamp.sha256"
[ -f "$dump" ] && [ -f "$uploads" ] && [ -f "$dir/$sums" ] || { echo "No complete backup '$stamp' in $dir" >&2; exit 1; }

(cd "$dir" && sha256sum -c "$sums")

tables="$(psql "$DATABASE_URL" -At -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
if [ "$tables" != "0" ]; then
  echo "Refusing: the target database already has $tables tables. Restore into an empty database." >&2
  exit 1
fi
if [ -d "$STORAGE_DIR" ] && [ -n "$(ls -A "$STORAGE_DIR" 2>/dev/null)" ]; then
  echo "Refusing: $STORAGE_DIR is not empty." >&2
  exit 1
fi

pg_restore --no-owner --no-privileges --exit-on-error --dbname="$DATABASE_URL" "$dump"
mkdir -p "$STORAGE_DIR"
tar -xzf "$uploads" -C "$STORAGE_DIR"
echo "Restored backup $stamp."
