# ServiceOps

Field service management for HVAC and refrigeration companies, built as a portfolio project by one developer.

A dispatcher creates a work order for a customer site (and optionally an asset), assigns a technician, the technician works through a
checklist and takes photos on a phone-sized web page, and the system produces a report the dispatcher sends to the customer as a link.

## Status

**Phase 1 is complete (v1.0.0). Phase 2 is driven by pilot feedback:** the code changes from here only for bugs and for what real users' data asks for.
What happened, stage by stage: [CHANGELOG.md](CHANGELOG.md). What is deliberately not built, and what each item waits for: "Phase 2 backlog" in [docs/PROGRESS.md](docs/PROGRESS.md).

## Demo

**https://serviceops-demo.fly.dev**: a live deployment on Fly.io (Frankfurt), one machine, Managed PostgreSQL, a volume for the photos.
The home page is a landing page (in Russian) that explains the product and takes requests for a free 30-day pilot; **"Посмотреть демо"** leads to the login page, which has three buttons (**dispatcher / technician / administrator**) that fill in the form; press "Войти". The first request after
a quiet period can take about 10 seconds while the machine wakes up (see [docs/deploy.md](docs/deploy.md), "Starter credit").

The demo is a lived-in fictional world: 5 customers, 12 sites, 24 pieces of equipment and 20 work orders in every status, with
checklists, photos and customer reports. **Everything is fictional (`.test` e-mails, invented companies and phone numbers) and public; do not
enter real personal or customer information.** It is reset from time to time and anything you create may disappear.

| Role | E-mail | Password |
| --- | --- | --- |
| Admin | `admin@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |
| Dispatcher | `dispatcher@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |
| Technician | `technician@sever-klimat.test` | `ytAgPsQjmdysGWvuDc2R` |

(Organization "Север Климат"; a second one, "Алтын Холод", has the same roles under `@altyn-holod.test`, to see that organizations
do not see each other's data.) The two-minute tour: as the dispatcher open a new work order and assign the technician; sign in as the
technician (best on a phone), start it, fill the checklist, take photos and complete it; as the dispatcher open the work order and copy
the report link; open any asset to see its QR code and service history. The dashboard repeats this in four lines.

The user interface and the customer report are in Russian; code, comments and documentation are in English. The long-term vision is in
[docs/PLAN.md](docs/PLAN.md) (a reference, not a to-do list); the rules, the current scope and the history are in [CLAUDE.md](CLAUDE.md)
and [docs/PROGRESS.md](docs/PROGRESS.md). A guided tour of the code (in Russian): [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).

## Screenshots

All taken on the live demo data.

| | |
| --- | --- |
| ![Dashboard with the demo tour and work orders by status](docs/images/01-dashboard.jpg) | ![The work order list with status and priority filters](docs/images/02-work-orders.jpg) |
| **Dashboard** (dispatcher): the tour and counts by status | **Work orders**: search, filters, status and priority |
| ![A completed work order](docs/images/03-work-order.jpg) | ![The checklist answers and photos of a completed work order](docs/images/04-checklist-photos.jpg) |
| **Work order card**: who, where, which asset, when | **Checklist and photos** attached to the work order |
| ![The customer report](docs/images/05-customer-report.jpg) | ![An asset page with its QR code and history](docs/images/06-asset-qr.jpg) |
| **Customer report** at `/r/<token>`, no sign-in needed | **Asset page**: QR sticker and service history |
| ![The technician's list at 375 px](docs/images/07-technician-mobile.jpg) | ![The checklist on a phone, 375 px](docs/images/08-checklist-mobile.jpg) |
| **Technician, 375 px**: "My work orders" | **Checklist on a phone**: big buttons, answers autosave |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    D[Dispatcher / admin] --- T[Technician, phone]
    C[Customer: report link]
  end
  Browser -->|HTTPS| P[proxy.ts: CSP with nonce]
  P --> R[App Router pages and route handlers<br/>apiRoute: Origin check, error mapping]
  R --> S[Domain services<br/>src/modules/*: rules, state machine, audit]
  S --> DB[(PostgreSQL<br/>every row has organization_id)]
  S --> ST[Storage interface<br/>photos on a volume]
  S -.->|same transaction| A[(audit_log)]
```

Pages and routes contain no business logic: they parse input with Zod and call a service; a service takes an `AuthContext` and filters every
query by its organization. More in "Architecture in one minute" below.

## Key decisions

| Decision | Why | Where |
| --- | --- | --- |
| Modular monolith, strict TypeScript, Zod at the edges, RLS deferred | One developer, transactions across modules, nothing to operate | [ADR 0001](docs/decisions/0001-architecture-and-tooling.md) |
| PDF with `@react-pdf/renderer`, decided after a spike; the HTML report ships first | The report is a frozen snapshot, so the format can change without touching the data; closing a work order never depends on PDF generation | [ADR 0002](docs/decisions/0002-pdf-generation.md) |
| Archive instead of delete | History (work orders, reports) must keep pointing at something | [ADR 0003](docs/decisions/0003-archiving-instead-of-deleting.md) |
| Fly.io: one machine, a volume and managed Postgres | Cheapest honest place for a stateful demo; photos need a disk | [ADR 0004](docs/decisions/0004-hosting-platform.md) |
| Closed sign-up, login throttle, photo quota, CSP with nonce, standalone image | What must be true before a public URL exists | [ADR 0005](docs/decisions/0005-production-readiness.md) |
| Demo mode: buttons that fill the form, strict switch, demo world built by the real services | A recruiter should see the loop without instructions, and a real deployment must not carry any of it | [ADR 0006](docs/decisions/0006-demo-mode.md) |

## What I would do next

1. **Customer interviews first.** Most numbers here (minimum photos, checklist items, whether a started job can be reassigned, whether offline is needed) are
   hypotheses marked "verify via interviews" in [docs/PROGRESS.md](docs/PROGRESS.md); the ranked list of questions is there, and [docs/INTERVIEWS.md](docs/INTERVIEWS.md) has the interview template and every hypothesis in one table with an empty status column.
2. **Server-side PDF report.** The report already has a print version (button "Печать / сохранить как PDF": A4, running head with the organization and the work-order number, page numbers, rows and photos are never cut by a page break), so a PDF made by the server is **deferred until there is real demand**: its shape depends on what customers actually want to receive ([ADR 0002](docs/decisions/0002-pdf-generation.md)).
3. **QR reissue:** a QR token is permanent today; an admin action that replaces it and writes an audit record is the first piece of technical debt to pay.
4. **Mobile app and offline mode,** only if the interviews show technicians work without a connection (basements, cold rooms).
5. Audit log made immutable in the database, user management screens, scheduled backups copied off the host.

## Features (Phase 1)

- **Organizations and users** with three roles: admin, dispatcher, technician (static role-to-permission map, checked in the services).
- **User administration** for admins: create users (a temporary password is shown once and must be replaced at the first sign-in), deactivate and
  reactivate, change roles, reset passwords, change your own password; the last admin and yourself are protected, at most 50 active users
  ([ADR 0008](docs/decisions/0008-user-administration-and-demo-restrictions.md)). Refused in the demo.
- **Customers, locations and assets**, with search, pagination and archiving (nothing is deleted); a QR link per asset.
- **Work orders** with numbering (`WO-0001`), priority, a state machine (`new → assigned → in_progress → completed`, cancellable until completed),
  assignment, and "My work orders" for technicians.
- **Checklists** from templates (two seeded: planned maintenance, diagnostics) that admins and dispatchers can create, edit, archive and restore
  in a template editor (check, number with a unit, text; required; reorder; up to 50 items); a snapshot is attached to each work order, answers autosave,
  required items and a minimum number of photos must be done before completion.
- **Photos** taken with the phone camera, compressed in the browser, stored behind an authorized route (never as static files).
- **Customer report** at `/r/<token>`: an immutable snapshot taken at completion, with versions and revocation of the link, and a print version (A4, page numbers, nothing cut across pages).
- **CSV import** of customers, locations and assets for admins and dispatchers (`/import`): a template per kind, a check that lists every row error before anything is written, then a confirmed all-or-nothing load with an audit record per created row and one for the import ([ADR 0010](docs/decisions/0010-csv-import-and-its-audit.md)); UTF-8 or Windows-1251, `;` or `,`; at most 1 MB, 1000 rows and 20 loads a day; duplicates are skipped; read-only check in the demo.
- **Export of one organization** (`pnpm org:export`, an operator command): CSV files that Excel opens, the photos and a manifest with checksums; never passwords, tokens or QR codes ([docs/operations.md](docs/operations.md)).
- **Landing page and pilot requests** (`/`, `/privacy`): problem, what works, screenshots, the pilot terms and a request form. Requests go to a global `lead` table that no tenant code can read
  and are listed and deleted only by operator commands; visits are counted anonymously per day and link label (no cookies, no identifiers) and read with `pnpm funnel` ([ADR 0009](docs/decisions/0009-pilot-requests-lead-table.md)); no cookies and no third-party analytics. Only these two pages are indexed.
  How leads and answers to outreach become interviews and hypotheses: [docs/INTERVIEWS.md](docs/INTERVIEWS.md); how a pilot is run: [docs/PILOT.md](docs/PILOT.md).
- **Audit log** for work orders, assignments and assets (actor, organization, entity, action, before, after) written in the same transaction as the change.
- **Operations:** closed sign-up in production, login throttling, a per-organization photo quota, security headers with a nonce-based CSP,
  a Docker image, backup/restore scripts, CI.

## Limitations (on purpose)

- Web only: no native mobile app and **no offline mode**. A technician needs a connection to save answers and photos.
- The report is an HTML page with a print version; there is **no server-side PDF** (deferred until real demand) and no e-mail or SMS sending: the dispatcher copies the link.
- Import takes CSV only (no `.xlsx`: save the sheet as CSV), and the export is a command for the operator, not a button. The list of what is missing is in [docs/PILOT.md](docs/PILOT.md). The landing form's contacts and requests are the owner's, not an organization's.
- No password recovery by e-mail (the product sends no mail): an admin resets a password, and a lone admin who loses theirs is recovered by an operator command (`pnpm admin:reset-password`, [docs/operations.md](docs/operations.md)).
- No SLA, inventory, integrations, notifications or AI; no Redis, queues or object storage (photos live on a local volume behind a three-method `Storage` interface).
- Tenant isolation is checked in the application and by tests, not by database row-level security.
- One server instance (photos are on one volume). Backups are scripts you run; see [docs/operations.md](docs/operations.md).
- The demo data is fictional and generated; the generated pictures are schematic drawings, not photographs of real equipment.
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
| `pnpm db:seed:demo`                                | Same users, plus the demo world, for a public demo; needs `--i-understand-this-creates-demo-accounts` and `SEED_PASSWORD`        |
| `pnpm demo:reset`                                  | Deletes the demo organizations (rows and photos) and builds them again with the whole demo world; needs `--i-understand-this-deletes-demo-data` and `SEED_PASSWORD`; touches nothing that is not pure demo data |
| `pnpm bootstrap:admin`                             | First organization and administrator (`BOOTSTRAP_ORGANIZATION`, `BOOTSTRAP_ADMIN_EMAIL`; password generated or from a variable) |
| `pnpm funnel`                                      | Visits of the landing page, requests and conversion per day and link label (`/?src=wa1`); read-only, run inside the deployment ([docs/operations.md](docs/operations.md)) |
| `pnpm leads:list` / `pnpm leads:delete <id>`       | Pilot requests from the landing form: list (older than 12 months are marked) / delete one by id; run inside the deployment ([docs/operations.md](docs/operations.md)) |
| `pnpm org:export`                                  | One organization's data into a directory: CSV (UTF-8 BOM, `;`), `photos/`, `manifest.json` with counts and checksums; `ORGANIZATION` (exact name) and `OUT_DIR` are required, no passwords or tokens ([docs/operations.md](docs/operations.md)) |
| `pnpm admin:reset-password`                        | Recovery: new temporary password for one active user (`RESET_EMAIL`, `RESET_ORGANIZATION`), printed once; refuses the demo |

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
| `LANDING_WHATSAPP`, `LANDING_TELEGRAM`, `LANDING_EMAIL` | Contacts shown on `/` and `/privacy` (a phone, a username, an e-mail); each optional, hidden when empty or malformed; set as secrets |
| `DEMO_MODE`, `DEMO_PASSWORD` | Demo deployment only (default off): login buttons that fill in `DEMO_PASSWORD`, a demo banner and the tour; `true` without a 12+ character password refuses to start |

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

## License

[MIT](LICENSE).
