# Deploy to Fly.io

Commands in order, for the first deployment. The platform choice, prices and trade-offs are in
[ADR 0004](decisions/0004-hosting-platform.md); the numbers there were checked on 2026-12-15, check them again before paying.

**Status: prepared, not executed.** `fly.toml` and the image were verified locally (the production image runs against PostgreSQL with
the migrations command, health check, bootstrap script and `scripts/smoke.mjs` all passing), but no Fly.io account exists yet,
so these commands have not been run against Fly. Expect to fix small details on the first run, and then fix this file.

You need: a Fly.io account with a payment card (Managed Postgres and volumes are paid; the Developer plan is about $4 a month,
the machine about $3.7, the 3 GB volume about $0.45), and `flyctl` installed.

```powershell
# 0. Install the CLI and sign in (a browser window opens)
winget install Fly-io.flyctl      # or: iwr https://fly.io/install.ps1 -useb | iex
fly auth login
```

Set a spending alert in the Fly.io dashboard (Billing) before anything else.

## 1. Pick the app name

The name is global. Edit `app = "serviceops-demo"` in `fly.toml` to something unique, e.g. `serviceops-<yourname>`, and use it below as `<app>`.

```powershell
fly apps create <app>
```

## 2. Database (Managed Postgres)

```powershell
fly mpg create --name <app>-db --region fra
fly mpg list                               # note the cluster id
fly mpg attach <cluster-id> --app <app>    # sets the DATABASE_URL secret
```

If `fly mpg create` asks for a plan, choose the cheapest (Developer). Plans with PgBouncer give a pooled URL; Prisma's `migrate
deploy` takes an advisory lock and needs the **direct** URL, so on such a plan put the direct URL in the secret instead:
`fly secrets set DATABASE_URL="<direct connection string from the dashboard>" --app <app>`.

## 3. Volume for the photos

One machine, one volume, same region as the app (the name must match `[[mounts]]` in `fly.toml`):

```powershell
fly volumes create uploads --size 3 --region fra --app <app>
```

## 4. Secrets and variables

`APP_URL` must be the final public https address; QR stickers and report links are built from it. With the default hostname:

```powershell
fly secrets set APP_URL="https://<app>.fly.dev" --app <app>
```

`TRUST_PROXY=true`, `SIGNUP_ENABLED=false`, `STORAGE_DIR` and `PORT` are already in `fly.toml`.

## 5. Deploy

```powershell
fly deploy --app <app>
```

The release command (`prisma migrate deploy`) runs first on a temporary machine; if it fails, nothing is switched and the output says
why. Then `fly status --app <app>` and `fly logs --app <app>` should show one healthy machine.

## 6. First administrator

Self-service sign-up is closed (`/signup` is a 404). Create the organization and its administrator on the machine; the password is
generated and printed once, so copy it into your password manager:

```powershell
fly ssh console --app <app> -C "env BOOTSTRAP_ORGANIZATION='My Company' BOOTSTRAP_ADMIN_EMAIL='you@example.com' node node_modules/tsx/dist/cli.mjs prisma/bootstrap-admin.ts"
```

(To choose the password yourself, add `BOOTSTRAP_ADMIN_PASSWORD='...'` of at least 12 characters; do not keep it in a script.)

## 7. Demo data for the portfolio (optional)

Demo organizations with dispatchers and technicians, with one shared password you choose (never stored, never printed):

```powershell
fly ssh console --app <app> -C "env SEED_PASSWORD='<a password of at least 12 characters>' node node_modules/tsx/dist/cli.mjs prisma/seed-demo.ts --i-understand-this-creates-demo-accounts"
```

The demo accounts are listed in the command's output (e-mails like `dispatcher@sever-klimat.test`). Anyone you give the password can
write into the demo, so give it out deliberately and change it (or delete the users) after the review.

## 8. Check the live system

```powershell
$env:SMOKE_PASSWORD = "<the demo password>"
node scripts/smoke.mjs https://<app>.fly.dev
```

It goes through the whole loop over HTTP (login, work order, assign, start, photo, complete, public report with the photo) and
checks the cookie flags, CSP and the closed sign-up. Then **on a phone**: open the address, sign in as a technician, start a
work order, take a photo with the camera, complete it, open the report link from the dispatcher's page. (The smoke test cannot
check the camera: this is the one check only a person with a phone can do.)

## Afterwards

- Back up before the first real use and test the restore ([operations.md](operations.md)).
- Routine deploy: `fly deploy --app <app>`.
- The machine stops when idle and starts on the next request (a few seconds of delay); to keep it running set `min_machines_running = 1` in `fly.toml`.
- Put the live address in the README ("Demo") once the smoke test has passed.
- Running on your own server instead: [ADR 0004](decisions/0004-hosting-platform.md) says how little is Fly-specific; `docker-compose.prod.yml` is the starting point.
