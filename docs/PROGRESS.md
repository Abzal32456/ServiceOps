# Progress

Updated: 2026-12-13

## Slice plan (revised after approval)

Capacity: 15-20 h/week. Estimates are net of buffer, +/-30%.

| # | Slice | Est. h | Cumulative | Status |
|---|---|---|---|---|
| 1 | Skeleton + org sign-up + login/logout + sessions + RBAC core + PDF spike | 18 | 18 | **Done, awaiting review** |
| 2 | Users via seed (admin / dispatcher / technician for a demo org), no UI | 3 | 21 | |
| 3 | Customers + locations (CRUD, search, archive) | 10 | 31 | |
| 4 | Assets + QR token + AuditLog infrastructure | 12 (9 if the QR image is deferred) | 43 (40) | |
| 5 | Work orders: create, list, detail, cancel, numbering, state machine | 14 | 57 (54) | |
| 6 | Assignment + technician "My jobs" (mobile layout) | 10 | 67 (64) | |
| 7 | **Simplified completion** (start, complete, no checklist/photos) + **plain HTML report `/r/[token]`** + copy link | ~10 | ~77 (~74) | |
| 8 | Checklist templates (two seeded, no builder) + technician fills checklist | 14 | ~91 | |
| -- | **Decision point:** live demo hosting (Fly/Railway + volume vs Cloudflare R2) | | | |
| 9 | Photos (Storage interface, upload, authorized download) | 12 | ~103 | |
| 10 | Completion rules (required checklist items, min photos) on top of slice 7 | 4 | ~107 | |
| 11 | PDF report on top of the HTML report (bundled font, photos) | 12 | ~119 | |
| 12 | Demo hardening: seed data, asset history, README screenshots, smoke checklist, deploy | 8-12 | ~130 | |

Notes:
- Slice 7 is new (reorder requested after approval): the end-to-end loop "create, assign, complete, send link" should
  work at about 70 h. The current estimate is 74-77 h; deferring the QR image (slice 4) gets closest. Revisit at slice 5.
- The deploy decision was requested "after slice 8"; assumed to mean after the checklist slice in this numbering.
  Photos (slice 9) is the first feature that needs file storage, so the hosting choice must be made before it.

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
- Sign-up is open to anyone (self-service organization creation). Fine for a demo; it must be gated before any public deployment.

Known gaps:
- No login rate limiting, no password reset (admin reset comes later), no email verification.
- No CI yet (optional, about 1 h).
- Git remote is not configured; the user will add it.
