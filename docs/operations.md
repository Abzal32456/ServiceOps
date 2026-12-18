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

- Database: Managed Postgres keeps backups itself; what exactly is below ("What Fly keeps"). For a copy of your own,
  open a proxy and dump: `fly mpg proxy` (connect string from the dashboard) and run `pg_dump` against `localhost`.
- Photos: the volume snapshots below; `fly ssh console` was unreliable for this project (tunnel timeouts), so a tar of the volume
  through it is not something to count on.
- Do a dump by hand weekly for the demo, and always before a migration that drops or rewrites a column.

### What Fly keeps (checked 2026-12-16)

Sources: [Managed Postgres Developer plan](https://docs.fly.io/postgres/developer-plan) (the "Backups" section and the plan table),
[fly mpg restore](https://docs.fly.io/flyctl/mpg-restore), [Manage volume snapshots](https://docs.fly.io/volumes/snapshots).
The pages carry no date; what follows is what they said on the check date, plus what `flyctl` showed for this project's own resources.

| | What the docs say | What this project shows |
| --- | --- | --- |
| Managed Postgres, Developer plan | One full backup per day, kept for 1 day. Restore from a backup only, **no point-in-time restore**. | `fly mpg backup list <cluster> --all` listed two completed full backups (2026-12-15 12:31 UTC and 2026-12-16 05:25 UTC). The plan name is not printed by `fly mpg status`; the cluster was created as `dev-256`, which I take to be the Developer plan (not confirmed in the dashboard). Two backups more than a day apart is more than "kept for 1 day" suggests: do not count on more than the newest one. |
| Managed Postgres, Basic and up | Backups kept for 10 days; restore from a backup or to a point in time. The page does not state the frequency. | Not used here. |
| Restore | `fly mpg restore <cluster> --backup-id <id> [--name <new>]` (or `--pitr-time <RFC3339>` on plans that have it). It creates a **new cluster** (asynchronously, same organization, billed separately) and leaves the source untouched. `fly mpg backup list <cluster>` lists backups (`--all` for older than 24 hours); `fly mpg backup create` takes an on-demand full backup (inferred from the docs' remark that on-demand backups are full only; confirm with `--help`). | After a restore: point `DATABASE_URL` (secret) at the new cluster and redeploy. Not rehearsed on this cluster. |
| Volume `uploads` | A snapshot every day on every volume, kept 5 days by default (configurable 1-60). Stored incrementally. A restore creates a new volume of the same or a larger size: `fly volumes snapshots list <vol>` then `fly volumes create uploads --snapshot-id <id> -s <GB>`. The docs warn that a daily snapshot can miss the latest writes and is not a primary backup. | At the check the volume (20 hours old) listed **no snapshots yet**. |

What was done about it on the check date, at no cost in code or dependencies:

- The `uploads` volume's snapshot retention was raised from the default 5 days to **30** (`fly volumes update <vol> --snapshot-retention 30`;
  it applies to new snapshots) and one snapshot was requested by hand (`fly volumes snapshots create <vol>`).

What stays open (technical debt, not closed here):

- **The database has at most the newest daily backup on the Developer plan, and no point-in-time restore.** A real customer would need a
  Basic (or higher) plan, or a scheduled dump to another place. `scripts/backup.sh` does the dump, but nothing runs it on a schedule for the
  Fly demo (it would need a scheduler and a copy target outside Fly; that is infrastructure, not a one-line fix).
- No restore has been rehearsed on Fly itself (only the script restore in a scratch container, below); the `fly mpg restore` and volume
  restore commands above are from the documentation.
- Secrets (`fly secrets`) cannot be read back: keep a copy of `DATABASE_URL` and the others outside Fly.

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

## User administration

Admins manage people in the app (`/users`): create (the temporary password is shown **once**; if it is lost, reset the user's password),
deactivate and reactivate, change the role, reset a password. A new or reset user must choose their own password at the first sign-in
before anything else opens. At most 50 active users per organization. An admin cannot deactivate or reset themselves and the last active
admin cannot be removed or demoted; a technician with work in progress cannot be deactivated until that work is finished or cancelled.
A forgotten password is reset by another admin. If the **only** admin loses theirs, an operator with shell access to the deployment runs the recovery command
(no e-mail is sent: the product sends no mail). It sets a new temporary password for that one user, prints it **once**, signs the user out everywhere and forces a change
at the next sign-in; it needs the exact e-mail and the exact organization name and refuses an unknown or inactive user, a demo organization and any deployment with `DEMO_MODE` on:

```powershell
# on Fly.io (PowerShell; $fly is the flyctl path, see docs/deploy.md)
& $fly ssh console -a <app> -C "env RESET_EMAIL='anna@example.com' RESET_ORGANIZATION='My Company' ops-script prisma/admin-reset-password.ts"
# if the ssh tunnel times out (it did here): the same through the API, with the machine id from `fly machine list -a <app>`
& $fly machine exec <machine-id> -a <app> --timeout 120 "env RESET_EMAIL='anna@example.com' RESET_ORGANIZATION='My Company' ops-script prisma/admin-reset-password.ts"
# anywhere else, in the checkout or the container with DATABASE_URL set:
#   RESET_EMAIL=anna@example.com RESET_ORGANIZATION='My Company' pnpm admin:reset-password
```

The last line of the output is the password; hand it over in person or through a channel you trust. The audit log records the reset with no actor (`via: operator_command`).
On the public demo the command refuses (`demo_restricted`): `DEMO_MODE` applies to the whole deployment, so a real pilot needs an app of its own. In the demo (`DEMO_MODE`, demo organizations) all of this is refused with
`demo_restricted` (ADR 0008).

## Export of one organization's data

`pnpm org:export` writes everything that belongs to **one** organization into a directory, so that a pilot customer can take their data
away (or you can hand it back at the end of a pilot). It is a command for the operator, not a button in the app. There is no mode without
a filter: both parameters are required, the name must match **exactly** (no fuzzy match; two organizations with one name are refused),
and the directory must be new or empty (nothing is ever mixed into an old export).

```powershell
# on Fly.io: write into the machine, then copy the directory out (PowerShell; $fly is the flyctl path, see docs/deploy.md)
& $fly ssh console -a <app> -C "env ORGANIZATION='My Company' OUT_DIR=/tmp/export ops-script prisma/org-export.ts"
& $fly ssh console -a <app> -C "tar -czf /tmp/export.tgz -C /tmp export"
& $fly ssh sftp get /tmp/export.tgz ./export.tgz -a <app>
# anywhere else, in the checkout or the container with DATABASE_URL (and STORAGE_DIR, if it is not the default) set:
#   ORGANIZATION='My Company' OUT_DIR=./export pnpm org:export
```

What is written:

| File | Content |
| --- | --- |
| `customers.csv`, `locations.csv`, `assets.csv` | the directory, archived records included (`archived_at` says which) |
| `work_orders.csv` | every work order with customer, location, asset, assignee, dates and the completion summary |
| `checklist_results.csv` | one row per checklist item of every work order: the item, its type and unit and the answer |
| `users.csv` | e-mail, name, role, active or not. **No** passwords, hashes or session tokens |
| `audit_log.csv` | the audit log (who, when, what, before and after as JSON; secrets were already redacted when it was written) |
| `photos.csv` and `photos/` | the photo files, named by id, with the work order each belongs to |
| `manifest.json` | format and version, date, organization, record counts, the size and SHA-256 of every file, the photos that were missing |

The files are UTF-8 **with a byte order mark**, `;` is the separator and lines end with CRLF, so Excel in Russia opens them with a double click
(in another locale choose "Data → From text" and the delimiter `;`). Text that would start with `=`, `+`, `-` or `@` gets a leading apostrophe, so that a
customer called `=HYPERLINK(...)` cannot run as a formula in a spreadsheet. **Never written:** passwords and hashes, session tokens, the QR tokens of assets, the tokens of report links.
The customer reports themselves are not exported (they are rebuilt from the work orders); the link of a report is a secret of the organization.

If a photo is listed in the database but missing on the disk, the command still finishes, names the file in the output and in `manifest.missingPhotos`, and exits with code 1:
an export with missing photos is not complete and must not be handed over as if it were. Check afterwards: `manifest.counts` against what the customer expects, and the checksums
(`Get-FileHash -Algorithm SHA256 <file>`) against `manifest.json`. The export reads one consistent snapshot of the database (a repeatable-read transaction), so it can run while the application is in use.
It does not change any data. Hand the directory over through a channel you trust and delete your copy afterwards: the files hold the customer's people and addresses.

## Import of customers, locations and assets

An admin or a dispatcher imports from CSV on the page **Import** (`/import`): pick what to load, download the template (the title row and two example rows), fill it in Excel, save it as CSV
(Excel: "Save as → CSV UTF-8", the older plain "CSV" in Windows-1251 also works), pick the file and press "Check file". The check writes **nothing**: it shows how many rows will be created and how many are skipped as
duplicates, and a table of errors by row, field and reason. Only when there are no errors does the page offer "Load", and a load is **all or nothing**: one transaction, and the audit records of the import are written in it: **one per created row** (`action = import_create`, `entity_type` customer, location or asset, `before` null, `after` with the fields of an ordinary creation and
the `importId`; skipped duplicates have none) and **one summary record** (`entity_type = import`, `entity_id` = the `importId`: kind, rows, created, skipped; no names or other content). The rows of one import:
`SELECT entity_type, entity_id FROM audit_log WHERE after->>'importId' = '<id>'` ([ADR 0010](decisions/0010-csv-import-and-its-audit.md)).

| What | Rule |
| --- | --- |
| Order | customers first; locations name their customer ("Клиент"); assets name customer and location ("Клиент", "Объект"). A name is matched without regard to case and extra spaces, and only among the organization's own records. An unknown, archived or ambiguous name is a row error |
| Duplicates (skipped, listed, not errors) | a customer by normalized name (archived ones too); a location by customer + name; an asset by location + serial number, an asset without a serial number is always new. A repeat inside the file counts as a duplicate too |
| Encoding and delimiter | detected: UTF-8 with or without BOM, Windows-1251; `;` or `,`. Anything else (UTF-16, DOS 866, binary) is refused with an explicit message instead of being guessed |
| Limits (constants in `src/modules/imports/schema.ts`) | 1 MB, 1000 rows (blank lines do not count), 20 loads per organization in any 24 hours (checks do not count); the response lists at most 200 errors, the total is exact |
| Dates and categories | the date as `15.03.2022` or `2022-03-15`, not in the future; the category as the label from the app or `refrigeration`, `hvac`, `other` |
| Who | admin and dispatcher; a technician gets 403 and no menu entry |
| Demo | in `DEMO_MODE` and in demo organizations the check works and the load is refused (`403 demo_restricted`) |

A value that starts with an apostrophe in front of `=`, `+`, `-` or `@` (what the export writes so that a spreadsheet does not run it as a formula) is read back without the apostrophe.
Assets loaded this way get their QR tokens like any other (the token is never written to the audit log). If a load goes wrong halfway the database rolls the whole thing back; nothing is left to clean up.
Undoing a finished import is not built: the rows are ordinary customers, locations and assets, which are archived one by one in the app (hypothesis: that is enough; verify via interviews).

## Leads: requests for the pilot

The landing page (`/`) has a form; its requests are rows of the global `lead` table (ADR 0009). There is no screen for them: the operator reads and deletes them inside the deployment.
The output contains personal data (name, company, phone, comment): do not paste it into chats or tickets.

```powershell
# list, newest first; rows older than 12 months are marked for deletion
& $fly machine exec <machine-id> -a <app> --timeout 120 "ops-script prisma/leads-list.ts"
# delete ONE request by its id (printed by the list); there is no "delete all"; this is how a person's data is removed on their request
& $fly machine exec <machine-id> -a <app> --timeout 120 "ops-script prisma/leads-delete.ts <id>"
# anywhere else, in the checkout or the container with DATABASE_URL set:
#   pnpm leads:list
#   pnpm leads:delete <id>        (or LEAD_ID=<id> pnpm leads:delete)
```

(`fly ssh console -C "..."` works the same when the tunnel answers.) Retention is **12 months by default** (a stated assumption, shown on `/privacy`): look at the list about once a month and delete what is older, and anything somebody asked to be removed.
At most 500 requests are kept: when the table is full the form answers 429 `leads_full` and writes nothing, so a full table means "delete the old ones", not "the form is broken".
Limits of the form: 3 requests per client address per hour, a honeypot field, an Origin check; no cookies, no analytics.

## Funnel: visits, requests, conversion

The landing page counts its visits anonymously and the requests carry the label of the link they came through (`/?src=wa1`; letters, digits and hyphens, at most 20 characters; anything else is ignored).
`pnpm funnel` prints, per day (UTC) and label, the visits, the requests and the conversion (requests / visits), then the totals per label. It only reads (two SELECTs) and takes no parameters:

```powershell
& $fly machine exec <machine-id> -a <app> --timeout 120 "ops-script prisma/funnel.ts"
# anywhere else, in the checkout or the container with DATABASE_URL set:  pnpm funnel
```

What is counted, exactly: one count per render of `/` for somebody who is not signed in, added to the row (day, label) of table `landing_visit` by one atomic UPSERT. Nothing else is stored: no address, no user agent, no cookie, no identifier; nothing leaves the server.
**Not counted:** a User-Agent containing `bot`, `crawler`, `spider`, `preview`, `facebookexternalhit`, `whatsapp` or `telegrambot` (the list is `BOT_USER_AGENT_MARKERS` in `src/modules/leads/visits.ts`, covered by a test), and prefetch requests (`Sec-Purpose`, `Purpose`, `X-Purpose`, `X-Moz` or `Next-Router-Prefetch` saying so).
A day holds at most 50 different labels: the rest are counted under `other`, so invented labels cannot grow the table. A failing counter never breaks the page. The numbers are **indicative**: a reload counts again, your own visits count too, and a script that does not announce itself is counted.
A request made without a label (the visitor opened `/privacy` and came back, or came without a link) counts under `(none)`.

## Updating the application

1. Take a backup. 2. `fly deploy` (the release command applies the migrations first; a failing migration stops the release and the
old version keeps running; an unreachable database is retried with pauses first, ADR 0007). 3. `node scripts/smoke.mjs https://<app>.fly.dev` with `SMOKE_PASSWORD` (needs the demo accounts).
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
| `LANDING_WHATSAPP`, `LANDING_TELEGRAM`, `LANDING_EMAIL` | contacts on the landing page and `/privacy`: a phone (`+7...`), a username (with or without `@`), an e-mail. Each is optional and ignored when empty or malformed; nothing is shown for an empty one. Set with `fly secrets set` (they are personal data of the owner, so they are not in `fly.toml` or the repository) |
| `BOOTSTRAP_*`, `SEED_PASSWORD`             | only for the one-off commands; never stored                                             |

## Logs

Application errors go to stdout/stderr (`fly logs`). The health check is `/api/health` (200 when the database answers, 503 otherwise).
There is no metrics or alerting stack: out of Phase 1 scope.
