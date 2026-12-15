# Operations

What to protect, how to back it up, how to restore it and how to prove that the restore works.

## What the application keeps

| What                      | Where                                    | Lost if…                                  |
| ------------------------- | ---------------------------------------- | ----------------------------------------- |
| All business data         | PostgreSQL                               | the database is lost                      |
| Photos (files)            | `STORAGE_DIR` (`/data/uploads`, a volume) | the volume is lost                        |
| Report links, sessions    | PostgreSQL                               | (they are in the database)                |
| Secrets and configuration | the platform's secrets (`fly secrets`)    | not recoverable from a backup: keep a copy |

The database and the photos must be backed up **together**: a work order row points to a photo file by its key. Back up the
database first, then the files (the script does): a file newer than the dump is only an unreferenced extra file; the other order
could leave a row without its file. Do **not** put `.env` or the `DATABASE_URL` into a backup.

Photos are never in the database and never served as static files; only an authenticated route (or a valid report link) reads them.

## Back up

`scripts/backup.sh` needs `pg_dump` (version of the server or newer), `tar` and `sha256sum`:

```sh
DATABASE_URL=postgresql://... STORAGE_DIR=/data/uploads BACKUP_DIR=/backups KEEP=14 sh scripts/backup.sh
```

It writes `serviceops-<stamp>.dump`, `serviceops-uploads-<stamp>.tar.gz` and `serviceops-<stamp>.sha256`, and removes pairs beyond `KEEP`.

**Where it runs.** On a VPS or a laptop: cron (`0 3 * * *`), the target directory then copied off the machine (another disk, object storage,
the owner's computer). The backup that sits on the same disk as the data is not a backup.

**On Fly.io** the database and the volume are not on your machine, so:

- Database: Managed Postgres keeps daily backups itself (check the plan's retention in the dashboard). For a copy of your own,
  open a proxy and dump: `fly mpg proxy` (connect string from the dashboard) and run `pg_dump` against `localhost`.
- Photos: `fly ssh console -C "tar -czf - -C /data/uploads ." > uploads-$(date +%F).tar.gz` (from a POSIX shell), and
  `fly volumes snapshots list` shows the volume snapshots Fly takes daily (retention: see the volumes docs). Snapshots restore into a
  new volume: `fly volumes create uploads --snapshot-id <id>`.
- Do this by hand weekly for the demo, and always before a migration that drops or rewrites a column.

## Restore

Into an **empty** database and an **empty** uploads directory (the script refuses anything else; restoring over live data is a person's decision):

```sh
# 1. a new empty database (on Fly: a new Managed Postgres cluster or `CREATE DATABASE`)
# 2. restore
DATABASE_URL=postgresql://.../new_db STORAGE_DIR=/data/uploads sh scripts/restore.sh /backups [<stamp>]
# 3. point the application at it (secret DATABASE_URL), redeploy, run the migrations command (a no-op for a current dump)
```

The checksums are verified first; a damaged file stops the restore.

## Verify that the backup works

A backup nobody restored is a hope. `scripts/verify-restore.sh` restores the newest backup into a scratch database and directory and
compares row counts and the number and size of the files with the live system. Run it after changing the schema or the storage,
and at least once a month:

```sh
DATABASE_URL=<live> SCRATCH_DATABASE_URL=<empty scratch db on the same server> STORAGE_DIR=<live uploads> BACKUP_DIR=/backups sh scripts/verify-restore.sh
```

### Result of the restore performed on 2026-12-15

Run against the production image started with `docker-compose.prod.yml` (PostgreSQL 17 + the uploads volume), after the smoke test
had created data. Backup and restore ran in a `postgres:17-alpine` container on the same network.

- Backup: dump 44 477 bytes, uploads archive 317 bytes, checksums written.
- Restore into the empty database `restore_check` and an empty directory: checksums OK.
- Comparison live | restored: `organization 3|3`, `user 9|9`, `customer 3|3`, `work_order 3|3`, `audit_log 13|13`,
  `attachment 2|2`, uploaded files `2|2`, uploaded bytes `268|268`. Verdict: OK.
- A second restore into the same (now non-empty) database was refused ("the target database already has 14 tables").
- A dump with one extra byte was rejected by the checksum check; with `KEEP=1` after two runs only the newest pair remained.
- Not tested: restore on Fly.io itself (no account yet), and starting the application on the restored database (the counts and the
  files match, and the application only reads them).

## Updating the application

1. Take a backup. 2. `fly deploy` (the release command applies the migrations first; a failing migration stops the release and the
old version keeps running). 3. `node scripts/smoke.mjs https://<app>.fly.dev` with `SMOKE_PASSWORD` (needs the demo accounts).
Migrations are written to be applied before the new code runs, so a rollback of the code is `fly deploy --image <previous image>`
as long as the migration was additive (adds, does not drop).

## Demo data: reset

The deployed demo is for people to play with; reset it after a review or a showing. `demo:reset` deletes the demo organizations
("Север Климат", "Алтын Холод") with all their rows (including their audit records) and photo files, and creates them again with the
shared demo password, and then builds the **demo world** again (5 customers, 12 sites, 24 assets, 20 work orders in every status with
checklists, 15 generated photos, one revoked and one reissued report; ADR 0006), so the demo looks the same after every reset:

```sh
# on Fly.io
fly ssh console -a <app> -C "env SEED_PASSWORD=<demo password> ops-script prisma/demo-reset.ts --i-understand-this-deletes-demo-data"
# anywhere else: pnpm demo:reset --i-understand-this-deletes-demo-data   (needs DATABASE_URL, STORAGE_DIR and SEED_PASSWORD)
```

Safeguards: the flag, a password of 12+ characters, and the identity check: only an organization with a demo name whose users are
exactly the seed's users is touched; any other user in it, or any organization that merely has a demo name, makes the command
refuse before anything is deleted. It does not unlock `pnpm db:seed` in production. Run on the live demo on 2026-12-15 (after
the smoke test): deleted 20 rows and 1 photo file of one organization and 7 rows of the other, the volume was empty afterwards and the
smoke test passed again; after slice 12 the same command builds the world (about a minute, 225 rows and 15 photo files are deleted on the next reset). Users who are not demo users are never deleted: do not put a real person into a demo organization.

## Headers and HTTPS

TLS and HSTS belong to the platform: Fly terminates TLS and, with `force_https = true`, redirects http to https and sends
`Strict-Transport-Security`. The application sets the other headers itself (CSP with a nonce, `nosniff`, `Referrer-Policy`,
`X-Frame-Options`, `Permissions-Policy`) and marks the session cookie `Secure` in production. Behind another proxy (a VPS with nginx or
Caddy) add HSTS there, and set `TRUST_PROXY=true` only if that proxy appends the client address to `X-Forwarded-For`.

## Environment variables

| Variable                                   | Meaning                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `DATABASE_URL`                             | PostgreSQL connection string (a secret)                                                 |
| `APP_URL`                                  | public https origin; QR stickers and report links are built from it, changing it breaks printed stickers |
| `STORAGE_DIR`                              | uploads directory (`/data/uploads` in the image; must be a persistent volume)           |
| `SIGNUP_ENABLED`                           | `true`/`false`; default false in production                                             |
| `TRUST_PROXY`                              | `true` only when every request passes through a proxy that writes the client address header itself |
| `CLIENT_IP_HEADER`                         | which header carries it: default `x-forwarded-for` (last entry); `fly-client-ip` on Fly.io |
| `DEMO_MODE`, `DEMO_PASSWORD`               | demo deployment only, default off: login buttons that fill in the public demo password, a banner and the tour; `true` without a 12+ character password refuses to start |
| `BOOTSTRAP_*`, `SEED_PASSWORD`             | only for the one-off commands; never stored                                             |

## Logs

Application errors go to stdout/stderr (`fly logs`). The health check is `/api/health` (200 when the database answers, 503 otherwise).
There is no metrics or alerting stack: out of Phase 1 scope.
