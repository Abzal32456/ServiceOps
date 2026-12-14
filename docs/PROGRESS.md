# Progress

Updated: 2026-12-13

## Slice plan (revised after approval)

Capacity: 15-20 h/week. Estimates are net of buffer, +/-30%.

| # | Slice | Est. h | Actual h | Cumulative est. h | Status |
|---|---|---|---|---|---|
| 1 | Skeleton + org sign-up + login/logout + sessions + RBAC core + PDF spike | 18 | | 18 | Accepted |
| 2 | Users via seed (admin / dispatcher / technician in two demo organizations), no UI | 3 | | 21 | Accepted |
| 3 | Customers + locations (CRUD, search, archive) | 10 | | 31 | Accepted |
| 4 | Assets + QR token + AuditLog infrastructure | 12 (9 if the QR image is deferred) | | 43 (40) | Accepted (QR image included) |
| 5 | Work orders: create, list, detail, cancel, numbering, state machine | 14 | | 57 (54) | Accepted |
| 6 | Assignment + technician "My jobs" (mobile layout) | 10 | | 67 (64) | **Done, awaiting review** |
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

## Technical debt (accepted, not scheduled)

- **QR token reissue.** A token is permanent and cannot be revoked. If a sticker leaks or is photographed, there is no way to
  invalidate it short of deleting the asset. Needs an admin action "reissue QR" that replaces `qr_token`, writes an audit
  record (without the token values) and tells the user to reprint the sticker. Until then, treat the QR link as a bearer
  link to an authenticated page (the page itself still requires login and organization membership).
- **Audit log immutability in the database.** `audit_log` is write-only only by an ESLint rule and review. A Postgres trigger
  (`BEFORE UPDATE OR DELETE ON audit_log` raising an exception, plus `TRUNCATE` protection) or a revoked `UPDATE/DELETE` grant
  for the application role would make it a database guarantee. The test helpers truncate the table, so the test setup must
  disable the trigger or use a separate role.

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

## Slice 3: customers and locations

Goal: dispatchers and admins maintain customers and their service sites (locations); technicians can look them up.
CRUD, search by name, server-side pagination, archiving. No bulk operations, import, arbitrary sorting or new dependencies.

Done:
- Prisma models `customer` and `location` (both with `organization_id`, `archived_at`), migration `customers_locations`.
- `src/modules/customers` and `src/modules/locations`: Zod schemas first, then services taking `ctx` first and filtering by
  `organizationId` in every query, then route handlers, then pages.
- Permissions: `customer:read|write`, `location:read|write`. Admin and dispatcher read and write, technician only reads.
- Search: case-insensitive substring on the name (Cyrillic works with the database's `en_US.utf8` collation), `%` and `_` match
  literally. Pagination: 20 per page by default (max 100), fixed order by name then id. Junk in `?page=&status=` falls back to defaults.
- Routes (mutations only; reads happen in Server Components through the services): `POST /api/customers`,
  `PUT /api/customers/[id]`, `POST .../archive`, `POST .../restore`, and the same four for `/api/locations`.
- Pages (Russian UI, checked at 375 px): `/customers` (search, Active/Archive tabs, pager), `/customers/new`, `/customers/[id]`
  (details plus the customer's locations with their own search and pager), `/customers/[id]/edit`, `/locations/new?customerId=`,
  `/locations/[id]`, `/locations/[id]/edit`. Phone numbers are `tel:` links. A "Clients" link was added to the app navigation.
- One generic `EntityForm` now serves sign-up, login and both entity forms (the slice-1 `AuthForm` was removed), plus a small
  `ActionButton` for archive/restore.

**Decision: archiving a customer with active locations is refused (no cascade).** See ADR 0003.
- Archiving a customer that still has active locations answers 409 `customer_has_active_locations`; the user archives the
  locations first. Archived locations do not block it.
- Restoring a customer does not restore its locations. Restoring a location whose customer is archived answers 409 `customer_archived`.
- Creating a location under an archived customer answers 409 `customer_archived`. Archived records are read-only (409 `archived` on update).
- Archive and restore are idempotent (the original `archived_at` is kept).

**No audit log for customers and locations.** By plan, AuditLog covers only Asset and WorkOrder (including assignment), which
arrive in slices 4 and 5. Customer/location changes are therefore not recorded anywhere yet.

Verification run on 2026-12-13:
- `pnpm typecheck`, `pnpm lint`, `pnpm build`: clean. `pnpm test`: 102 tests across 10 files, all passing (52 new).
- Manual against a throwaway copy of the data (the test database, seeded and then truncated; the development database was not touched):
  HTTP checks with curl for validation (400), roles (technician 403), organizations (404 / `customer_not_found`), no session (401) and
  missing Origin (403); in the browser at 375 px for the list, Cyrillic search, a 23-location customer with pagination (page 1 of 2),
  inline validation error on the create form, the create-and-redirect flow and the archive refusal message; no horizontal overflow
  on the list and detail pages. Technician pages checked through HTTP (no write buttons, `/customers/new` redirects, other
  organization's ids give 404).

Tests added (customers 24, locations 28):
- Roles: admin and dispatcher write; technician reads and is forbidden (403) on create, update, archive and restore, for both entities.
- Zod validation: required/too short/too long names with stable codes, invalid email and phone, trimming, lowercase email,
  empty optional fields become null, non-object input, malformed `customerId`.
- Search (Cyrillic, case, substring, trimming, literal `%` and `_`), pagination (totals, no overlap, empty page past the end,
  junk and oversized `pageSize`, search plus paging), active/archived tabs.
- **Tenant isolation for every public function** of both modules: list (also with search, archived tab and a foreign `customerId`
  filter), get, create (an `organizationId` in the input is ignored), update, archive, restore. Foreign ids answer 404, change nothing.
- **A location cannot be attached to another organization's customer:** `customerId` of org B from org A gives the same
  `customer_not_found` as a nonexistent id, and nothing is stored. A location also cannot be moved to a different customer.
- Archive policy: refusal with active locations (nothing changes), success after archiving them, other customers' and other
  organizations' locations are not counted, no cascade on restore, restoring a location under an archived customer is refused.
- Two bugs were found by these tests and fixed during the slice: Prisma's `contains` treated `%` and `_` as wildcards (now escaped
  in `src/platform/search.ts`), and a test wrongly assumed an ordering that belongs to the database collation.

Assumptions and deviations (hypotheses are to be verified via interviews):
- Hypothesis: a location needs a postal address (required, 5-300 characters); phone formats are deliberately permissive.
- Search covers the name only (not address, phone or contact); the location list is reached through a customer, there is no global
  locations list because nothing needs it yet.
- Customers have no list-level "number of locations" and locations cannot be moved between customers (no consumer yet).
- Read endpoints (`GET /api/customers`, ...) were deliberately not built: the pages read through the services. They are a
  one-file addition when the first non-page consumer appears.
- Route handlers have no automated tests (they are thin adapters); they were verified by hand as listed above. The services behind them are fully tested.
- The customers service counts rows in the `location` table directly (instead of importing the locations module, which
  depends on customers). The check is not serializable against a concurrent "create location"; the invariant is re-checked on create and restore.
- Running `shadcn add` re-adds the `cn` package and imports from it; after adding a component, replace the import with
  `@/lib/utils` and remove the package (done again for `textarea`).
- Archiving of a location with active assets is now refused (slice 4); open work orders will be added in slice 5.

## Slice 4: assets, QR token, AuditLog

Goal: dispatchers and admins register assets (refrigeration / HVAC units) under locations; every asset has a permanent QR token
whose sticker opens the asset page; every asset change is recorded in an append-only audit log. Technicians read.

Before the slice (requested): an ESLint `no-restricted-imports` rule for the `cn` package (applies to `src/components/ui/**` too,
so a `shadcn add` regression fails `pnpm lint`), and `tests/routes-origin.test.ts`, which discovers every `src/app/api/**/route.ts`
and checks that each exported POST/PUT/PATCH/DELETE handler answers 403 `bad_origin` to a foreign Origin, `Origin: null` and a
missing Origin (a handler not wrapped in `apiRoute` fails it; a guard test fails if fewer than 10 routes are found).

Done:
- Prisma: `asset` (organization_id, location_id, name, category enum, manufacturer, model, serial_number **not unique**,
  installed_at date, notes, `qr_token` unique, archived_at) and `audit_log` (organization_id, actor_user_id, entity_type, entity_id,
  action, before/after JSON, created_at), migration `assets_audit_log`.
- `src/modules/audit`: `record(tx, ctx, {entityType, entityId, action, before, after})`. It takes the caller's transaction client, so
  the change and its audit row commit or roll back together. It is the only writer of `audit_log` and has **no read API** (no consumer
  yet; a viewer is a later slice). Org and actor come from `ctx`, never from the entry. Values pass through a redaction safety net
  (keys like password, hash, token, secret, cookie, authorization, api key become `[redacted]`).
- Write-only in code: an ESLint rule (`no-restricted-syntax`) rejects `auditLog.update/updateMany/delete/deleteMany/upsert` anywhere.
  There is no database-level protection (no trigger, no revoked grant); see Known gaps.
- `src/modules/assets`: Zod first, then service (`ctx` first, `organizationId` in every query). Admin and dispatcher write
  (`asset:write`), technician reads (`asset:read`). Audit on create / update / archive / restore. An update that changes nothing writes no audit row.
  Audit snapshots are an explicit allow-list of fields; the QR token is never part of them.
- Location rules: an asset needs an active location of the same organization (another organization's location answers the same
  `location_not_found` as a nonexistent one, an archived one 409 `location_archived`); the location of an asset cannot be changed.
  **Archiving a location with active assets is refused** (409 `location_has_active_assets`, as in ADR 0003); restoring an asset into an
  archived location is refused (`location_archived`).
- QR token: 16 random bytes, base64url (22 characters), unique, set once on create. Never regenerated by update, archive or restore and
  not accepted as input. `getAssetByQrToken` answers a malformed token, an unknown token and another organization's token with the same
  plain 404.
- Serial numbers are not unique (the same unit can be re-registered after a repair or a customer change). The asset page warns when
  another active asset of the same organization has the same serial (case-insensitive, exact match, at most 5 listed).
- Routes (mutations only): `POST /api/assets`, `PUT /api/assets/[id]`, `POST .../archive`, `POST .../restore`.
- Pages (Russian UI, 375 px): `/a/[token]` (QR target), `/assets/[id]` (details, duplicate warning, QR image and its URL, edit/archive/restore
  for writers, "История заявок" section with an empty state until slice 5), `/assets/new?locationId=`, `/assets/[id]/edit`; the location page
  got an assets section with search, Active/Archive tabs and a pager. `EntityForm` gained `select` and `date` fields.
- Return after login: `src/proxy.ts` passes the requested path to Server Components; `requireAuthPage()` redirects to
  `/login?next=<path>`; login redirects to `safeNextPath(next)`, which accepts only an absolute in-app path (rejects `//host`, `/\host`,
  absolute URLs, `javascript:`, control characters, dot-segment tricks, `/login`, `/signup`, `/api/*`), otherwise `/dashboard`.

Verification run on 2026-12-13:
- `tsc --noEmit`, `eslint .`, `pnpm build`: clean. `vitest run`: 204 tests in 15 files, all passing (102 before the slice).
- Negative probes: an unwrapped POST handler fails the Origin test; `cn` imports fail lint; `auditLog.update/deleteMany` fail lint (`auditLog.create` is allowed).
- By hand against a throwaway copy of the data (the test database, seeded, then truncated; the development database was not touched):
  signed out, `/a/<token>`, `/assets/<id>` and `/customers?q=x&page=2` redirect to `/login?next=<that path>` for existing, unknown and foreign tokens alike;
  signed in as the owner, the token redirects to the asset page (also for a technician); unknown, malformed and another organization's tokens give
  the same 404 (the HTML is identical apart from the request id); another organization's asset id is 404; `PUT` on another organization's asset is 404;
  archiving a location with assets is 409; a technician's asset page has no edit/archive buttons. In the browser at 375 px: login with `next` returned
  to the asset page, asset page with the duplicate warning and QR image, location page with 20 assets and pager, the create form (native select and date
  picker); no horizontal overflow on any of them.

Tests added (assets 51, audit 6, route Origin check 16, safe redirect 28, QR 1; 102 -> 204):
- Roles; Zod validation with stable codes (including impossible and future dates); location binding; token format, uniqueness, immutability and identical
  404s; serial duplicates (self, archived, other organization, `_` / `%` literal, limit); CRUD, search, pagination; archive/restore rules.
- Audit: exact before/after for each action, actor and organization, no QR token or secret in any row, no row for no-op updates and for forbidden or foreign calls.
- **Atomicity with real Postgres failures** (triggers created inside the test and dropped in `afterEach`): for create, update, archive and restore, (a) a trigger that
  makes the audit insert fail leaves the asset unchanged, and (b) a deferred constraint trigger on `asset` that fails at COMMIT leaves neither the change nor an audit row.
- **Tenant isolation for every public function** (list incl. foreign `locationId` filter and archived tab, get, getByQrToken, create, update, archive, restore).
- A bug found by the tests: Prisma's case-insensitive `equals` compiles to `ILIKE`, so `_` and `%` in a serial number acted as wildcards; the duplicate lookup
  is now a small raw SQL query with an explicit `organization_id` filter.

Assumptions, deviations and gaps (hypotheses: verify via interviews):
- Hypothesis: a QR sticker is a bearer link to an *authenticated* page, not a public one; a technician must be signed in, which on a phone means a one-time login.
  Whether technicians accept that, and whether stickers survive weather and cleaning, must be verified via interviews.
- Hypothesis: categories (refrigeration, HVAC, other) and the fields (manufacturer, model, serial, installed date, notes) are enough for a first asset card.
- ~~The QR URL is built from the request host.~~ Replaced after review: the URL is built only from the required `APP_URL` setting (see "Slice 5, before the slice").
- No QR sticker print/PDF layout, no regenerate-token action (a leaked sticker cannot be revoked yet), no asset move between locations, no global asset list.
- The audit log has no read API or viewer and no database-level immutability; the only guards are the ESLint rule and code review. `actor_user_id` is nullable for
  future system actors. WorkOrder audit (entity type `work_order`) is added in slice 5.
- The "history of work orders" section is an empty placeholder until slice 5.
- The proxy header `x-app-path` is overwritten server-side on every request, so a client cannot choose it.
- The `qrcode` type declaration is local (`src/types/qrcode.d.ts`); see README, Dependencies.
- Duplicate-serial check is advisory only and is not enforced against concurrent creates.

## Slice 5: work orders (create, list, detail, cancel)

Before the slice (requested after the slice 4 review):
- `APP_URL` is a required environment variable, validated with Zod at server start (`src/platform/env.ts`, run from
  `src/instrumentation.ts`): an absolute origin (no path, query, fragment or credentials), normalized, `https://` required in
  production except for localhost. In production the process exits with a clear message; in development the error is thrown.
  The QR image URL is built **only** from it (`getRequestOrigin` and its request-header logic were deleted). `.env.example` and
  README updated. Checked: `next start` with an empty `APP_URL` exits with `APP_URL: is required`; a dev request with a spoofed
  `Host: evil.example` still prints the `APP_URL` address on the asset page.
- Technical debt section added above (QR reissue, audit immutability trigger).

Goal: dispatchers and admins create work orders for a location (optionally an asset), find them in a filterable list, open a card and
cancel with a reason. Statuses produced in this slice: `new` and `cancelled`. Assignment, start and completion are slices 6 and later.

Done:
- Prisma: `work_order` (organization_id, `number` int, location_id, asset_id optional, title, description, priority enum, status enum
  with all five statuses, cancel_reason, cancelled_at) with unique (organization_id, number) and list indexes; migration `work_orders`.
  `organization.wo_seq` already existed.
- **State machine** in `src/modules/work-orders/status.ts`: the full table new -> assigned -> in_progress -> completed, cancelled from
  any non-terminal status, `completed` and `cancelled` terminal. Only `new -> cancelled` is executed now; the rest is described so that
  slices 6-7 add behaviour, not rules. `OPEN_STATUSES` (statuses with a way out) is what blocks archiving.
- **Numbering:** `UPDATE organization SET wo_seq = wo_seq + 1 ... RETURNING` inside the creating transaction. Concurrent creations queue
  on the organization row; a rolled-back creation does not consume a number (the increment rolls back with it). Displayed as `WO-0001`
  (stored as an integer; past 9999 the number simply grows).
- Priorities `low | normal | high | emergency` (default normal). Location required, asset optional. The location and asset must be active and
  of the caller's organization; another organization's id gives the same `location_not_found` / `asset_not_found` as a missing one (an
  asset that exists in another organization never produces `asset_location_mismatch`, so the mismatch code cannot be used to probe).
  `asset.location_id` must equal the work order's location (`asset_location_mismatch`).
- Permissions: `work_order:read` and `work_order:write` for admin and dispatcher. **A technician has no access to work orders in this
  slice** (403 in services, redirected from the pages); their "my jobs" list arrives in slice 6.
- **Cancel:** reason required (3-1000 characters), terminal, no way out. Cancelling a cancelled work order is 409 `already_cancelled`;
  cancelling a completed one is 409 `invalid_status_transition`. The update is conditional on the status that was read, so two
  simultaneous cancellations cannot both succeed.
- **Audit:** `create` and `cancel` are written through `audit.record` in the same transaction (entity type `work_order`, new action
  `cancel`); snapshots are an allow-list (number, title, description, priority, status, location, asset, cancel reason and time).
- **Archive guards (ADR 0003):** archiving a location with open work orders is 409 `location_has_open_work_orders`; archiving an
  asset with open work orders is 409 `asset_has_open_work_orders`. Completed and cancelled work orders do not block. The assets and
  locations services count `work_order` rows directly (the work-orders module depends on them, not the other way round); a test
  ties the hard-coded "not completed and not cancelled" condition to `OPEN_STATUSES` for every status.
- **List:** filters by status, priority, customer, location and asset; search by title and by number (`WO-0003`, `wo0003`, `0003`, `3`);
  `%`, `_` and `\` are literal; server pagination (20 per page, max 100), newest number first. Junk status/priority/page values fall
  back to "no filter", a malformed id is a validation error.
- Routes (mutations only): `POST /api/work-orders`, `POST /api/work-orders/[id]/cancel`.
- Pages (Russian UI, 375 px): `/work-orders` (search, status and priority selects, filter chips with "reset" for customer / location /
  asset, pager), `/work-orders/new` (step 1: find a location by name unless it arrives from a location or asset page; step 2: form with
  the location's active assets in a select), `/work-orders/[id]` (details, links, cancel reason block, cancel form in a `<details>`).
  Entry points: "Заявки" in the navigation, "Создать заявку" on the location and asset pages, "Заявки объекта" / "Заявки клиента" links.
- **Asset page:** the placeholder is replaced by the real history (10 latest work orders of the asset, "all orders" link when there are
  more); hidden for roles without `work_order:read`.

Verification run on 2026-12-14:
- `tsc --noEmit`, `eslint .`, `pnpm build`: clean. `vitest run`: 295 tests in 18 files, all passing (204 before the slice).
- By hand against a throwaway copy of the data (the test database, seeded, then truncated; the development database was not touched):
  create with and without asset, mismatching asset (400), foreign location and asset (400, same as missing), technician (403), no session
  (401), cancel without reason (400), foreign organization (404), repeated cancel (409 `already_cancelled`), archive guards (409), 20 parallel
  creations over HTTP (20 unique numbers, no gaps), technician redirected from `/work-orders`, asset history rows, spoofed `Host`.
  In the browser at 375 px: pick location -> create form with inline validation -> detail -> cancel form validation -> cancelled card,
  list with status and priority filters, filter chip for an asset, asset page with QR and history; no horizontal overflow on any of them.

Tests added (91: work orders service 48, status machine 30 of which 25 are the table, `APP_URL` 11, Origin check +2; total 204 -> 295):
- **The whole transition table:** every one of the 25 (from, to) pairs is asserted explicitly against an independently written list;
  terminal statuses have no exits, cancel is possible from every open status and no terminal one, no self or backward transitions, and
  the statuses equal the database enum.
- **20 parallel creations** give 20 unique numbers 1..20 without gaps, the counter equals 20, 20 audit rows; two organizations creating
  in parallel are numbered independently.
- **A rollback does not burn a number**, checked with real Postgres failures: the audit insert failing, the COMMIT itself failing
  (deferred constraint trigger), and several failures in a row followed by a success (numbers stay 1, 2, 3).
- asset/location mismatch, foreign and archived location and asset, no trace (no row, no audit, counter unchanged) after any refusal.
- Roles (technician forbidden everywhere and nothing changes), Zod validation codes, cancel rules (reason, repeat, completed, from every
  open status, simultaneous cancels, rollback on audit failure and on commit failure), audit before/after and actor.
- List: each filter and combinations, number search spellings, literal `%` `_` `\`, pagination without overlap, junk parameters.
- Archive guards for every status; another organization's open work orders do not block.
- **Tenant isolation for every public function** (list incl. foreign location / asset / customer filters, get, create, cancel).
- `APP_URL` parsing (required, normalization, rejected forms, https in production).
- The existing Origin test now also covers the two new mutating routes (18 tests).
- The failure-trigger helpers moved to `tests/helpers.ts` and are shared with the asset atomicity tests.

Assumptions and gaps (hypotheses: verify via interviews):
- Hypothesis: a work order needs only a title (3-200 characters), optional description and a priority; no planned date, contact person
  for the visit or customer reference number yet. Whether dispatchers need a customer-side ticket number is to be verified via interviews.
- Hypothesis: four priorities with no SLA meaning (the SLA engine is out of scope).
- There is no edit of a work order after creation (no consumer: the only requested changes are cancel and, later, assignment).
- The location and asset checks run before the numbering transaction, so they are not serializable against a concurrent archive of the same
  location or asset (a work order could be created just as the location is archived). The archive guards have the same window. Both are accepted
  at this scale; a row lock (`SELECT ... FOR SHARE`) in the creating transaction would close it.
- The number is an integer shown as `WO-0001`; the `WO-` prefix is not configurable per organization.
- ~~An empty required field shows "too short".~~ Fixed at the start of slice 6 (see there).
- The location picker on the new work order page searches active locations by name only (first 20); fine for demo data, to be revisited
  with real customers.

## Slice 6: assignment and "My work orders"

Before the slice (requested after the slice 5 review):
- **Empty required field.** An empty (or whitespace-only) value now reports `required` ("Обязательное поле"); a short non-empty value keeps
  `too_short`. Only the message code changed, the length rules are the same: `requiredText` in `src/platform/zod.ts` uses a small
  `shortMessage()` helper, which the sign-up names, the email (`invalid_email` stays for a non-empty bad address) and the password
  (`password_too_short` for a non-empty short one) use as well. No existing test needed a change; new tests: `zod.test.ts` (2) and
  `auth/schema.test.ts` (1).
- **Seed:** a second technician in each organization (`technician2@sever-klimat.test` Руслан Омаров, `technician2@altyn-holod.test` Динара Касымова),
  idempotent like the rest. A new test seeds an organization as it was before (three users), runs the full seed and checks that exactly the
  two new technicians are created and the existing users and their password hashes are untouched. Three seed tests and one users test
  counted users by hand and were adjusted (6 -> 8 users, 4 -> 4+1 after growth).

Goal: a dispatcher or admin assigns and reassigns a technician; a technician sees only their own work orders on a phone-sized page.
No `scheduled_for`, comments or notifications (no consumer).

Done:
- Prisma: `work_order.assignee_id` (nullable, FK to `user`, index (organization_id, assignee_id, status)); migration `work_order_assignee`.
- **Assign / reassign** (`assignWorkOrder`, `POST /api/work-orders/[id]/assign`): `new -> assigned` (action `assign`) and, in status
  `assigned`, a change of technician (action `reassign`, status unchanged). New permission `work_order:assign` (admin, dispatcher).
  Allowed statuses are `ASSIGNABLE_STATUSES` = new, assigned; anything else is 409 `invalid_status_transition`.
- **Assignee rules:** must be an active technician of the same organization. Another organization's technician, an inactive user, a
  non-technician (dispatcher, admin) and a nonexistent user all give the same 400 `assignee_not_found` (a malformed id is `invalid_id`).
  The lookup lives in the users module (`getAssignableTechnician`, `listTechnicians`, both behind `work_order:assign`); the work order is
  loaded first, so a foreign work order is a 404 before the assignee is examined.
- **Same technician again:** returns the work order unchanged and writes no audit record.
- **No silent overwrite:** assignment and cancellation are conditional updates (`WHERE status = read status AND assignee_id = read assignee`).
  The loser gets 409: `work_order_changed` if the work order is still actionable but was changed by someone else, `invalid_status_transition`
  / `already_cancelled` if it reached a terminal status. The cancellation's condition now includes the assignee too: found by the race test
  (see below), otherwise a reassignment racing with a cancellation could succeed both and record a stale "before" in the audit log.
- **Audit:** `assign` and `reassign` in the same transaction with before/after of status and `assigneeId` (the snapshot of every work order now
  includes `assigneeId`; ids only, not names).
- **Technician access** (permission `work_order:read_assigned`): `listMyWorkOrders` and `getWorkOrder` return only work orders assigned to the
  caller (and of the caller's organization). Someone else's, an unassigned one, another organization's, a nonexistent and a malformed id are the
  same 404. A technician has no full list, no filters, no asset history (the asset page hides it), cannot create, cancel or assign (403).
- **My work orders** (`/my-work-orders`, also the technician's home: `/dashboard` redirects there): cards with number, status, priority, title,
  customer and location, address, asset. Active work orders (new / assigned / in progress) first, then finished and cancelled ones, newest number
  first inside each group, paged as one list. A work order cancelled after assignment stays in the list, struck through, with the line "Заявка
  отменена. Выезжать не нужно."; its card shows a red notice and the cancel reason. A reassigned work order leaves the previous technician's list
  at once (404 on its card) and appears for the new one.
- **Dispatcher side:** the work order card shows address and assignee (or "Не назначен") and a "Назначить исполнителя" / "Сменить исполнителя"
  form (select of active technicians); the list shows the assignee in each row. The view got `locationAddress` (the technician needs it to find
  the site) and `assigneeName`.

Verification run on 2026-12-14:
- `tsc --noEmit`, `eslint .`, `pnpm build`: clean. `vitest run`: all passing, 204 -> 295 (slice 5) -> 337 tests now across 21 files.
- By hand against a throwaway copy of the data (the test database, seeded, then truncated; the development database was not touched):
  assign and reassign over HTTP, same-technician repeat, invalid assignees (400), technician and other organization (403 / 404), cancel then assign
  (409), technician pages (home redirect, list order, cancelled notice, own card 200, someone else's / unassigned / missing 404, no write forms,
  asset history hidden), reassignment visible in both lists immediately, assignee names in the dispatcher's list. In the browser at 375 px: the
  technician's list and a cancelled card, the dispatcher's assign form (open, choose, submit, status and name updated); no horizontal overflow.

Tests added (assignment 32, status rules +2, users +3 and one adjusted, seed +1, `zod`/`auth` message 3, Origin check +1; 295 -> 337):
- Assignment: roles (technician forbidden, nothing written), new -> assigned, reassignment, same technician (no audit), refused in other statuses,
  technician kept after cancel (audit `before` has the assignee), identical error for a foreign / inactive / non-technician / missing assignee,
  malformed id, inactive technician and reactivation, foreign work order (404), isolation both ways.
- **Races on a real Postgres:** a helper (`collide`) holds a row lock while two operations read the same state and queue on the lock, then releases it,
  so the second one's WHERE clause meets the first one's committed result. Covered: assign vs cancel, reassign vs cancel, two dispatchers assigning
  different technicians, two assigning the same technician (one writes, no duplicate audit). Exactly one wins, the loser is a 409, the final state
  agrees with the audit trail. Twelve free (unforced) races check the same invariants.
- Rollback: audit insert failing and the commit failing, for assign and reassign (no change, no audit, technician list unchanged).
- Technician: only own work orders with two technicians in one organization; active before cancelled; paging across both groups; junk paging;
  change of technician visible in both lists at once; indistinguishable 404s; cancelled stays visible with the reason; organization filter holds
  even for corrupted data (a foreign work order pointing at this technician); technician has nothing else; admin and dispatcher keep the full view.
- A flaky run of the reassign-vs-cancel race test exposed the stale-audit problem described above; after the fix it passed 13 consecutive runs.

Assumptions and gaps (hypotheses: verify via interviews):
- **Hypothesis: reassignment while `in_progress` is not allowed.** It is unreachable until slice 7 introduces starting work. Whether a dispatcher
  must be able to hand over a job that has started (and what the first technician's partial work means) is to be verified via interviews; the
  rule is one line in `ASSIGNABLE_STATUSES`.
- Hypothesis: a technician should see the cancel reason of a work order called off after assignment (it may contain internal remarks; if so, show
  only the fact of cancellation).
- Hypothesis: a technician wants active jobs newest first; ordering by priority or planned time is not built (no planned date exists yet).
- No unassign action (back to `new`), no assignment history view (only the audit table), no notification to the technician: no consumer yet.
- A technician who is deactivated keeps their assigned work orders (and still sees them if they can log in); handling that is a user-management
  question for later (there is no user management UI yet).
- `work_order:assign` is a separate permission although admin and dispatcher have it together with `work_order:write`: it keeps the users module's
  technician lookup independent of the broader write permission.
- A technician can open the customer, location and asset pages linked from their card (they have read access to those); they show no work-order links.
