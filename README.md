# ServiceOps

Field service management for HVAC and refrigeration companies.

**Phase 1 core loop:** a dispatcher creates a work order for a customer / site / asset → assigns a technician →
the technician completes a checklist and attaches photos on a mobile-friendly web page → the system produces a
report → the dispatcher sends the customer a link to it.

This is a portfolio project built by one developer. The full vision lives in [docs/PLAN.md](docs/PLAN.md) and is a
reference, not a to-do list. Phase 1 scope, rules and progress: [CLAUDE.md](CLAUDE.md), [docs/PROGRESS.md](docs/PROGRESS.md).
The UI and customer-facing reports are in Russian; code, comments and docs are in English.

## Stack

TypeScript (strict) · Next.js App Router (route handlers are the HTTP API) · PostgreSQL 17 · Prisma 7 ·
Tailwind CSS + shadcn/ui · Zod · Vitest (against a real Postgres) · Docker Compose (database only).

## Quick start

Requirements: Node >= 22.18, pnpm 9, Docker.

```powershell
pnpm install
Copy-Item .env.example .env
docker compose up -d
pnpm db:deploy
pnpm dev
```

`APP_URL` in `.env` is **required**: the public origin of the application (`http://localhost:3000` in development, the real
`https://...` address in production). The server validates it with Zod at start and refuses to boot without it. QR sticker
links are built from `APP_URL` only, never from request headers, so a printed sticker keeps working as long as `APP_URL`
does not change; changing it invalidates printed stickers. In production it must be `https://`.

Open http://localhost:3000 and register an organization, or seed two demo organizations:

```powershell
pnpm db:seed
```

Seed passwords are never hardcoded. Set `SEED_PASSWORD` in `.env` (min 12 characters) to give every seed user that
password, or leave it empty and the seed generates a random password per user and prints it **once** in the console.
Re-running the seed leaves existing users and their passwords untouched. Demo logins:
`admin@`, `dispatcher@`, `technician@`, `technician2@` + `sever-klimat.test` or `altyn-holod.test`.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js dev server / production build / production server |
| `pnpm dev:lan` | Dev server reachable from a phone on the local network (`next dev -H 0.0.0.0`); set `DEV_ORIGINS` in `.env`, see docs/PROGRESS.md (slice 9) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint (including the module-boundary rule) and `prettier --check` |
| `pnpm format` | `prettier --write` (printWidth 120, LF; `.prettierignore` skips generated code, migrations and the hand-written docs) |
| `pnpm test` | Vitest against the `serviceops_test` database (migrations are applied automatically). One file (`tests/public-report-http.test.ts`) starts a throwaway `next dev` on a random port with its own build directory `.next-test`; it does not touch a running `pnpm dev` |
| `pnpm db:migrate` | Create and apply a migration in development |
| `pnpm db:deploy` | Apply existing migrations |
| `pnpm db:seed` | Create two demo organizations with an admin, a dispatcher, two technicians and two checklist templates each (see below) |

## Architecture in one minute

- **Modular monolith.** Domain logic lives in `src/modules/<name>/` (`schema.ts` Zod schemas, `service.ts`,
  `service.test.ts`, `index.ts` public API). React components and route handlers never contain business logic.
- **Module boundary.** Code outside a module imports it only through `@/modules/<name>`; ESLint enforces this.
- **Multi-tenancy.** Every business table has `organization_id`. Services take an `AuthContext` (built from a verified
  session) and filter every query by `ctx.organizationId`. Each service has a "two organizations" test.
- **Auth.** Own DB-backed sessions (random token in an httpOnly cookie, sha256 stored), scrypt password hashes,
  Origin check on every mutating request. Static role -> permission map in `src/platform/rbac.ts`.
- Decisions and their alternatives: [docs/decisions](docs/decisions).

## Dependencies (one-line justification each)

| Package | Why |
|---|---|
| next, react, react-dom | Web framework and UI runtime (chosen stack) |
| typescript | Strict typing (project rule) |
| tailwindcss, @tailwindcss/postcss, postcss | Styling (chosen stack) |
| shadcn, @base-ui/react, class-variance-authority, tw-animate-css, lucide-react | shadcn/ui components and their runtime helpers (chosen stack) |
| clsx, tailwind-merge | `cn()` helper: conditional class names and resolving conflicting Tailwind classes (the standard shadcn utility) |
| prisma, @prisma/client | ORM and migrations (chosen stack); CLI pinned to 7.10.1 to match the client |
| @prisma/adapter-pg | Required by Prisma 7 to talk to PostgreSQL |
| zod | Input/output schemas shared by services, routes and forms |
| server-only | Build-time guard that stops server code (cookies, DB) from entering client bundles |
| vitest | Test runner (chosen stack) |
| tsx | Runs `prisma/seed.ts` with the `@/` alias and the generated client, which native Node TypeScript support cannot load |
| qrcode | The only dependency added in slice 4: renders the asset QR code as a PNG data URL on the server (small, no browser APIs). It ships no types, so a 12-line declaration for the one function we call lives in `src/types/qrcode.d.ts` instead of adding `@types/qrcode`. |
| eslint, eslint-config-next | Linting and the module-boundary rule |
| prettier | One formatter for the code (it was already installed transitively through shadcn, without a config). `.gitattributes` keeps every checkout on LF; on Windows `core.autocrlf=true` used to give CRLF and failed the check |
