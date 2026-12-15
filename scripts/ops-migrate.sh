#!/bin/sh
# Applies the database migrations of this image (the release command on Fly, the migrate service in compose).
cd /opt/ops && exec node node_modules/prisma/build/index.js migrate deploy
