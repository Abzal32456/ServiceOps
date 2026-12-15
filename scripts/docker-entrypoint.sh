#!/bin/sh
# Starts as root only to give the uploads volume to the app user (a freshly attached volume belongs to root), then runs
# the command as that user. If the container was started as a non-root user already, it just runs the command.
set -eu
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${STORAGE_DIR:-/data/uploads}"
  chown -R app:app "${STORAGE_DIR:-/data/uploads}"
  exec su-exec app "$@"
fi
exec "$@"
