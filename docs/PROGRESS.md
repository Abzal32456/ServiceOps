# Progress

Updated: 2026-12-13

## Slice plan (revised after approval)

Capacity: 15-20 h/week. Estimates are net of buffer, +/-30%.

| # | Slice | Est. h | Actual h | Cumulative est. h | Status |
|---|---|---|---|---|---|
| 1 | Skeleton + org sign-up + login/logout + sessions + RBAC core + PDF spike | 18 | | 18 | Accepted |
| 2 | Users via seed (admin / dispatcher / technician in two demo organizations), no UI | 3 | | 21 | **Done, awaiting review** |
| 3 | Customers + locations (CRUD, search, archive) | 10 | | 31 | |
| 4 | Assets + QR token + AuditLog infrastructure | 12 (9 if the QR image is deferred) | | 43 (40) | |
| 5 | Work orders: create, list, detail, cancel, numbering, state machine | 14 | | 57 (54) | |
| 6 | Assignment + technician "My jobs" (mobile layout) | 10 | | 67 (64) | |
| 7 | **Simplified completion** (start, complete, no checklist/photos) + **plain HTML report `/r/[token]`** + copy link | ~10 | | ~77 (~74) | |
| 8 | Checklist templates (two seeded, no builder) + technician fills checklist | 14 | | ~91 | |
| -- | **Decision point:** live demo hosting (Fly/Railway + volume vs Cloudflare R2) | | | | |
| 9 | Photos (Storage interface, upload, authorized download) | 12 | | ~103 | |
| 10 | Completion rules (required checklist items, min photos) on top of slice 7 | 4 | | ~107 | |
| 11 | PDF report on top of the HTML report (bundled font, photos) | 12 | | ~119 | |
| 12 | Demo hardening: seed data, asset history, README screenshots, smoke checklist, deploy | 8-12 | | ~130 | |

Actual hours are filled in by the developer after each slice; the estimates are not re-baselined when they turn out wrong.

Notes:
- Slice 7 is new (reorder requested after approval): the end-to-end loop "create, assign, complete, send link" should
  work at about 70 h. The current estimate is 74-77 h; deferring the QR image (slice 4) gets closest. Revisit at slice 5.
- The deploy decision was requested "after slice 8"; assumed to mean after the checklist slice in this numbering.
  Photos (slice 9) is the first feature that needs file storage, so the hosting choice must be made before it.

## Release blockers (must be resolved before any public deployment)

- **BLOCKER: open self-service sign-up.** `/signup` and `POST /api/auth/signup` let anyone on the internet create an
  organization and an admin. Before the live demo is exposed (hosting decision point, slice 12 at the latest) sign-up must
  be gated: disabled by an environment flag, or protected by an invite code, or limited to a first-run bootstrap.
  The demo organizations then come from `pnpm db:seed`.
- Review before the same deployment: no login rate limiting or lockout (see Known gaps in slice 1).

## Slice 1: skeleton + authentication

Goal: a person can register an organization, sign in on a phone-sized screen, see a protected page and sign out; the
foundation (DB, services, routes, tests, lint boundary) is in place.

Done:
- Next.js 16 + TypeScript strict (`noUncheckedIndexedAccess`) + Tailwind 4 + shadcn/ui, pnpm, Node 26.13 (>= 22.18 required).
- Docker Compose with PostgreSQL 17 (dev DB `serviceops` and test DB `serviceops_test`, host port 5433).
- Prisma 7 schema and first migration: `organization`, `user`, `session`.
- `src/platform`: db client, `AuthContext`, fail-closed RBAC map, domain errors, `apiRoute` wrapper (CSRF Origin check, error mapping).
- `src/modules/auth` (sign-up, login, sessions with sliding expiry, scrypt hashes) and `src/modules/organizations`.
- Routes: `/api/health`, `/api/auth/signup|login|logout`. Pages: `/signup`, `/login`, `/dashboard` (Russian UI).
- ESLint boundary rule (verified to fail on a deep import), Vitest on a real database.
- PDF spike succeeded and was removed; result recorded in ADR 0002.

Verification run on 2026-12-13:
- `pnpm typecheck`, `pnpm lint`, `pnpm build`: clean.
- `pnpm test`: 34 tests across 6 files, all passing (see "Tests" below).
- Manual: sign-up, protected redirect, logout and login error checked with curl and in the browser pane at 375 px width.

Tests:
- Password hashing: wrong password, unique salts, NFKC, malformed hashes.
- Sign-up: lowercase email, duplicate email (case-insensitive) with no orphan organization, field error codes.
- Login: identical error for wrong password / unknown email / inactive user.
- Sessions: only the token hash is stored, expiry, deactivation takes effect immediately, role read from the DB, sliding
  extension, logout removes only that session.
- **Tenant isolation:** each session resolves to its own organization; a session whose organization disagrees with its
  user's organization is refused; `getCurrentOrganization` returns only the caller's organization.
- RBAC (including fail-closed for an unknown role), Origin check, error mapping, `/api/health` against the database.
- A test caught a real bug during the slice: `can()` threw on an unknown role instead of denying. Fixed.

Assumptions (hypotheses, verify via interviews where marked):
- One user belongs to one organization; email is globally unique.
- Default organization timezone `Asia/Almaty`: hypothesis, verify via interviews.
- Sessions last 30 days, sliding. Technicians staying signed in on a phone for weeks is a hypothesis, verify via interviews.
- Sign-up is open to anyone (self-service organization creation). Fine for local development; **it is a blocker for public deployment** (see Release blockers).

Known gaps:
- No login rate limiting, no password reset (admin reset comes later), no email verification. Review rate limiting before a public deployment.
- No CI yet (optional, about 1 h).
- Git remote is not configured; the user will add it.

Follow-up after review of slice 1: the `cn` package (published by the shadcn-ui organization, 0.x, a drop-in for
`clsx` + `tailwind-merge`) was replaced with the standard `src/lib/utils.ts` built on `clsx` and `tailwind-merge`,
and the `cn` dependency was removed. Reason: no strong benefit for a pre-1.0 package versus two well-known libraries.

## Slice 2: users via seed

Goal: two demo organizations, each with an admin, a dispatcher and a technician, created by a seed script without
hardcoded passwords, plus proof that one organization cannot see the other's users.

Done:
- `pnpm db:seed` (`prisma/seed.ts` + `src/seed/demo-data.ts`): organizations "Север Климат" and "Алтын Холод", users
  `admin@`, `dispatcher@`, `technician@` on `sever-klimat.test` / `altyn-holod.test` (reserved `.test` TLD, fictional names).
- Passwords: `SEED_PASSWORD` from `.env` (min 12 characters) for every user, or, when empty, a random 16-character password
  per user printed once in the console. No password literals in code (checked with a grep over the seed files).
- Idempotent: existing users are matched by email and left untouched, including passwords; a partially seeded
  organization is completed, not duplicated. Refuses to run when `NODE_ENV=production`.
- `src/modules/users`: `listUsers(ctx)` and `getUser(ctx, id)`, admin only (`user:manage`), scoped by organization,
  explicit column select so the password hash cannot leak. Another organization's id answers 404 like a missing one.
- No route or UI for users, by decision (seed-only slice). The two read functions exist so that isolation is proven
  against product code, and they are the base for the future user management UI.

Verification run on 2026-12-13:
- `pnpm typecheck`, `pnpm lint`, `pnpm build`: clean.
- `pnpm test`: 50 tests across 8 files, all passing (16 new).
- Manual: `pnpm db:seed` against the test database three times (generated passwords, idempotent rerun, production guard,
  too-short `SEED_PASSWORD`), then the test database was truncated. The development database was deliberately not seeded
  by me, so that the generated passwords are printed in your own console.

Tests added:
- Password source: distinct 16-character passwords per user, stable within a run, different across runs, `SEED_PASSWORD`
  applied to everyone, empty value treated as unset, too-short value rejected.
- Seed: two organizations with the three roles each; every generated password can log in; only hashes stored;
  `SEED_PASSWORD` used and not reported; second run changes nothing (same hashes, old password still works);
  partial organization completed; existing email in another organization refused.
- **Tenant isolation:** an admin of org A sees exactly the three users of org A and none of org B (and the reverse); the
  password hash is never in the result; `getUser` for an org B id, a random uuid and a non-uuid all give 404; dispatcher
  and technician get 403 for both functions.
- A test caught a real flaw while writing the slice: a seed spec mixing users of two organizations would have silently put
  new users into the wrong organization (it was matched through the first existing user). The seed now requires existing
  users to belong to the organization with the spec's name, and to a single one.

Assumptions and deviations:
- `tsx` was added as a dev dependency to run the seed. Verified that Node's native TypeScript support cannot do it: the
  generated Prisma client uses extensionless imports and the project uses the `@/` alias (`ERR_MODULE_NOT_FOUND`).
- A second technician per organization is not seeded; add one when the assignment slice (6) needs to show reassignment.
- Existing seed users keep their old passwords. If a generated password is lost, wipe the database
  (`docker compose down -v`, `docker compose up -d`, `pnpm db:deploy`) or set `SEED_PASSWORD` and re-seed from scratch.
  A "reset passwords" flag was deliberately not built.
- Seed names, organizations and emails are fictional demo data, not market research.

Known gaps:
- No user management UI or API yet (create, deactivate, reset password); users arrive only through the seed or sign-up.
