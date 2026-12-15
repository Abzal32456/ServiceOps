# ServiceOps

Field service management for HVAC and refrigeration companies, built as a portfolio project by one developer.

A dispatcher creates a work order for a customer site (and optionally an asset), assigns a technician, the technician works through a
checklist and takes photos on a phone-sized web page, and the system produces a report the dispatcher sends to the customer as a link.

## Demo

**https://serviceops-demo.fly.dev**: a live deployment on Fly.io (Frankfurt), one machine, Managed PostgreSQL, a volume for the photos.
Self-service sign-up is closed there, so these are the accounts. **They are public demo accounts with public demo data (fictional
company, `.test` e-mails); do not enter real personal or customer information.** The demo is reset from time to time and anything
you create may disappear.

| Role | E-mail | Password |
| --- | --- | --- |
| Admin | `admin@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |
| Dispatcher | `dispatcher@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |
| Technician | `technician@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |

(Organization "Север Климат"; a second one, "Алтын Холод", has the same roles under `@altyn-holod.test`, to see that organizations
do not see each other's data.) Try the loop: sign in as the dispatcher, create a work order and assign the technician; sign in as the
technician (best on a phone), start it, fill the checklist, take photos and complete it; as the dispatcher open the work order and copy
the report link. The first request after a quiet period can take about 10 seconds while the machine wakes up (see
[docs/deploy.md](docs/deploy.md), "Starter credit").

The user interface and the customer report are in Russian; code, comments and documentation are in English. The long-term vision is in
[docs/PLAN.md](docs/PLAN.md) (a reference, not a to-do list); the rules, the current scope and the history are in [CLAUDE.md](CLAUDE.md)
and [docs/PROGRESS.md](docs/PROGRESS.md). A guided tour of the code (in Russian): [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).

## Features (Phase 1)

- **Organizations and users** with three roles: admin, dispatcher, technician (static role-to-permission map, checked in the services).
- **Customers, locations and assets**, with search, pagination and archiving (nothing is deleted); a QR link per asset.
- **Work orders** with numbering (`WO-0001`), priority, a state machine (`new → assigned → in_progress → completed`, cancellable until completed),
  assignment, and "My work orders" for technicians.
- **Checklists** from templates (two seeded: planned maintenance, diagnostics); a snapshot is attached to each work order, answers autosave,
  required items and a minimum number of photos must be done before completion.
- **Photos** taken with the phone camera, compressed in the browser, stored behind an authorized route (never as static files).
- **Customer report** at `/r/<token>`: an immutable snapshot taken at completion, with versions and revocation of the link.
- **Audit log** for work orders, assignments and assets (actor, organization, entity, action, before, after) written in the same transaction as the change.
- **Operations:** closed sign-up in production, login throttling, a per-organization photo quota, security headers with a nonce-based CSP,
  a Docker image, backup/restore scripts, CI.

## Limitations (on purpose)

- Web only: no native mobile app and **no offline mode**. A technician needs a connection to save answers and photos.
- No PDF report yet (the report is an HTML page), no e-mail or SMS sending: the dispatcher copies the link.
- No user-management screens: users are created by the seed, `bootstrap:admin` or the scripts, not in the UI.
- No SLA, inventory, integrations, notifications or AI; no Redis, queues or object storage (photos live on a local volume behind a three-method `Storage` interface).
- Tenant isolation is checked in the application and by tests, not by database row-level security.
- One server instance (photos are on one volume). Backups are scripts you run; see [docs/operations.md](docs/operations.md).
- Everything that depends on real customers (photo counts, reassignment of started jobs, offline need, limits) is a hypothesis marked
  "verify via interviews" in the progress notes.

## Stack

TypeScript (strict) · Next.js 16 App Router (route handlers are the HTTP API) · PostgreSQL 17 · Prisma 7 · Tailwind CSS + shadcn/ui · Zod ·
Vitest against a real Postgres · Docker. Node 26 (Active LTS).

## Run it locally

Requirements: Node >= 22.18 (developed on 26), pnpm 9, Docker.

```powershell
pnpm install
Copy-Item .env.example .env
docker compose up -d
pnpm db:deploy
pnpm dev
```

Open http://localhost:3000. In development self-service sign-up is on, so you can register an organization, or seed two demo organizations:

```powershell
pnpm db:seed
```

Seed passwords are never hardcoded. Set `SEED_PASSWORD` in `.env` (at least 12 characters) to give every seed user that password, or leave it
empty and a random password per user is printed once. Re-running the seed leaves existing users untouched. Demo logins:
`admin@`, `dispatcher@`, `technician@`, `technician2@` + `sever-klimat.test` or `altyn-holod.test`.

`APP_URL` is required: the public origin of the application. QR links and report links are built from it only (never from request headers),
so changing it invalidates printed stickers. In production it must be `https://`.

### Run the production image locally

```powershell
$env:POSTGRES_PASSWORD = "<choose one>"
docker compose -f docker-compose.prod.yml up --build
```

This starts PostgreSQL, applies the migrations in a one-off service, then starts the app on http://localhost:3000 (sign-up is closed there).
Create the first administrator and check the whole loop as described in [docs/operations.md](docs/operations.md) and
[docs/deploy.md](docs/deploy.md) (`node scripts/smoke.mjs <url>`).

## Commands

| Command                                            | What it does                                                                                              |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm dev` / `pnpm build` / `pnpm start`           | Development server / production build / production server                                                |
| `pnpm dev:lan`                                     | Dev server reachable from a phone on the local network (set `DEV_ORIGINS`, see docs/PROGRESS.md, slice 9)  |
| `pnpm typecheck`                                   | `tsc --noEmit`                                                                                            |
| `pnpm lint`                                        | ESLint (including the module-boundary rule) and `prettier --check`                                        |
| `pnpm test`                                        | Vitest against the `serviceops_test` database (migrations applied automatically; about 2 minutes), without the tests that start other processes |
| `pnpm test:integration`                            | The `*.integration.test.ts` files: a real `next dev` server and the ops scripts (about 20 seconds)        |
| `pnpm db:migrate` / `pnpm db:deploy`               | Create and apply a migration in development / apply existing migrations                                   |
| `pnpm db:seed`                                     | Two demo organizations for development (refuses to run in production)                                     |
| `pnpm db:seed:demo`                                | Same data for a public demo; needs `--i-understand-this-creates-demo-accounts` and `SEED_PASSWORD`        |
| `pnpm demo:reset`                                  | Deletes the demo organizations (rows and photos) and creates them again; needs `--i-understand-this-deletes-demo-data` and `SEED_PASSWORD`; touches nothing that is not pure demo data |
| `pnpm bootstrap:admin`                             | First organization and administrator (`BOOTSTRAP_ORGANIZATION`, `BOOTSTRAP_ADMIN_EMAIL`; password generated or from a variable) |

## Configuration

| Variable                 | Meaning                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | PostgreSQL connection string                                                                         |
| `TEST_DATABASE_URL`      | Database for tests; its name must end in `_test`                                                     |
| `APP_URL`                | Public origin (required)                                                                             |
| `STORAGE_DIR`            | Where photos are stored (default `data/uploads`; a persistent volume in production)                  |
| `SIGNUP_ENABLED`         | `true`/`false`; default `true` in development and tests, `false` in production                       |
| `TRUST_PROXY`            | `true` only when every request passes through a proxy that writes the client-address header itself   |
| `CLIENT_IP_HEADER`       | Header with the client address when `TRUST_PROXY=true`: `x-forwarded-for` (default, last entry) or e.g. `fly-client-ip` on Fly.io |
| `SEED_PASSWORD`          | Shared password for seeded users (12+ characters)                                                    |

## Architecture in one minute

- **Modular monolith.** Domain logic lives in `src/modules/<name>/` (`schema.ts` Zod schemas, `service.ts`, `service.test.ts`, `index.ts`).
  React components and route handlers contain no business logic; ESLint stops imports that bypass a module's `index.ts`.
- **Multi-tenancy.** Every business table has `organization_id`; services take an `AuthContext` built from a verified session and filter every
  query by it. Each service has a "two organizations" test.
- **Auth.** Database-backed sessions (random token in an httpOnly cookie, only its SHA-256 stored), scrypt password hashes, an Origin check on every
  mutating request, a login throttle, and a static role-to-permission map in `src/platform/rbac.ts`.
- **Reports.** A snapshot of the facts is taken when a work order is completed; the public page shows only the snapshot, and a link can be revoked.
- Decisions and alternatives: [docs/decisions](docs/decisions). Operations: [docs/operations.md](docs/operations.md), [docs/deploy.md](docs/deploy.md).

## Dependencies (one-line justification each)

| Package                                                                           | Why                                                                                                           |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| next, react, react-dom                                                            | Web framework and UI runtime (chosen stack)                                                                   |
| typescript                                                                        | Strict typing (project rule)                                                                                  |
| tailwindcss, @tailwindcss/postcss, postcss                                        | Styling (chosen stack)                                                                                        |
| @base-ui/react, class-variance-authority, lucide-react                            | Runtime helpers of the shadcn/ui components and their icons                                                   |
| shadcn, tw-animate-css (dev)                                                      | Supply CSS at build time only                                                                                 |
| clsx, tailwind-merge                                                              | `cn()` helper: conditional class names and resolving conflicting Tailwind classes                             |
| prisma, @prisma/client, @prisma/adapter-pg                                        | ORM, migrations and the PostgreSQL driver adapter Prisma 7 requires. The CLI is a production dependency on purpose: migrations run from the production image |
| zod                                                                               | Input/output schemas shared by services, routes and forms                                                     |
| server-only                                                                       | Build-time guard that keeps server code out of client bundles                                                 |
| tsx                                                                               | Runs the TypeScript scripts (`seed`, `bootstrap:admin`, `seed:demo`, `demo:reset`), also inside the production image |
| qrcode                                                                            | Renders the asset QR code as a PNG on the server (a 12-line type declaration lives in `src/types/qrcode.d.ts`) |
| vitest                                                                            | Test runner (chosen stack)                                                                                    |
| eslint, eslint-config-next, prettier                                              | Linting, the module-boundary rule, one formatter                                                              |
