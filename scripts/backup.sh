#!/bin/sh
# Backs up everything the application keeps: the PostgreSQL database and the uploaded photos.
#
#   DATABASE_URL=postgresql://... STORAGE_DIR=/data/uploads BACKUP_DIR=/backups sh scripts/backup.sh
#
# Writes into BACKUP_DIR, with one timestamp for the pair:
#   serviceops-<stamp>.dump        pg_dump custom format (compressed; restore with pg_restore)
#   serviceops-uploads-<stamp>.tar.gz
#   serviceops-<stamp>.sha256      checksums of both files
# Needs pg_dump (the same major version as the server or newer), tar and sha256sum. KEEP=<n> (default 14) keeps the n newest
# pairs and removes older ones. Run it from cron, a scheduled job or by hand; docs/operations.md explains where to store the result.
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${STORAGE_DIR:?STORAGE_DIR is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
KEEP="${KEEP:-14}"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
dump="$BACKUP_DIR/serviceops-$stamp.dump"
uploads="$BACKUP_DIR/serviceops-uploads-$stamp.tar.gz"
sums="$BACKUP_DIR/serviceops-$stamp.sha256"

# The database first, then the files: a photo that appears between the two is only an extra file, while the other order could
# leave a database row without its file.
pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$DATABASE_URL"
if [ -d "$STORAGE_DIR" ]; then
  tar -czf "$uploads" -C "$STORAGE_DIR" .
else
  echo "STORAGE_DIR $STORAGE_DIR does not exist: backing up an empty uploads archive" >&2
  empty="$(mktemp -d)"
  tar -czf "$uploads" -C "$empty" .
  rmdir "$empty"
fi
(cd "$BACKUP_DIR" && sha256sum "$(basename "$dump")" "$(basename "$uploads")" > "$(basename "$sums")")

# Retention: keep the newest $KEEP dumps (the stamp sorts by time) and the files that belong to them.
count=0
for old in $(ls -1 "$BACKUP_DIR"/serviceops-2*.dump | sort -r); do
  count=$((count + 1))
  if [ "$count" -gt "$KEEP" ]; then
    oldstamp="$(basename "$old" .dump)"; oldstamp="${oldstamp#serviceops-}"
    rm -f "$old" "$BACKUP_DIR/serviceops-uploads-$oldstamp.tar.gz" "$BACKUP_DIR/serviceops-$oldstamp.sha256"
  fi
done

echo "Backup written: $dump ($(wc -c < "$dump") bytes), $uploads ($(wc -c < "$uploads") bytes)"
