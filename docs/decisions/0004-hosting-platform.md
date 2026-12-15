# ADR 0004: Hosting platform for the live demo: Fly.io (one Machine + volume + Managed Postgres)

Status: accepted (2026-12-15). Prices and facts were read from the official pages on 2026-12-15 and **must be re-checked
before paying**: none of the pages showed a "last updated" date, so treat the numbers as indicative.

## Context

The live demo (decision point after slice 8) needs: a Next.js server in a Docker image, PostgreSQL, and a **persistent disk** for
`STORAGE_DIR` (customer photos), at the lowest cost and with the least operations work for one developer. The app is
single-instance by design: `LocalDiskStorage` writes to a local directory, so exactly one app process may mount the volume.

## Options compared

| | Fly.io | Railway | Render | Hetzner VPS (Compose + Caddy) |
|---|---|---|---|---|
| Persistent volume | yes, $0.15/GB-month, one Machine per volume | yes, $0.15/GB-month; 500 MB cap on Trial/Free, 5 GB on Hobby ($5/month) | paid services only, $0.25/GB-month | the VPS disk (20-40 GB included) |
| Postgres | Managed Postgres "Developer" $4/month (backups, pauses when idle); unmanaged Fly Postgres is archived | template, usage-billed; volume attachment not confirmed | free tier expires after 30 days and has no backups; paid from $6/month | self-run in the same Compose file |
| App | shared-cpu-1x 512 MB ~$3.69/month (256 MB $2.19 is too small for Next.js) | usage: about $10/GB-month RAM + $20/vCPU-month | $7/month | included |
| Migrations before a release | `release_command` (temporary Machine, new image, blocks the deploy on failure) | pre-deploy command | pre-deploy command | manual / compose |
| Idle behaviour | Machine can auto-stop (pays only for the rootfs) | free plan sleeps services | free web service sleeps | always on |
| Rough total for this app | **about $7-9/month** (about $5 of it can be covered by the monthly credit once a card is added) | about $10-15/month, and the card-less plans cannot hold photos | about $13/month | about EUR 5.5-10/month, all maintenance is mine |
| Card needed | yes for anything beyond the $1 starter credit (the docs contradict each other here) | no for Trial (30 days, $5 once), yes for Hobby | yes | yes |

Koyeb was dropped: no free compute, volumes are "testing only" preview.

## Decision: Fly.io

- It is the only option that covers all three needs at once with first-class features: a real volume, a managed Postgres with
  backups, and a `release_command` that runs `prisma migrate deploy` on a throwaway Machine with the new image before traffic moves
  (a failed migration stops the deploy). The Dockerfile has one image for both, so there is nothing extra to wire.
- Cost: one 512 MB Machine, a 3 GB volume (about $0.45/month) and the $4/month Developer database; with auto-stop the Machine bills
  only while it serves requests. Roughly the price of a coffee a month, which suits a portfolio demo.
- Railway ties volumes to its paid plan and the Trial credit expires after 30 days (volumes of expired trials are deleted after another
  30 days): a demo that disappears is the wrong failure mode. Render's cheapest persistent-disk setup costs more and its free
  database expires. A VPS is the cheapest per resource, but patching, TLS, the firewall and backups would all be mine for a project whose
  point is the application, not operations.

## Consequences and trade-offs

- **One Machine only.** A volume attaches to one Machine, so `fly.toml` pins one Machine and there is no zero-downtime deploy (the
  Machine is replaced; with `auto_stop` the first request after idle also pays a cold start of a few seconds). Both are fine for a demo
  and written down in docs/deploy.md. Scaling out means replacing `LocalDiskStorage` with an S3-compatible `Storage` (three methods).
- **Postgres pauses when idle** on the Developer plan; the first request after a pause is slower. Acceptable for a demo; the app
  retries nothing, so a long pause can show one failed request (see the health check grace period in `fly.toml`).
- **A card is required** (the account is the user's, so this step cannot be automated). Set a spending alert.
- **Backups are ours too.** Managed Postgres keeps daily backups and the volume has daily snapshots (5 days by default), but the docs say
  snapshots are not a primary backup: docs/operations.md describes the script that dumps the database and copies the uploads.
- **Region:** pick one close to the users (Frankfurt `fra` for Kazakhstan-based demo viewers is a reasonable default); the multiplier of
  other regions is higher than Ashburn's.
- The app image stays portable (plain Docker, env configuration, `Storage` and `DATABASE_URL`), so moving to a VPS with the same
  `Dockerfile` and `docker-compose.prod.yml` is a half-day job if the pricing changes.
- **Node version for the image:** Node 26 is an Active LTS line as of 2026-10-28 (maintenance from 2027-10-20, end of life 2029-04-30), the
  same line the project is developed on, so the image pins `node:26-alpine`. (The earlier instruction to avoid "Node 26" assumed it was
  still a Current release; it no longer is.) Node 24 and 22 are in Maintenance LTS and would also work.
