# Deploy to Fly.io

The commands below are the ones that were actually run for the live demo (2026-12-15), in order, with the flags that worked.
Platform choice, prices and trade-offs: [ADR 0004](decisions/0004-hosting-platform.md) and
[ADR 0005](decisions/0005-production-readiness.md). Re-check prices before paying.

You need: a Fly.io account and `flyctl`. A new account starts on the Free plan with $1 of starter credit and **no card**; the
limits of that credit are listed at the end ("Starter credit").

## 0. Install the CLI and sign in

```powershell
iwr https://fly.io/install.ps1 -useb | iex          # Windows PowerShell 5.1 is enough; no pwsh needed
$fly = "$env:USERPROFILE\.fly\bin\fly.exe"          # a shell that was open before the install does not have `fly` on its PATH
& $fly auth login
```

`auth login` prints a URL and waits (15 minutes): open it in a browser on the same machine and approve. If the approval page shows
a code instead (or the command reports "Login expired"), finish with `& $fly auth login --code <code>`.

The personal organization has the slug `personal` (`fly orgs list`); the long id such as `168-9e06…` is the same organization.
Check that the right account is logged in with `& $fly auth whoami` before adding a card.

## 1. App, database, volume, secrets

Replace `serviceops-demo` with a unique name (also in `fly.toml`, `app = "…"`).

```powershell
& $fly apps create serviceops-demo --org personal
& $fly mpg create --plan developer --name serviceops-demo-db --region fra --org personal     # prints the cluster id
& $fly mpg attach <cluster-id> -a serviceops-demo                                           # sets the DATABASE_URL secret
& $fly volumes create uploads --size 3 --region fra -a serviceops-demo --yes
& $fly secrets set APP_URL=https://serviceops-demo.fly.dev -a serviceops-demo --stage
```

`mpg create` prints the connection string once; do not paste it anywhere (the app already has it as a secret). The Developer plan
has no connection pooler, so `DATABASE_URL` is the direct URL that `prisma migrate deploy` needs. On a plan with PgBouncer put the
direct URL into the secret yourself.

## 2. Deploy

```powershell
& $fly deploy -a serviceops-demo --ha=false --yes
```

`--ha=false` creates one machine (a volume belongs to one machine, and starter credit allows three machines in total, counting
the temporary release and builder machines). The release command (`/usr/local/bin/ops-migrate`, `prisma migrate deploy`) runs first on
a temporary machine from the new image; if it fails nothing is switched. Measured on 2026-12-15: about 2.5 minutes, image 143 MB
compressed (Fly's number; 792 MB unpacked locally). For the demo the app also needs `DEMO_MODE = "true"` (already in `fly.toml`) and the
public demo password as a secret, before the deploy: `& $fly secrets set DEMO_PASSWORD=<demo password> -a serviceops-demo --stage`
(`DEMO_MODE=true` without it makes the app refuse to start, on purpose). Then `& $fly status -a serviceops-demo` and
`curl https://serviceops-demo.fly.dev/api/health`.

## 3. Demo data (public demo accounts)

The image has two helpers, `ops-script` (runs a TypeScript script of the repository) and `ops-migrate`. Demo organizations with
one shared password, which is public by design (it goes into the README), at least 12 characters, not stored anywhere by the app:

```powershell
& $fly ssh console -a serviceops-demo -C "env SEED_PASSWORD=<password> ops-script prisma/seed-demo.ts --i-understand-this-creates-demo-accounts"
```

`seed-demo` and `demo:reset` also build the whole demo world (customers, sites, equipment, 20 work orders with checklists, photos and reports,
ADR 0006); `seed-demo` only for an organization that has no customers yet, `demo:reset` always from scratch. If `fly ssh console` times out
("tunnel unavailable", seen on 2026-12-15), the same command works through the API with
`& $fly machine exec <machine-id> -a serviceops-demo --timeout 240 "env SEED_PASSWORD=<password> ops-script prisma/demo-reset.ts --i-understand-this-deletes-demo-data"`.
If the machine is stopped, `fly ssh console` refuses: `& $fly machine start <machine-id> -a serviceops-demo`
(`& $fly machine list -a serviceops-demo`) and retry. For a **real** organization instead of the demo accounts:

```powershell
& $fly ssh console -a serviceops-demo -C "env BOOTSTRAP_ORGANIZATION='My Company' BOOTSTRAP_ADMIN_EMAIL='you@example.com' ops-script prisma/bootstrap-admin.ts"
```

(generated password printed once; add `BOOTSTRAP_ADMIN_PASSWORD` of 12+ characters to choose it.) Do not mix: `bootstrap:admin`
refuses to run once any user exists, and `demo:reset` refuses to touch an organization that is not pure demo data.

## 4. Check the live system

```powershell
$env:SMOKE_PASSWORD = "<the demo password>"
node scripts/smoke.mjs https://serviceops-demo.fly.dev
```

It goes through the whole loop over HTTP (login, work order, assign, start, photo, complete, public report with the photo) and checks the
cookie flags, the CSP and the closed sign-up. It leaves one customer, one work order and one photo in the demo: run
`demo:reset` afterwards (see [operations.md](operations.md)). Then, **on a phone**: open the address, sign in as a technician, start a work order, take
a photo with the camera, complete it, open the report link from the dispatcher's page (the smoke test cannot test a camera).

## 5. Routine

- Deploy a new version: `& $fly deploy -a serviceops-demo --ha=false --yes`.
- Reset the demo after people have played with it: `demo:reset` ([operations.md](operations.md)).
- Logs: `& $fly logs -a serviceops-demo`. Backups and restore: [operations.md](operations.md).

## Starter credit (no card)

While the organization runs on starter credit Fly applies these limits, whatever `fly.toml` says:

- every machine is **stopped 5 minutes after it starts** and starts again on the next request (the first request after a pause takes
  about 10 seconds: observed 9.6 s); `min_machines_running = 1` in `fly.toml` therefore has no effect until a card is added;
- at most 3 machines in the organization, counting stopped ones, the temporary release machine and a builder left from a build.

Adding a card (Billing in the dashboard; set a spending alert at the same time) lifts both. The demo then stays running, which is what
`min_machines_running = 1` asks for (about $3.7 a month for the machine, ADR 0005).
