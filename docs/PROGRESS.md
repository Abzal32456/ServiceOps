# Progress

Updated: 2026-12-18 (v1.0.1)

## Slice plan (revised after approval)

Capacity: 15-20 h/week. Estimates are net of buffer, +/-30%.

| # | Slice | Est. h | Actual h | Cumulative est. h | Status |
|---|---|---|---|---|---|
| 1 | Skeleton + org sign-up + login/logout + sessions + RBAC core + PDF spike | 18 | | 18 | Accepted |
| 2 | Users via seed (admin / dispatcher / technician in two demo organizations), no UI | 3 | | 21 | Accepted |
| 3 | Customers + locations (CRUD, search, archive) | 10 | | 31 | Accepted |
| 4 | Assets + QR token + AuditLog infrastructure | 12 (9 if the QR image is deferred) | | 43 (40) | Accepted (QR image included) |
| 5 | Work orders: create, list, detail, cancel, numbering, state machine | 14 | | 57 (54) | Accepted |
| 6 | Assignment + technician "My jobs" (mobile layout) | 10 | | 67 (64) | Accepted |
| 7 | **Simplified completion** (start, complete, no checklist/photos) + **plain HTML report `/r/[token]`** + copy link | ~10 | | ~77 (~74) | Accepted |
| 8 | Checklist templates (two seeded, no builder) + technician fills checklist | 14 | | ~91 | **Done, awaiting review** |
| -- | **Decision point:** live demo hosting (Fly/Railway + volume vs Cloudflare R2) | | | | |
| 9 | Photos (Storage interface, upload, authorized download) + min photos on completion | 12 | | ~103 | **Done, awaiting review** |
| 10 | Completion rules (required checklist items, min photos) on top of slice 7 | 4 | | ~107 | Already delivered: required items in slice 8, min photos in slice 9 (nothing left, to be removed from the plan) |
| 11 | PDF report on top of the HTML report (bundled font, photos) | 12 | | ~119 | **Postponed on purpose** until customer interviews: what a customer wants to receive (PDF, a link, e-mail) is a hypothesis; the HTML report and its link already cover the loop |
| 12 | Demo polishing: DEMO_MODE, demo world, 404/500/empty states, README screenshots, deploy | 8-12 | | ~130 | **Done, awaiting review** |

Actual hours are filled in by the developer after each slice; the estimates are not re-baselined when they turn out wrong.

Notes:
- Slice 7 is new (reorder requested after approval): the end-to-end loop "create, assign, complete, send link" should
  work at about 70 h. The current estimate is 74-77 h; deferring the QR image (slice 4) gets closest. Revisit at slice 5.
- The deploy decision was requested "after slice 8"; assumed to mean after the checklist slice in this numbering.
  Photos (slice 9) is the first feature that needs file storage, so the hosting choice must be made before it.

## Release blockers (must be resolved before any public deployment)

- ~~**BLOCKER: open self-service sign-up.**~~ Resolved in "Production readiness" (2026-12-15): `SIGNUP_ENABLED` is false in
  production (404), the first administrator comes from `pnpm bootstrap:admin`, demo data from `pnpm db:seed:demo`.
- ~~No login rate limiting or lockout.~~ Resolved there: 5 attempts per 15 minutes per e-mail + address, 429 with `Retry-After`.
- Still open before real customers: nothing known. The demo is deployed (https://serviceops-demo.fly.dev); card and spending alert are the owner's.

## Questions for customer interviews (ranked)

1. **Reassignment of a job that is already `in_progress`.** Today it is forbidden (slice 7): the only way to hand over a started job is to
   cancel it and create a new one. Does a dispatcher need to take a job from a technician who started it (ill, car broke down, shift ended)?
   What happens to the work already done (the checklist answers, `started_at`)? This is question number one because it decides a state-machine
   rule that every later slice builds on (checklist, photos, completion rules). Related debt: an inactive assignee who still holds work orders.

2. **Photos: how many, of what, and does the phone cooperate?** The seeded minimums (2 for planned maintenance, 1 for diagnostics) are invented. Ask
   technicians what they photograph today (nameplate, before / after, the fault), how many, whether the customer wants them in the report, and
   whether they would rather add photos after the visit from the gallery (the page forces the camera first, `capture="environment"`). Also: do
   dispatchers ever need to delete or add a technician's photo (today only the assigned technician can, and only while `in_progress`)?

The other hypotheses are listed in the "Assumptions and gaps" of each slice; [docs/INTERVIEWS.md](INTERVIEWS.md) collects them in one table with a proposed priority, the questions to ask and an empty status column, plus the template for recording an interview.

## Technical debt (accepted, not scheduled)

- **QR token reissue.** A token is permanent and cannot be revoked. If a sticker leaks or is photographed, there is no way to
  invalidate it short of deleting the asset. Needs an admin action "reissue QR" that replaces `qr_token`, writes an audit
  record (without the token values) and tells the user to reprint the sticker. Until then, treat the QR link as a bearer
  link to an authenticated page (the page itself still requires login and organization membership).
- **Audit log immutability in the database.** `audit_log` is write-only only by an ESLint rule and review. A Postgres trigger
  (`BEFORE UPDATE OR DELETE ON audit_log` raising an exception, plus `TRUNCATE` protection) or a revoked `UPDATE/DELETE` grant
  for the application role would make it a database guarantee. The test helpers truncate the table, so the test setup must
  disable the trigger or use a separate role.

- **Create work order vs archive of its location/asset (race).** The checks in `createWorkOrder` (location and asset exist and are
  not archived) run before the transaction, and the archive guards count open work orders without locking, so a work order can be
  created in the instant its location is archived (it then sits on an archived location). Closing it needs `SELECT ... FOR SHARE` on
  the location (and asset) row inside the creating transaction, with the archive taking the matching lock. Accepted at this scale.
- **Inactive assignee with work orders (partly closed in the admin tools stage).** Deactivation is blocked while the technician has work in progress; with only `assigned` ones the list marks them and filters them for reassignment. What is still open: a started work order of a technician who changes role is blocked too, and an `in_progress` order cannot be reassigned (slice 7), so the only way out of a blocked deactivation is to finish or cancel that work (verify via interviews).

- **Photo files and the database can disagree (accepted).** A delete removes the row and the audit record in one transaction and the file
  afterwards; if removing the file fails, an orphan file stays in the storage (logged, nothing links to it). A crash between the upload's `put`
  and the row insert (process killed, not an exception) leaves the same kind of orphan. Needs a sweeper that lists the storage and removes
  files older than a day that have no row (the key shape `{org}/{yyyy}/{uuid}` makes the listing cheap). Not worth building before real use.
- **Metadata is stripped by the browser only.** The photo is re-encoded through a canvas on the phone, so EXIF (GPS, device, time) never leaves it
  (verified, see slice 9). The server stores what it is sent after checking the magic bytes; a hand-made request can carry EXIF into the storage.
  The server does not re-encode (no `sharp`, no new dependency). Acceptable while the only uploaders are the company's own technicians.
- **Magic bytes prove the first bytes, not the whole file.** A polyglot (a valid JPEG header followed by other content) passes. It is never served
  as anything but its detected image type, with `nosniff` and `Content-Security-Policy: sandbox`, so a browser will not execute it. A server-side
  decode / re-encode would close this; same decision as above.
- **Local disk storage does not fit a stateless host.** `LocalDiskStorage` keeps files under `data/uploads` (or `STORAGE_DIR`). The hosting decision
  point after slice 8 must either give the app a persistent volume or add an S3-compatible `Storage` (the interface is three methods).

- **Login throttle limits (accepted, ADR 0005).** The e-mail alone is the key when the proxy is not trusted, so anyone can lock a known user
  out for 15 minutes; a fixed window allows up to twice the limit around its boundary; many addresses are not limited. Needs proxy-level
  IP limits if abuse shows up. Also, `TRUST_PROXY=true` assumes exactly one proxy hop.
- **Starter credit hides `min_machines_running = 1`.** Without a card Fly stops the machine five minutes after it starts, so the demo
  sleeps and the first request takes about 10 s. Adding a card lifts it (ADR 0005, addendum).
- **`/opt/ops` is 362 MB** (the Prisma tooling) in the otherwise small image; trimming it is optional.
- **Backups are manual.** The scripts exist and a restore was verified locally; nothing runs them on a schedule, and nothing copies them off the host.
- **Style CSP.** `style-src` keeps `'unsafe-inline'`. Hashing or nonces for styles is the next hardening step.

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
- **Hypothesis: reassignment while `in_progress` is not allowed.** (Slice 7 made `in_progress` reachable and kept the ban; see there.) Whether a dispatcher
  must be able to hand over a job that has started (and what the first technician's partial work means) is to be verified via interviews; the
  rule is one line in `ASSIGNABLE_STATUSES`.
- ~~Hypothesis: a technician should see the cancel reason.~~ Decided after the slice 6 review: a technician sees only the fact of cancellation
  (status, time and the "do not go" notice), never the reason (slice 7 pre-work).
- Hypothesis: a technician wants active jobs newest first; ordering by priority or planned time is not built (no planned date exists yet).
- No unassign action (back to `new`), no assignment history view (only the audit table), no notification to the technician: no consumer yet.
- A technician who is deactivated keeps their assigned work orders (and still sees them if they can log in); handling that is a user-management
  question for later (there is no user management UI yet).
- `work_order:assign` is a separate permission although admin and dispatcher have it together with `work_order:write`: it keeps the users module's
  technician lookup independent of the broader write permission.
- A technician can open the customer, location and asset pages linked from their card (they have read access to those); they show no work-order links.

## Slice 7: completion and the customer report (`/r/[token]`)

Before the slice (requested after the slice 6 review), each in its own commit where the request asked for it:

- **The "hanging" vitest run: not a hang.** The suite was run five times in a row on the slice 6 code, no hangs, all 337 tests green each time
  (188, 189, 186, 261 and 277 s: the last two were slow, see below). What the earlier "hang" was: two full suites chained in one command, each about
  190 s, which hit the tool's 400 s limit; the command was moved to the background and I stopped the still-running second suite myself, judging it stuck.
  I could not reproduce a real stall, so this is the explanation that fits the evidence, not a proof. What I did find: 97 % of the time was spent
  in tests, and almost all of it in `seedDemoWorld()`, which hashed eight scrypt passwords (about 130 ms each) before every test that uses it; the
  run time also varied by 50 % between runs on the same code (CPU load of the machine). `seedDemoData` now takes an injectable `hash` (default: the real
  one) and the shared test helper passes a placeholder, so users that never log in cost nothing. The suite went from about 190 s to about 70 s.
  Final result for this slice: five consecutive full runs, listed at the end of this section.
- **Prettier (commit "Tooling" and commit "Reformat").** The suspicion was right but incomplete: the working copies were CRLF (`core.autocrlf=true`
  on Windows), so prettier's default `endOfLine: lf` flagged them; after normalizing, 35 files still failed at width 120, because there was no
  config and I had been passing the width by hand. Prettier was not a dependency: it sat in `node_modules` only through shadcn. Now: `.gitattributes`
  (`* text=auto eol=lf`), `.prettierrc.json` (printWidth 120, endOfLine lf), `.prettierignore` (generated code, lockfile, migrations, `docs`,
  `CLAUDE.md`, `README.md`), prettier as a devDependency (one formatter; it was already installed anyway), `pnpm format`, and `pnpm lint` now also
  runs `prettier --check .`. The reformatting is the separate commit that follows (28 files, formatting only, plus the one fix noted in its
  message: the `@ts-expect-error` comments in `audit/service.test.ts` had to move into the `expect(...)` call).
- **A technician sees only the fact of cancellation**, never the reason: `listMyWorkOrders` and the technician's `getWorkOrder` return
  `cancelReason: null` (service level, not just the page); the card still shows "Отменена" with the time and the notice "Выезжать не нужно".
  Two slice 6 test assertions were changed accordingly.
- **Technical debt added** (see the section above): create-work-order vs archive race (`FOR SHARE`), inactive assignee with work orders.

Goal: the technician starts and completes a job on a phone; completion produces a frozen report; the dispatcher gives the customer a link.
No checklist, photos or PDF (slices 8-11), no mail sending.

Done:
- **Prisma:** `work_order.started_at`, `completed_at`, `completion_summary`; table `report` (`organization_id`, `work_order_id`, `version`, `public_token`
  unique, `snapshot` jsonb, `created_at`, `revoked_at`; unique (work_order, version)). Migration `report_and_completion`.
  *No `storage_key`:* nothing is stored as a file until the PDF slice; a nullable column nobody reads or writes is dead weight, and adding it then is
  a one-line migration. No `created_by` / `revoked_by` either: the audit log already records the actor.
- **Start** (`startWorkOrder`, `POST /api/work-orders/[id]/start`): assigned -> in_progress with `started_at`. Only the technician the work order is
  assigned to (new permission `work_order:execute`, technician only: admin and dispatcher get 403). Another technician of the same organization, an
  unassigned work order, another organization and a missing id are the same 404.
- **Complete** (`completeWorkOrder`, `POST /api/work-orders/[id]/complete`, body `{summary}`): in_progress -> completed with `completed_at` and the
  summary (required, 5-5000 characters; empty is "Обязательное поле"). In the same transaction: the first report version is created.
- **Races:** start and complete are conditional updates (`WHERE status = expected AND assignee_id = caller`), like assignment. The loser gets 409:
  `invalid_status_transition` when the work order is still the caller's but in another status (cancelled, already started/completed by a double tap),
  `work_order_changed` when it is no longer the caller's (reassigned). Cancellation is already conditional on status and assignee (slice 6), so
  complete-vs-cancel has exactly one winner whichever order the commits come in.
- **Completed is terminal and read-only:** the transition table already had no exits from `completed`; every operation (cancel, assign, start,
  complete again) is a 409 and a test proves the row, the audit log and the report count do not move.
- **Reassignment in `in_progress` is refused** (409 `invalid_status_transition`), as decided. **Hypothesis, verify via interviews:** a dispatcher
  may need to hand over a job that has started (technician ill, car broke down). Today the only way out is cancel and re-create. One line in
  `ASSIGNABLE_STATUSES` and a rule for what happens to `started_at` would change it.
- **Reports module** (`src/modules/reports`): `createReportVersion(tx, ctx, workOrderId, kind)` (used by completion and regeneration, inside the caller's
  transaction), `listReports`, `regenerateReport`, `revokeReport` (permission `report:manage`: admin and dispatcher only; a technician has no access to
  reports in the app, not even for their own job), and `getPublicReport(token)` (no session).
  - **Snapshot** (`reportSnapshot` Zod schema, `schemaVersion: 1`), taken inside the transaction: organization name and time zone, customer name,
    location name and address, asset name and serial number (or none), work order number, title and priority, **the technician's name only**,
    start and completion times (ISO) and the summary. Not in it: customer contacts and notes, work order description, asset notes/model/manufacturer,
    any id, `qr_token`, anyone's email or phone. Editing the customer, location, asset or technician later does not change an existing version
    (tested through the real update services). The organization name and time zone are in the snapshot so the page needs nothing but the snapshot
    (a hypothesis that the company name belongs on the report: verify via interviews).
  - **Token:** 32 random bytes, base64url (43 characters), unique index. Stored in clear text, not hashed: the dispatcher must be able to copy the link
    again later. A database leak therefore exposes live links (the same trade-off as the QR token); no expiry yet (verify via interviews).
  - **Versions:** completion creates version 1. `regenerateReport` creates version n+1 from the *current* data (so a corrected customer name appears
    in it) and revokes the active one in the same transaction; it also works after a revoke. `revokeReport` sets `revoked_at` on the active version;
    revoking with nothing active is 409 `report_not_active`. Both lock the work order row (`SELECT ... FOR UPDATE`), so concurrent regenerations get
    versions 2 and 3 in order and there is never more than one active version. A work order that is not completed has no report (409
    `work_order_not_completed`).
- **Audit** (all in the same transaction, entity `work_order`): `start`, `complete`, `report_generate` (at completion; actor is the technician),
  `report_regenerate`, `report_revoke`. Report records carry only `reportId`, `reportVersion`, `revokedAt`, never the token (tested).
- **Public page** `/r/[token]` (outside the signed-in layout, no login): renders the frozen snapshot, mobile-friendly, no links or controls.
  A malformed, unknown or revoked token is the same 404 page. Headers (set in `next.config.ts` for `/r/*`, also on the 404): `X-Robots-Tag: noindex,
  nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, plus `<meta name="robots">`. Found by hand-testing on a production build: a
  link with broken percent-encoding (`/r/%zz`) made Next answer a bare 500 before any page runs, which would have set "malformed" apart from
  "unknown"; `proxy.ts` now answers it with a 404 (a test covers it). With the echoed token masked, the 404 pages for a revoked token and an unknown
  43-character token are byte-identical; pages for other shapes differ only in the length of the echoed URL (the framework puts the requested path
  into the page payload).
- **UI:** technician card: "Начать работу" for an assigned job, the "Что сделано" form for a started one, read-only afterwards with the result;
  the card shows start/completion times; no report anywhere in the technician's UI. Dispatcher/admin card of a completed job: the summary and a
  "Отчёт для клиента" panel: link (from `APP_URL`), "Скопировать ссылку" (clipboard only), "Написать письмо" (a `mailto:` link with subject and
  text; nothing is sent), "Отозвать ссылку", "Выпустить новую ссылку", and the list of earlier (revoked) versions.

Tests (337 -> 392 in 24 files): `completion.test.ts` (start, complete, terminal state, visibility, races, rollback), `reports/service.test.ts`
(snapshot content and immutability, token, public lookup, HTML check, revoke/regenerate, roles and isolation, rollback, concurrency),
`proxy.test.ts`; slice 6 tests adjusted for the technician's view. Highlights:
- Isolation for every public function: `startWorkOrder`, `completeWorkOrder`, `createReportVersion`, `listReports`, `regenerateReport`,
  `revokeReport` (another organization and a missing id give the identical 404; nothing written, no audit); `getPublicReport` has no organization
  (the token is the credential): tokens of two organizations each return only their own snapshot.
- Only the assigned technician starts and completes; the other technician of the same organization gets 404 and nothing changes.
- Races on a real Postgres, forced with the row-lock helper (`collide`, now in `tests/helpers.ts`): complete vs cancel, double complete (one
  report, one audit pair), start vs cancel, start vs reassignment, double start, two regenerations, two revocations, revoke vs regenerate, plus free
  races checked against the audit trail. **Note:** "complete vs reassignment" cannot race, because reassignment is refused in `in_progress`; the
  nearest real race is start vs reassignment and it is covered; reassignment of an `in_progress` job is tested as a plain 409.
- The public page: `ReportDocument` rendered to HTML and scanned for every forbidden value (internal notes of customer, asset and work order, contact
  person, phone, customer email, technician email, manufacturer and model, `qr_token`, the report token, every id, any `@`, any UUID pattern).
- Rollback when the audit record fails (every audit insert; and only the `report_generate` one, proving all-or-nothing) and when the commit fails after
  the report row was inserted.

Assumptions and gaps (hypotheses: verify via interviews):
- Summary length 5-5000 characters and "required" are guesses; a real technician may want shorter or structured input (that is what slice 8 does).
- Whether customers want the technician's name on the report, the company name, the priority and the serial number is unverified.
- A link has no expiry; regeneration re-snapshots current data (the alternative is a plain new link with the old content).
- No customer-facing email address is stored on the report or used for `mailto:` (the dispatcher types the recipient).
- Cancelling an `in_progress` job is still allowed (the table says any non-terminal status); the technician then sees the cancellation notice.
- The "copy link" button needs a secure context or `localhost`; if the browser refuses, the link is also shown as text.
- The migration was applied to the dev database by `prisma migrate dev`; the manual check ran against the test database, so no data was created in the dev one.

Verification on 2026-12-14: `tsc --noEmit`, `eslint .`, `prettier --check .`, `pnpm build` clean. **Five consecutive full `vitest run` after the slice, no
stalls, 392 tests in 24 files green each time: 86, 90, 85, 85 and 87 s.** By hand against the test database (seeded, then truncated; the dev database
was not touched), HTTP and a phone-sized (375 px) browser: dispatcher assigns in the UI; technician starts, sees "Обязательное поле" on an empty
summary, completes; the card is then read-only with no report anywhere; dispatcher sees the link, copy and mail buttons; the public page opens
without a session, no horizontal overflow, headers as specified; revoke gives the 404, regenerate gives a new working link and kills the old one;
roles and other-technician / other-organization cases give the expected 403 / 404 / 409; a production build (`next start`) was used for the 404
comparison. The dev server was stopped by its process id and the test data and scratch files removed afterwards.

## Manual walkthrough on the dev database

```powershell
docker compose up -d
pnpm db:deploy
$env:SEED_PASSWORD = "choose-a-12+-char-password"   # or put it in .env
pnpm db:seed
pnpm dev                                            # http://localhost:3000, APP_URL in .env must match
```

1. **Dispatcher:** sign in as `dispatcher@sever-klimat.test`. Clients -> add a client (give it a phone, e-mail and notes), add a location, add an asset
   with a serial number and notes. Work orders -> new: pick the location and the asset, a title, a description, priority "Высокий". Open it.
2. Open "Назначить исполнителя", choose Данияр Ахметов, "Назначить". The status is "Назначена". Try reassigning to Руслан Омаров and back.
3. **Technician:** sign out, sign in as `technician@sever-klimat.test` (phone width, 375 px, in the browser's device mode). You land on "Мои заявки";
   the job is there. Open it: address, no assign or cancel controls. "Начать работу": status "В работе", "Начата" has a time.
4. Submit the "Что сделано" form empty: "Обязательное поле". Enter a text of a few sentences, "Завершить": status "Выполнена", the card is read-only,
   there is no report or link anywhere, and the list shows the job in the finished group.
5. As the technician try the other technician's job by URL: 404 (sign in as `technician2@...` and open a job of the first one).
6. **Dispatcher again:** open the same work order: summary, start and finish times, panel "Отчёт для клиента". "Скопировать ссылку" copies the link,
   "Написать письмо" opens your mail client with the link in the text (nothing is sent).
7. Open the link in a private window (no session): the report shows the client, location, address, asset and serial number, executor, times and the text;
   there is no phone, e-mail, note or description. Check the response headers in the developer tools: `X-Robots-Tag`, `Referrer-Policy`, `Cache-Control`.
8. Edit the client's name and the asset's name, reload the report: the report is unchanged (frozen).
9. "Отозвать ссылку": the private window now shows "Отчёт недоступен" (the same for a random address like `/r/` + 43 letters).
10. "Выпустить новую ссылку": a new link with "Версия 2" works, the old one stays dead, and the earlier version is listed as revoked.
11. Cancel and assign are refused for the completed job (the cancel form is gone; a direct API call gives 409).
12. Create a second job, assign it, and as the dispatcher cancel it: the technician's list shows it as "Отменена" with "Выезжать не нужно" and no reason.

## Slice 8: checklists (templates from the seed, attached to a work order, filled by the technician)

Before the slice (review of slice 7):
- **Tests of the auth module use the real scrypt: confirmed.** `auth/service.test.ts` creates its users through `signUp` and signs in through `login`;
  `auth/password.test.ts` calls `hashPassword` / `verifyPassword` directly; `seed/demo-data.test.ts` runs `seedDemoData` with its default (real) hash
  and logs every seeded user in. The placeholder hash exists in one place only, `seedDemoWorld()` in `tests/helpers.ts`, and no test file that uses
  it calls `login`, `verifyPassword` or creates a session (checked with grep over all ten such files).
- **Hostile paths on the public report page.** New `tests/public-report-http.test.ts` starts a real `next dev` (random port, its own build
  directory `.next-test` and a throwaway tsconfig, so a running `pnpm dev` does not collide and `tsconfig.json` is not rewritten by Next) and requests
  `/r/<script>alert(1)</script>`, `"><img src=x onerror=...>`, `<svg/onload=...>`, a `</script>` breakout, `%00`, a template-injection string, a line
  separator and a raw unencoded path. Every one answers 404 with the no-store / no-referrer headers, and the decoded payload or its dangerous fragments
  never appear in the body. What the framework does echo (the requested path in its payload) is percent-encoded; a payload with quotes but without angle
  brackets appears as data inside a JSON string and is inert. The server is stopped by its process id (`taskkill /T` on Windows) in `afterAll`.
  `next.config.ts` got two environment switches for this (`NEXT_DIST_DIR`, `NEXT_TSCONFIG`); the defaults change nothing.
- **Interview question number one** (reassignment in `in_progress`) is in the new section "Questions for customer interviews" above.

Goal: a dispatcher picks a checklist when creating a work order, the technician fills it in on a phone while the job is in progress (saved as they go),
completion checks the required items, and the answers appear in the customer report. No template builder, no photos, no PDF.

Done:
- **Prisma** (migration `checklists`): `checklist_template` (`organization_id`, `name`, `items` jsonb, `archived_at`; unique (organization, name)) and
  `checklist_result` (one per work order: `work_order_id` unique, `template_id` nullable (SET NULL), `template_name`, `items_snapshot`, `answers`,
  `submitted_at`, `created_at`, `updated_at`). The result keeps its own copy of name and items; the template link only records the origin.
- **Item schema** (`checklists/schema.ts`, Zod): `id` (`^[a-z][a-z0-9_]{0,39}$`), `label` (1-200), `type` `check | number | text`, `required`, `unit` (1-20, only for
  `number`); 1 to 50 items per template, ids unique within the template. Answer limits: a number is finite and within +/-1e9, a text is at most 2000
  characters (trimmed; an empty text means "no answer").
- **Seed:** two templates per organization, "Плановое ТО холодильной установки" (9 items) and "Диагностика кондиционера" (8 items), matched by name
  (a second run neither duplicates nor overwrites an edited one), validated with the schema before being written. **The content is invented, hypothesis,
  verify via interviews** (which items, which units, which are really "required"). There is no UI to create or edit templates; the dispatcher only chooses.
  An archived template cannot be chosen (the list shows active ones, and attaching one is 409 `template_archived`); there is no archive action yet either:
  `archived_at` is set by hand in the database.
- **Attaching** (`attachChecklist`, `setWorkOrderChecklist`, `PUT /api/work-orders/[id]/checklist`): at creation (`checklistTemplateId`, optional) the
  checklist is created in the same transaction as the work order; a dispatcher or admin can attach or replace it later **only before work starts**
  (`new`, `assigned`; otherwise 409 `checklist_locked`, also for completed and cancelled). Replacing resets the answers (there are none before start).
  The same template again changes nothing and writes no audit. The work order row is locked (`SELECT ... FOR UPDATE`) while attaching, so a replacement
  and a start cannot interleave: either the replacement lands before the start, or it is refused. There is no "remove the checklist" action (not asked for;
  to be added when someone needs it).
- **Snapshot:** later edits, archiving and even deletion of the template do not reach the work orders that already have a copy (tested by changing the
  template rows directly in the database); a new work order picks up the edited template.
- **Autosave** (`saveChecklistAnswers`, `PATCH /api/work-orders/[id]/checklist/answers`, body `{itemId: value}`): merged into the stored answers by item id;
  `null` (or an empty text) clears an answer; validated against the type from the work order's own snapshot (`check` boolean, `number` finite number, `text` string
  with the limit); an unknown id (including `__proto__`, `constructor`) or a wrong type rejects the whole patch with 400 and changes nothing. Only the assigned
  technician (others of the same organization, other organizations, missing ids and work orders without a checklist: the same 404), only in `in_progress`
  (before start and after completion or cancellation: 409 `invalid_status_transition`). Admin and dispatcher: 403. **Not audited** (it runs every few
  seconds); `updated_at` is refreshed. It takes the work order row lock, so it cannot interleave with the completion. Conflicts between two devices are not
  resolved: **the last write wins** (hypothesis, verify via interviews: do two people ever fill the same job at once?).
- **Completion** (`completeWorkOrder`): with a checklist, every required item must be answered. Otherwise 409 `checklist_incomplete`, `fields.missing` lists the
  ids of the unanswered items, and nothing changes (the check runs inside the completion transaction after it took the row lock, so the answers cannot move
  under it). A `check` answered "no" and a number 0 count as answered. `submitted_at` is set in the same transaction. The `complete` audit record's before/after
  carry a `checklist` block (template, item count, answers count, submitted time).
- **Report:** `reportSnapshot` got an optional `checklist` ({templateName, items: [{label, type, required, unit, answer}]}, no item ids, no template id).
  Version 1 and every regenerated version include the answers; reports created before this slice (no such key) still open and simply show no checklist.
  `schemaVersion` stays 1 because the change is additive. The public page shows the checklist section (labels, answers, "-" for unanswered optional items).
- **Audit:** `checklist_attach` (create or replace, before/after with template name and counts) and the `complete` record as above. Autosave is deliberately absent.
- **UI:** the new-work-order form has an optional "Чек-лист" select; the card shows the checklist read-only for everyone (technician before and after the work,
  dispatcher always) and a "Добавить/Сменить чек-лист" block for the dispatcher while the job has not started. The technician's screen for a started job is one
  form: the checklist (items 48 px tall; "Да" / "Нет" buttons for checks, a decimal keypad for numbers, the unit next to the field) and the summary. Autosave: a
  change is queued, sent after 300 ms (checks) or 800 ms (numbers, text), one request at a time, the indicator reads "Сохранение… / Сохранено". On a network
  error the typed values stay in the form and in the queue and are retried every 5 s, when the connection returns, when a field loses focus and before
  completion; a refusal by the server (not a network error) is shown and not retried. "Завершить" first flushes the queue (if that fails: "Чек-лист ещё не
  сохранён..."), then completes; missing items are highlighted with "Обязательный пункт" and the form scrolls to the first. **This is not offline mode:** a
  reload while offline loses the unsent values (hypothesis, verify via interviews: how often do technicians work without a signal, in basements and machine rooms).

Tests (392 -> 460 in 27 files): `checklists/schema.test.ts` (item and input schemas), `checklists/service.test.ts` (templates and roles, creation with a template and its
rollback, snapshot immutability, attach/replace and its limits, autosave rules and validation, completion rules, report content, public page HTML, races,
isolation), seed tests (two templates per organization, idempotency, invalid template), `public-report-http.test.ts`. Highlights:
- Isolation for every function: `listChecklistTemplates`, `getChecklist`, `setWorkOrderChecklist`, `saveChecklistAnswers`, and the in-transaction `attachChecklist`,
  `submitChecklist`, `reportChecklist` (another organization gets the same 404, or null/nothing, and nothing is written).
- Only the assigned technician writes; the second technician of the organization gets 404 and the row does not change; before start and after completion
  (and cancellation) the write is a 409 and the row does not change.
- Completion is blocked with the exact list of missing ids and leaves no report, no audit record and no `submitted_at`; the report contains the answers
  (and no ids); the public page contains labels and answers and none of the item ids, template id, token or any UUID.
- Rollback when an audit record fails (`checklist_attach`, `complete`, `report_generate`) and when the commit fails after the checklist was written.
- Races on a real Postgres (row-lock `collide` helper): start vs replacement (one consistent outcome), autosave vs completion (an answer is in the
  report exactly when its save succeeded, and the stored answers equal what the report froze), completion vs cancellation (a cancelled work order is never submitted).

Assumptions and gaps (hypotheses: verify via interviews):
- The two templates, their items, units and "required" flags are invented. A real company will want its own; a builder is the obvious next request.
- "Required" means answered: a check answered "no" counts. A technician who cannot measure something has no "not applicable" choice yet.
- No way to remove a checklist from a work order that has not started (only to replace it); no archive action for templates.
- Numbers are plain: comma or dot accepted in the form, no ranges ("pressure must be between ..."), no validation against norms.
- The checklist is shown to the customer in full, including items the technician left empty; whether a customer should see all of it is unverified.
- Autosave is last-write-wins, per item; there is no history of answers and no "who changed what" (the checklist is audited only at attachment and completion).
- A technician can open the checklist of a job before starting it (read-only preview); only the dispatcher's replacement is locked at start.

Verification on 2026-12-14: `tsc --noEmit`, `eslint .`, `prettier --check .`, `pnpm build` clean. **Five consecutive full `vitest run`, 460 tests in 27 files green each time:
123, 116, 116, 114 and 112 s** (slice 7 was about 86 s; the rise is the 68 new tests and about 10 s of starting `next dev` for the hostile-path test).
By hand against the test database (seeded, then truncated; the dev database was not touched), a phone-sized (375 px) browser and HTTP: the dispatcher creates a
work order with the template and sees the checklist; the technician starts, ticks, types numbers with a comma and a dot, and the indicator shows "Сохранено";
with the network cut (fetch rejecting) the typed values stay on screen, the indicator reads "Не сохранено: нет связи...", and after the connection returns they
are saved by themselves (checked in the database; no audit record for any autosave); completing with required items missing highlights exactly those items, filling
them completes the job; the completed card shows the checklist read-only; the public `/r/<token>` page shows it without overflow. Routes: PUT by a technician 403,
PATCH by a dispatcher 403, by the second technician 404, before start 409, replace after start 409 `checklist_locked`, unknown item 400, foreign Origin 403.

## Manual walkthrough on the dev database (slice 8)

```powershell
docker compose up -d
pnpm db:deploy        # applies the checklists migration
pnpm db:seed          # adds the two templates to organizations that already exist; existing users and templates are untouched
pnpm dev
```

1. **Dispatcher** (`dispatcher@sever-klimat.test`): Clients -> a location -> "Создать заявку". The form has a new select "Чек-лист" (without a checklist / Диагностика кондиционера /
   Плановое ТО холодильной установки). Choose "Плановое ТО...", save. The card shows the checklist with dashes (nothing answered yet).
2. On the card open "Сменить чек-лист", choose the other template, save: the list changes. Choose the first again. Assign Данияр Ахметов.
3. **Technician** (`technician@sever-klimat.test`, 375 px width): "Мои заявки" -> the job -> "Начать работу". Now the screen is one form: the checklist and "Что сделано".
   Tap "Да" on the first item, type `2,4` in "Давление всасывания": after a moment "Сохранено" appears. Reload the page: the answers are still there.
4. Cut the connection (developer tools, Network, Offline), type a temperature: the indicator turns red ("Не сохранено: нет связи..."), the value stays. Restore the connection: within
   5 seconds it says "Сохранено". (A reload while still offline would lose the unsent value: not offline mode.)
5. Fill "Что сделано" and press "Завершить" with required items empty: those items turn red ("Обязательный пункт") and the form scrolls to the first. Fill them, complete.
   The card is read-only and shows the checklist with the answers.
6. **Dispatcher:** the same card shows the answers; "Скопировать ссылку", open the link in a private window: the report has a "Чек-лист" section with labels and answers (no ids).
7. Replacing the checklist of a started or finished job is refused (the "Сменить чек-лист" block is gone; a direct PUT gives 409 `checklist_locked`).
8. In the database, change the name or items of the template (`UPDATE checklist_template SET items = ...`): the work orders created before keep their copy; a new one picks up the change.

## Slice 9: photos (storage, upload, authorized download, minimum on completion)

Goal: the assigned technician takes photos on the phone while the job is in progress; they are shrunk in the browser, stored behind a `Storage`
interface, shown only to people who may see the work order, listed in the frozen report and shown on the public report page; the checklist can demand
a minimum number of photos before the job can be completed.

Done:
- **Prisma** (migration `attachments`): `attachment` (`organization_id`, `work_order_id`, `uploaded_by_id`, `storage_key` unique, `content_type`, `size_bytes`,
  `caption`, `created_at` (`original_name` existed in this slice and was dropped afterwards: nothing used it); index on organization + work order + created) and `min_photos integer not null default 0` on
  `checklist_template` and `checklist_result` (copied into the snapshot, frozen with the items; a later template edit changes nothing).
- **Storage** (`platform/storage.ts`): interface `put / get / delete` with `LocalDiskStorage` below `STORAGE_DIR` (default `data/uploads`, in `.gitignore`, outside
  `public/`, so no file has a URL). A key is `{organizationId}/{yyyy}/{uuid}` and nothing else: the shape is checked on every call and the resolved path must stay
  inside the root, so a made-up key cannot escape it. Writes go to a temporary file and are renamed (no half files under a real key). `setStorage` lets tests use a temp dir.
- **Upload** (`POST /api/work-orders/[id]/photos`, multipart `file` + optional `caption`; `attachments/service.ts`): only the assigned technician and only in `in_progress`
  (other roles 403; another technician, another organization or a missing work order the same 404; not started / completed 409 `invalid_status_transition`).
  The type is decided from the first bytes (JPEG, PNG, WebP): anything else is 415 `unsupported_file_type`, whatever the name or Content-Type says; a text file called
  `.jpg` is refused and a PNG called `.txt` is accepted. At most 10 MB (413 `file_too_large`; the body is cut off while it streams, `platform/body.ts`) and 20 photos per work
  order (409 `photo_limit_reached`, re-checked under the row lock so two uploads racing for the last place cannot both win). The caption is cleaned
  (no control / invisible / bidi characters, 200 characters). The client's file name is not accepted at all (it was stored cleaned in this slice and the column was dropped later).
  Order: cheap refusals, then `put` of the file, then row + audit in one transaction; if the transaction fails for any reason the file is deleted again.
- **Download** (`GET /api/work-orders/[id]/photos/[photoId]`): admin and dispatcher see any work order of their organization, a technician only their assigned one; everyone else
  (second technician, other organization, wrong work order, malformed id, vanished file) gets the same 404. Headers: `Content-Type` from the detected type, `X-Content-Type-Options: nosniff`,
  `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`.
- **Delete** (`DELETE` on the same URL): assigned technician, `in_progress` only. Row and audit record in one transaction (under the work order row lock), then the file;
  if the file cannot be removed the deletion stands and an orphan file stays (logged; debt above). After `completed` photos are read-only.
- **Audit** (entity `work_order`): `photo_upload` and `photo_delete` with photo id, content type, size and photo count; never the file or its name.
- **Completion** (`submitChecklist`, same transaction and lock as before): fewer photos than `min_photos` is 409 `photos_missing` with `fields.needed` and `fields.uploaded`
  ("нужно / загружено"); together with unanswered required items it is `checklist_incomplete` carrying `missing`, `needed` and `uploaded`. Nothing changes on refusal.
  Without a checklist there is no minimum. Seed: planned maintenance asks for 2 photos, diagnostics for 1 (invented, verify via interviews; the seed does not overwrite templates that already exist).
- **Report:** the snapshot gets an optional `photos: [{id, caption}]` (upload order; schemaVersion stays 1, older reports have no key). `/r/[token]` shows them through
  `GET /r/[token]/photos/[id]`, which checks the token (live, not revoked) **and** that the id is in that version's snapshot, then reads the file for the report's own
  organization and work order. A revoked or unknown token, a malformed one, a photo of the same work order that is not in the snapshot, another work order's or organization's
  photo, and a missing id all answer the same bare `404 Not found`.
- **Phone side** (`components/photos/photo-uploader.tsx`, `lib/image-compress.ts`): `<input type="file" accept="image/*" capture="environment">`; the picture is decoded
  (`createImageBitmap`, EXIF orientation applied to the pixels), drawn on a canvas at most 1600 px on the long side and exported as JPEG (quality 0.85). Uploads go one at a
  time with an indicator ("Обработка…" / "Загрузка…"); a network failure shows "Не загрузилось", retries by itself every 5 s (five times), when the connection returns,
  and by a "Повторить" button; a refusal by the server shows its reason with "Убрать". Completing waits for pending photos. The preview is the compressed file at a CSS size
  (no server-side resizing, no `sharp`). Gallery of finished jobs and the public page use the same files.
- **Dependencies:** none added.
- **Dev server for a phone:** `pnpm dev:lan` (= `next dev -H 0.0.0.0`) and `DEV_ORIGINS` in `.env` (`allowedDevOrigins` in `next.config.ts`, dev only).

Verification of the privacy claim (EXIF): in the browser I built a 4000 x 3000 JPEG that carries an EXIF block with a camera make, GPS latitude / longitude tags and a marker
string, fed it to the real file input, and read back the bytes of the request body: the source file contained `Exif`, the marker and the make; the uploaded file (1600 x 1200,
30 KB) contained none of them and no APP1 segment, and neither did the file in the storage. The same page also showed that `crypto.randomUUID` does not exist on a phone
reaching the dev server over `http://<LAN address>` (not a secure context); the uploader does not use it.

Verification on 2026-12-14: `tsc --noEmit`, `eslint .`, `prettier --check .`, `pnpm build` clean. **Five consecutive full `vitest run`, 514 tests in 31 files green each time: 134, 136, 130, 132 and 139 s**
(460 -> 514 tests; slice 8 took 112-123 s). By hand against the test database (seeded, then truncated; the dev database got only the migration) in a 375 px browser and over HTTP:
upload with preview, retry after a simulated network failure, delete, completion refused with "Нужно фото: 2, загружено: 1", completion, read-only afterwards (delete and upload 409), the public
report with both photos, no horizontal overflow, 48 px controls; the photo URL by role: dispatcher, admin and the assigned technician 200; the second technician, another organization's admin and
technician 404; anonymous 401; a text file called `.jpg` 415; 11 MB 413; `../` ids 404. The same upload also worked from `http://<LAN address>:3000` (the LAN address) with `pnpm dev:lan`.

Tests: attachments schema (magic bytes, name and caption cleaning), storage (key shape, traversal), body limit, and the service (upload, limits, race for the last place, fake type,
path-traversal names, roles, second technician, isolation, state rules, rollback on commit failure and on audit failure, storage failure, delete with a failing file removal,
min photos incl. frozen snapshot, report snapshot, public route incl. revoked token, photo outside the snapshot and foreign ids, headers, audit trail).

### Assumptions and gaps (slice 9)

- Limits (10 MB, 20 photos, 1600 px, JPEG 0.85) and the seeded minimums are invented: **verify via interviews**. The client always sends JPEG; PNG and WebP are accepted by the server for other clients.
- The camera-first `capture` attribute is a guess about how technicians work; whether Android and iOS open the camera or a chooser is checked by the user on real phones.
- Only the assigned technician adds or removes photos, and only while the job is in progress; no dispatcher upload, no captions edit, no reordering, no thumbnails on the server.
- On the public page the global `/r/*` header `Cache-Control: no-store` (next.config.ts) wins over the route's `private, no-store`; it is the stricter of the two.
- A failed upload keeps its compressed file in memory only; a page reload while photos are still uploading loses them (same "not offline-first" stance as the checklist).
- Upload and download are not rate-limited (same gap as login, see slice 1).

## Manual walkthrough on the dev database (slice 9)

```powershell
docker compose up -d
pnpm db:deploy        # applies the attachments migration
pnpm dev
```

The seed does not overwrite templates that already exist, so give the existing ones a minimum once (psql, or any client):

```sql
UPDATE checklist_template SET min_photos = 2 WHERE name LIKE 'Плановое ТО%';
UPDATE checklist_template SET min_photos = 1 WHERE name LIKE 'Диагностика%';
```

1. **Dispatcher:** create a work order with "Плановое ТО..." and assign `technician@sever-klimat.test`.
2. **Technician** (375 px): open the job, "Начать работу". Under the checklist there is the "Фото" section: a caption field, "Добавить фото" and "Обязательных фото: 0 из 2".
3. Add a photo (on a computer a file chooser opens): it shows "Обработка…", then "Загрузка…", then a preview with "Удалить"; the counter becomes 1 of 2.
4. Answer the required checklist items and press "Завершить": the form says "Нужно фото: 2, загружено: 1". Add the second photo, complete.
5. The finished card (technician and dispatcher) shows the photos read-only; there is no way to add or delete (a direct request gets 409).
6. **Dispatcher:** copy the report link and open it in a private window: the "Фото" section shows both photos. Revoke the link: the page and a copied photo URL are both the same 404.
7. Check the storage: `data/uploads/<organization id>/<year>/<uuid>` files of a few hundred KB at most, no names, nothing under `public/`.

### Trying the camera on a real phone (local network)

1. Phone and computer on the same Wi-Fi (not a guest network: those often isolate clients). On the computer run `ipconfig` and take the IPv4 address of the Wi-Fi adapter
   (not the virtual adapters of Docker, WSL or Hyper-V).
2. In `.env` add `DEV_ORIGINS=192.168.*` (your address pattern). Leave `APP_URL` as it is: it only builds QR and report links, so a copied report link will say `localhost`;
   to open that link on the phone too, set `APP_URL=http://<LAN address>:3000` for this session (and put it back: QR stickers use it).
3. Start the server for the network: `pnpm dev:lan` (stop `pnpm dev` first, both use port 3000). The first time Windows asks to allow Node.js through the firewall: allow **private** networks only.
4. On the phone open `http://<LAN address>:3000`, sign in as the technician and open the started job. If the page loads but nothing reacts to taps, `DEV_ORIGINS` does not match the address.
5. Things to look at: does "Добавить фото" open the camera (Android Chrome) or the camera / library chooser (iOS Safari); is the photo upright; the time from shutter to "preview shown"
   (the shrinking happens on the phone); switch on airplane mode before adding one: it must say "Не загрузилось ... нет связи, пробуем снова…" and upload by itself after you switch it off.
6. Look at what was stored: the file under `data/uploads/...` is a few hundred KB; copy it, add `.jpg`, open its properties: no camera model, no location.

## Production readiness (2026-12-15, parts 0-2 of the deploy preparation)

Not a numbered slice: a block of work to make the app deployable. Decisions and trade-offs: ADR 0004 (platform), ADR 0005 (defaults).

### Delivered

- **Part 0.** Column `attachment.original_name` dropped by migration, with the name-cleaning code; LAN addresses removed from docs and
  from the (unpushed) history.
- **Part 1.** ADR 0004: Fly.io (one machine + volume + Managed Postgres); Node 26 is an Active LTS line, so the image uses it.
- **Sign-up gate.** `SIGNUP_ENABLED` (default false in production), 404 on `/signup` and the API. `pnpm bootstrap:admin`
  (password from a variable or generated, printed once; refuses when a user exists). `pnpm db:seed` still refuses in production;
  `pnpm db:seed:demo` needs `--i-understand-this-creates-demo-accounts` and `SEED_PASSWORD`.
- **Login throttle.** Table `login_attempt`, 5 attempts / 15 min per hashed e-mail + address, 429 + `Retry-After`, reset on success,
  identical answers for known and unknown e-mails, address from `X-Forwarded-For` only with `TRUST_PROXY=true`. 9 service tests,
  3 HTTP tests and 3 address-parsing tests on real Postgres.
- **Quota.** 500 photos per organization, 409 `organization_quota_reached`, serialized per organization by an advisory lock (3 tests, one with a race).
- **Headers.** CSP with a per-request nonce (no unsafe-inline/eval for scripts in production), `nosniff`, `Referrer-Policy`,
  `X-Frame-Options`, `Permissions-Policy`; HSTS left to the platform. Tested against a real `next dev` server (every `<script>` carries the
  nonce, a new nonce per request), and the `Secure` cookie flag in production is tested.
- **Image.** Multi-stage, Node 26.15 on Alpine, non-root, healthcheck, migrations as a separate command, no devDependencies. `prisma` and `tsx`
  are production dependencies (justified in ADR 0005); `shadcn` and `tw-animate-css` moved to devDependencies.
- **Local production run.** `docker compose -f docker-compose.prod.yml up --build`: migrations service, app, Postgres, uploads volume. Verified:
  health 200 and "healthy", process runs as `app` (uid 10001), bootstrap and demo seed run inside the container, `scripts/smoke.mjs`
  passes all 20 steps (login, work order, assign, start, photo, a fake `.jpg` refused, complete, public report and its photo, closed sign-up, cookie flags, CSP).
- **Backups.** `scripts/backup.sh`, `restore.sh`, `verify-restore.sh`; a real restore into a clean database was performed and compared (docs/operations.md).
- **CI.** `.github/workflows/ci.yml`: typecheck, lint, build, test on a Postgres service container. No deploy.
- **Deploy files.** `fly.toml`, `docs/deploy.md` (commands in order). Not executed: no Fly.io account or CLI on this machine.

### Numbers

- Tests: 561 in 39 files (was 514 in 31), all passing, run **without a `.env` file** (variables only, as in CI): 3 min 11 s locally. Typecheck, lint
  and `next build` are clean.
- CI run time: **not measured**, the workflow has not run on GitHub (nothing is pushed). Expect about 5-8 minutes: install, build and
  the 3-minute test run. Replace this line with the first real duration.

### Assumptions to verify

- Fly.io commands and prices come from the docs of 2026-12-15, not from a run. `fly mpg` flags in particular may differ.
- Whether the Developer Postgres plan (daily backups, pauses when idle) is enough for a demo, and whether the machine with 512 MB survives `next start`
  with photo uploads: measure on the first deploy.
- Limits (5 attempts, 15 minutes, 500 photos, 3 GB volume) are guesses: **verify via interviews** what real companies need.

## After the first deploy (2026-12-15)

The demo is live at https://serviceops-demo.fly.dev (Fly.io, Frankfurt, one machine, Managed PostgreSQL Developer, 3 GB volume). Demo
logins are in the README. Everything below was run and checked on that deployment unless it says otherwise.

- **Deploy.** `docs/deploy.md` now lists the commands that really worked. `scripts/smoke.mjs` passed all steps on the live URL (login, work order,
  assign, start, photo upload, a fake `.jpg` refused, complete, the report link opens without signing in, the public photo, a bare 404 for a
  wrong link, closed sign-up, cookie flags, CSP). Not tested: the camera on a phone.
- **Client address on Fly.** My `X-Forwarded-For` assumption was wrong (Fly puts the app's own address at its end); found by testing the
  throttle on the live app. Fixed with `CLIENT_IP_HEADER=fly-client-ip`, proven live (see ADR 0005, addendum). The first CI failure was also a real bug,
  not noise: `src/platform/storage.test.ts` scanned the whole `/tmp`, which is not readable on a GitHub runner; it now checks the places an
  escape would write to.
- **`demo:reset`.** Added, tested (5 tests incl. refusals) and run on the live demo; documented in `docs/operations.md`.
- **Always-on machine.** `min_machines_running = 1` in `fly.toml` (about $3.7 a month, ADR 0005); not effective until a card is on the account.
- **Standalone image.** `output: "standalone"` adopted: image 1.42 GB to 792 MB unpacked, 248 MB to 143 MB as Fly measures it, `fly deploy`
  3 min 02 s to 2 min 25 s. Migrations, `ops-script` (seed-demo, bootstrap-admin, demo-reset) and the smoke test pass on it, locally and on Fly.
  `parseWith` moved to `platform/parse.ts` so that the services do not import Next.
- **Tests.** 570 tests in 41 files. `pnpm test`: 550 tests, 2 min 16 s. `pnpm test:integration`: 20 tests (`next dev` and the ops scripts), 20 s.
  Together about 2 min 36 s on this machine (was 3 min 11 s for 561 tests before, measured with a `.env`-free environment). The split is clarity more than
  speed: the time is the 550 sequential tests on one real database; a database per worker would be the next step.
- **CI.** First run on GitHub (commit 1db466a): install 6 s, typecheck 4 s, lint 6 s, build 8 s, then the tests failed after about 1 minute because of the
  `/tmp` scan above (job 1 min 51 s in total). Green run on commit 79f727d: **2 min 11 s** in total (setup and Postgres container 15 s, install 6 s, typecheck 4 s, lint 6 s, build 9 s,
  `pnpm test` 52 s, `pnpm test:integration` 11 s). The GitHub runner runs the tests faster than this machine (52 s against 2 min 16 s).

## Slice 12: demo polishing (2026-12-15)

Goal: a person opens the link and, in two minutes and without instructions, sees the whole loop. Slice 11 (the PDF report) is **not**
part of this: it is postponed until the customer interviews (the plan table says why). Decisions: [ADR 0006](decisions/0006-demo-mode.md).

### Delivered

- **`DEMO_MODE`** (default off, `true` on the live deploy, the public password is the secret `DEMO_PASSWORD`). Only with it the login page shows three
  buttons (dispatcher / technician / administrator) that fill the email and the public password into the normal form (a plain GET form, no client
  code; the person still presses "Войти", so the throttle and the sessions work as usual), the app shows a "demo data" banner, and the dashboard a
  four-line tour. Strict: anything but `true`, or a missing/short password, means off, and `true` without a password refuses to start. Tests: unit tests of
  the switch, and a real server started with the mode off (also with `DEMO_PASSWORD` set) whose HTML and every script are searched for the buttons, the
  banner, the tour, the password and the demo account (nothing found), and with it on (found, only the three listed accounts can be filled in).
  A first version with a client component leaked the button texts into a shared script chunk; the test caught it and the buttons became a server-rendered form.
- **Demo world** (`src/seed/demo-world*.ts`): "Север Климат" with 5 customers, 12 sites, 24 assets, 20 work orders (3 new, 4 assigned, 3 in progress, 8 completed,
  2 cancelled), 7 of the completed ones with checklist answers, 15 generated photos, a report for each completed one (6 active, 1 revoked, 1 reissued with the old version revoked);
  "Алтын Холод" small (1 customer, 2 assets, 2 orders) to show isolation. Built through the real services; only timestamps are moved back (and the report
  snapshot times with them), so the history spans 40 days. Photos are drawn in code (`demo-photos.ts`, PNG via `node:zlib`, no dependency, no people, no text).
  `demo:reset` and `seed-demo` build it; `seed-demo` skips an organization that already has customers. 8 tests, incl. counts per status, reports, asset history, isolation, idempotence and reset.
- **Unhappy paths and basics:** Russian 404 (inside the app layout and outside it), 500 (`error.tsx`, `global-error.tsx`; shows only Next's short code, never the message),
  a loading skeleton for the app, empty lists with a hint and the action button when the role may (customers, sites, assets, work orders, "My work orders",
  asset history, the site picker of a new work order), a skip link, a labelled main menu, a visible keyboard focus on links, filters stacked on a narrow screen. The dashboard now shows
  counts by status (links into the filtered list) instead of the old placeholder. Component tests for the 404, 500 and empty state (`*.test.tsx` is now included by vitest).
- **Repo:** `LICENSE` (MIT); `.github` has only the CI workflow (no templates), unchanged: it already runs typecheck, lint, build and both test commands.
- **README:** 8 screenshots taken in the built-in browser on the live demo (`docs/images`, 800 px wide so that text stays sharp; the 375 px ones at 1:1), a mermaid
  diagram, key decisions with ADR links, "What I would do next", limitations. `docs/WALKTHROUGH.md` updated (Russian), with the answer to "what would you do differently
  and what is unfinished".

### Found on the live demo

- **Seeded photos broke uploads.** The first live `smoke` after building the world failed at "upload a photo" with a 500 (`EACCES` in the uploads volume): `fly ssh console` and
  `fly machine exec` run as root, so the world's photo directories were root-owned and the app (user `app`) could not write into them. Fixed in `scripts/ops-script.sh` (a root caller
  is dropped to `app` with `su-exec`, like the server's entrypoint does); after the fix `demo:reset` and the full smoke test pass on the live URL. No automated test covers it (it needs the
  image and a root shell); the live smoke test is what caught it.
- **CI found a second real gap.** The first CI run of the slice failed in `pnpm test:integration`: `seed-demo` died halfway ("APP_URL: is required", the demo world contains report links)
  on a machine without a `.env` file; locally the script had loaded my `.env`, so it passed. Now `seed-demo` and `demo:reset` refuse at the start without `APP_URL`, the test passes it
  explicitly, uses a temporary `STORAGE_DIR` (it had written photos into `data/uploads`) and a new test covers the refusal.
- `fly ssh console` timed out ("tunnel unavailable") during this slice; `fly machine exec` works through the API (documented in docs/deploy.md).

### Numbers

- Tests: 593 in 44 files (`pnpm test`: 570 in 2 min 27 s here; `pnpm test:integration`: 23 in about 40 s). Typecheck, lint and `next build` clean.
- Checked at 375 px (login, technician list and checklist, work order list and card, 404) and at 800 px (dashboard, list, card, report, asset page) in the browser pane. Later checked at 1280 px
  too (the pane can emulate that width; its screenshots are scaled down to 800 px wide, but the layout is the 1280 one): login, dashboard, work order list, card and the customer report.
  One real problem was found and fixed: the header and the menu hugged the left edge while the content sat in a centred `max-w-3xl` column; they now share the column.
  The demo organization name reads "Север Климат" on the dashboard, the list, the card and the report.

### Assumptions and gaps (slice 12)

- The tour (four lines) and the demo data are guesses at what makes the loop obvious: **verify via interviews** with the first people who open the demo (what they clicked first, where they got stuck).
- The demo password is in the README and in the login form's field after a button press: fine for fictional data, wrong for anything else; the switch must never be on for real data.
- The generated pictures are schematic drawings; a real technician's photos (blur, light, EXIF) are not represented.
- A reset removes what visitors created; no per-visitor data separation exists.
- Not tested: a screen reader (labels and roles were added and read from the accessibility tree only), and the 500 page in a browser (covered by a component test, not by forcing a failure).


## Admin tools (2026-12-16): users, template editor, demo restrictions, backups, release retry

Not hypotheses: a real company cannot use the product without them. PDF, offline, SLA and inventory were **not** touched.

### Delivered

- **Users (admin only)**, `src/modules/users` + `/users`, `/users/new`, `/users/[id]`, `/account`. List, create (email, name, role) with a generated temporary password
  shown **once** (not logged, not audited, `Cache-Control: no-store`), deactivate, reactivate, change role, reset password (new temporary password, all sessions revoked), change your own
  password (needs the current one; other sessions revoked). `must_change_password` for new and reset users: until they choose their own password `requireAuthApi` answers 403
  `password_change_required` and `requireAuthPage` redirects to `/account`. Limit of 50 active users (constant). Rules: not yourself, not the last active admin (also for a role change),
  a technician with a work order **in progress** cannot be deactivated (409 with the numbers), with only `assigned` ones can: the work order list and card show «исполнитель неактивен»
  and the list has a filter (`/work-orders?assignee=inactive`) to reassign. Audit: create, deactivate, reactivate, role change, password reset, password change (no passwords or hashes).
- **Checklist template editor** (admin and dispatcher), `src/modules/checklists/templates.ts` + `/templates`: create, edit, archive, restore; items check/number/text, required, unit
  (numbers only), reorder, delete, `min_photos`; at most 50 items, validated by the existing item schema; names unique per organization (archived ones count). Editing never touches the copies
  in existing work orders (tested through `getChecklist`); an archived template cannot be chosen for a new work order. Audit entity `checklist_template`: create, update, archive, restore.
- **Demo restrictions**: in `DEMO_MODE` and for demo organizations (`organization.is_demo`) password change, reset, role change, deactivation, reactivation and creation return 403
  `demo_restricted`, and the UI shows a note instead of the controls; a test per operation in both modes. The template editor stays open; `demo:reset` recreates the templates.
- **Backups** (docs/operations.md, "What Fly keeps", checked 2026-12-16 against Fly's documentation and the project's own `flyctl` output): Managed Postgres on the Developer plan
  keeps one full backup a day for one day and has no point-in-time restore; volumes keep a daily snapshot for 5 days (1-60). The `uploads` volume had no snapshot yet: its retention was raised
  to 30 days and one snapshot requested by hand. The database side stays **debt** (see below).
- **Release command** retries `prisma migrate deploy` when the database is unreachable (P1001/P1002), 5 attempts with pauses of 5/10/20/40 s; any other failure stops at once (ADR 0007, 4 tests).
- ADR 0007 (retry), ADR 0008 (user administration and demo restrictions); README, WALKTHROUGH (section 15), operations.md and INTERVIEWS.md (Г-12 updated, Г-21..Г-24 added) updated.

### Assumptions to verify via interviews

- Who writes checklists (admin or dispatcher, not technician) and whether three item types are enough (Г-12, Г-21): **verify via interviews**.
- Who creates employees, how passwords reach them (a temporary password handed over in person or by messenger), the 50-user ceiling (Г-22): **verify via interviews**.
- Deactivation rules and what happens to an ex-technician's work (Г-23), role changes in place (Г-24): **verify via interviews**.
- Decisions made here without a customer: the limit counts active users; an admin cannot reset their own password; an admin may demote themselves if another active admin exists;
  reactivation is also blocked in the demo.

### Gaps and technical debt (open after the debt-closing stage)

- **`DEMO_MODE` applies to the whole deployment.** On the Fly app `serviceops-demo` every user-administration operation is refused for everybody (and so is the operator reset command), so a **real pilot needs a separate Fly app** (own database, own volume, no `DEMO_MODE`), not a second organization in the demo.
- **Template edits: the last write wins.** Two people editing the same template at the same moment: the second waits for the row lock and overwrites the first; both are audited; there is no "somebody else changed this" warning.
- **Database backups on the Developer plan:** at most the newest daily backup, no point-in-time restore; nothing runs `scripts/backup.sh` on a schedule for the Fly demo. No restore rehearsed on Fly itself.
  A real customer needs a higher plan or a scheduled off-site dump.
- `is_demo` is not backfilled for organizations that existed before the admin tools stage; the live demo is covered by `DEMO_MODE` and `demo:reset` recreates the organizations with the flag.
- The retry in the release command is tested against a stand-in for Prisma and the error text Fly showed; the real transient failure is not reproducible on demand.
- Checked by eye at 375 px (create user + temporary password, forced change page, template editor with validation errors, template list) and 1280 px (user list); not every new page at both widths.

### Numbers

- 66 files changed, +3396 / -75 lines against the commit before this stage (`6f3bcdd`, code, tests and docs).
- Tests: 679 in 50 files (`pnpm test`: 655 in 46 files, about 3.5 min here; `pnpm test:integration`: 24 in 4 files, also run without a `.env` as CI does). Typecheck, lint and `next build` clean.

## Debt closing (2026-12-16)

Closed three debts that the admin tools stage had recorded:

- **Recovery for a lone admin.** `pnpm admin:reset-password` (`prisma/admin-reset-password.ts`, service `resetPasswordByOperator`): `RESET_EMAIL` and `RESET_ORGANIZATION` (the exact name; both required),
  one existing **active** user, a new temporary password printed once, all sessions revoked, `must_change_password` set, an audit record with a null actor (`via: operator_command`) and no password in it.
  Refuses for demo organizations and wherever `DEMO_MODE` is on (so, as the app is deployed now, **also on the live demo**: there the command can only be shown refusing), for an unknown or inactive user. Run inside the container: docs/operations.md.
  Tests: 7 service tests on real Postgres, 2 script tests (output, one-time print, sessions, refusal).
- **Throttle on current-password guesses.** `changeOwnPassword` reuses the login limiter with its own key (user + client address, namespaced so it does not share a counter with the login): 5 calls in 15 minutes, then 429 with
  `Retry-After` (also for the right password); a successful change resets the count. The demo refusal comes first and is not counted. 5 service tests, 1 HTTP test.
- **`startWorkOrder` and deactivation.** The start locks the work order row and then the user row (`FOR SHARE`) and refuses an inactive or no-longer-technician account with 409 `assignee_inactive`; the deactivation already locks the
  technician's work orders first, so whichever reaches the work order first wins and the other gets a 409. The check is a separate statement, not a subquery in the UPDATE, because a subquery keeps the snapshot of the statement's
  start and would not see a deactivation that committed while the UPDATE waited. Tests: two deterministic ones, and a race test on real Postgres (8 rounds with both operations queued on the same row lock; the invariant
  "started work held by a switched-off account" never holds).
- **A deadlock found by that race test and fixed:** the organization lock of the admin operations was `FOR UPDATE`, which blocks the foreign-key check (`FOR KEY SHARE`) that the audit insert of a work order change makes: a
  deactivation waiting for the work order and a start holding it while writing its audit record deadlocked (40P01, a 500). The lock is now `FOR NO KEY UPDATE`: admin operations still serialize among themselves.
  The same deadlock was possible in the previous stage's code.

Documentation: operations.md (the command), ADR 0008 (consequences updated), INTERVIEWS.md (Г-22 changed, Г-25 added).

### Numbers (debt closing)

- Tests: 697 in 51 files (`pnpm test`: 670 in 47 files; `pnpm test:integration`: 27 in 4 files, also without a `.env`). Typecheck, lint and `next build` clean.

## Landing page and pilot requests (2026-12-16)

The demo becomes a page that sells a pilot. Everything customer-facing below is a hypothesis (**verify via interviews**).

- **`/` for visitors** (signed-in users still go to `/dashboard`): Russian, no statistics or invented numbers. The problem of a service company, four capabilities that really work
  (work order and assignment, checklist and photos on the phone, customer report by link, asset history and QR), three real screenshots from the demo (re-encoded, 18-42 KB each),
  an honest "what to know now" list (needs internet, no PDF, no integrations), the pilot section (free, 30 days, first 3 companies; included / not included; "ищем компании", no promised result),
  contacts and the form. "Посмотреть демо" goes to `/login`, whose demo buttons exist only in `DEMO_MODE`; the page itself shows no demo text or password in either mode (tested on a real server with the mode on and off).
- **`/privacy`**: what is collected, why, **12 months by default (an assumption, not a legal opinion)**, where it lives, deletion on request via the owner's contacts. No cookies and no third-party scripts anywhere on the public pages (the CSP allows none).
- **Contacts** from `LANDING_WHATSAPP`, `LANDING_TELEGRAM`, `LANDING_EMAIL` (`getLandingContacts`): a phone becomes `wa.me/<digits>`, a username `t.me/<name>`, a valid e-mail `mailto:`; empty or malformed means hidden, and an invalid value cannot break out of an attribute (tested).
  They are secrets of the deployment, not in the repository. **Until the owner sets them, the live page shows no contact block.**
- **Form and `lead` table** (ADR 0009): `lead` has no `organization_id`, no foreign keys and no trace of the visitor (no address, no user agent). Zod (name 2-100, company 2-150, a loose phone, one of four ranges, comment up to 1000, consent literally true),
  a honeypot, the Origin check, **3 requests per client address per hour** through the login limiter (generalized to `reserveAttempt(key, {max, windowSeconds})`), **a cap of 500 rows** under an advisory lock (429 `leads_full`, nothing written; a two-request race
  for the last place is tested). No read API and no UI: `pnpm leads:list` (marks rows older than 12 months) and `pnpm leads:delete <id>` (id mandatory), run inside the container (docs/operations.md). A test scans the source tree so that nothing else can touch the table.
- **Indexing:** `robots.txt` allows `/$` and `/privacy$` only, the sitemap lists these two, every other route carries `X-Robots-Tag: noindex, nofollow` (the proxy for pages, `next.config.ts` for the API); a real-server test checks ten routes.
  Metadata: `lang="ru"`, title, description, Open Graph with a 1200x630 image, Twitter card, canonical, an SVG icon.
- **Docs:** ADR 0009; `docs/PILOT.md` (stages 0-5, Fly cost with a check date, the honest list of what the product cannot do yet); `docs/pilot-metrics.sql` (nine read-only queries, run by `tests/pilot-metrics.test.ts` on the demo world on every test run);
  INTERVIEWS.md (how leads and answers to outreach become records, new hypothesis Г-26); README and operations.md (commands, variables).
- Also: the unreachable `ambiguous_user` branch of `admin:reset-password` was removed (addresses are unique globally; commit `a283c58`). The image now copies `public/` (the standalone output does not include it).

### Assumptions to verify via interviews

- That a free 30-day pilot with these exclusions is what first companies accept, and that they pay afterwards (Г-26). The ranges 1-5 / 6-20 / 21-50 / 50+ are guesses (Г-22).
- Retention of 12 months for requests; 3 requests per address per hour; a cap of 500 rows: all numbers chosen without data.
- That companies reach the page through messages that the owner sends, so conversion cannot be measured by analytics (there is none, on purpose): it is counted by hand (INTERVIEWS.md).

### Gaps and technical debt

- **Every deployment serves the landing page,** including a future pilot customer's own app; there is no switch to turn it off (no consumer yet).
- **Retention is manual:** nothing deletes old leads by itself (no scheduler in Phase 1); `leads:list` marks them.
- **A shared counter when the client address is unknown** (`TRUST_PROXY` off): three requests an hour for the whole site. On Fly the address is known.
- The form has no CAPTCHA (a honeypot, a per-address limit and the cap instead); a determined script with many addresses can fill the 500 rows, and then the form answers 429 until the operator deletes some.
- The pilot guide describes a separate Fly app and its cost but creates nothing; the cost figures come from Fly's pages on the check date (the per-GB volume rate came from a Fly blog post and is not on the pricing page).
- Checked by eye at 375 px and 1280 px (landing, form with errors and success); `/privacy` by text and by the integration test only. No horizontal scroll at 375 px.

### Numbers (landing page and pilot requests)

- 47 files changed, +1990 / -21 lines against the commit before this stage (`1850392`, code, tests, docs and four pictures).
- Tests: 734 in 57 files (`pnpm test`: 695 in 51 files, about 4 min here; `pnpm test:integration`: 39 in 6 files, also run without a `.env` as CI does). Typecheck, lint and `next build` clean.
- Live image `main-fd85f8d`; smoke passed, a test request through the live form was stored, listed and deleted with the ops commands, and `demo:reset` was run afterwards.

## Funnel without third-party analytics (2026-12-16)

Measures where visitors come from and what converts, with no cookie, no script from another origin and no stored identifier. All numbers are indicative; the channels and message texts are hypotheses (**verify via interviews**).

- **`?src=<label>` on `/`**: letters, digits and hyphens, 1-20 characters (lower-cased); anything else, including a repeated parameter, is ignored (never an error). The label is passed to the form as a hidden field (not a cookie) and stored in `lead.src` (nullable). `leads:list` shows it.
- **`landing_visit`** (day UTC, src, count; primary key day + src; global like `lead`, no `organization_id`, no foreign keys): the landing page adds one with a single atomic UPSERT when it is rendered for somebody who is not signed in. Nothing about the visitor is stored or sent anywhere.
  Not counted: User-Agent containing `bot`, `crawler`, `spider`, `preview`, `facebookexternalhit`, `whatsapp`, `telegrambot` (`BOT_USER_AGENT_MARKERS`, a test checks the list and a dozen real strings) and prefetch requests (`Sec-Purpose`, `Purpose`, `X-Purpose`, `X-Moz`, `Next-Router-Prefetch`).
  At most 50 labels per day (the rest are counted as `other`), so invented labels cannot grow the table; a counter failure is logged without data and never breaks the page (tested by renaming the table).
- **`pnpm funnel`** (`prisma/funnel.ts`, read-only): visits, requests and conversion by day and label, then totals by label. Run inside the container (docs/operations.md, "Funnel").
- **`/privacy`** now mentions the label and the anonymous counter. The isolation scan (`tests/leads-isolation.test.ts`) covers `landing_visit`; the landing page and `prisma/funnel.ts` are on its allowlist.
- Docs: ADR 0009 addendum, operations.md, INTERVIEWS.md (labels `wa1`, `wa2`, `tg1`, `2gis1`, how to read the funnel), PILOT.md (links with labels), README.
- Tests: label parsing (valid, hostile and repeated values), the bot and prefetch rules, the atomic counter under 25 simultaneous visits, the 50-label limit, the label stored with a request, funnel joins and formatting, the ops command (and that it changes nothing), and a real server: counting by label, bots, previews and prefetches not counted, `/privacy`, `/login`, pictures and a signed-in person not counted, no cookie set.

### Assumptions and gaps

- **A visit is a render of `/`, not a person:** a reload counts again, the owner's own visits count, a program that hides its User-Agent counts, and a client-side navigation back to `/` from `/privacy` counts as a new visit without the label. Reading rule: no conclusions from fewer than about 30 visits per label (INTERVIEWS.md).
- **A real router prefetch is only recognised on its RSC request** (Next shows `Next-Router-Prefetch` to the page only then); checked on a real server with the headers the router sends. A browser's own speculative prefetch is recognised by `Sec-Purpose`.
- Days are UTC, not Almaty time: a request at 01:00 local belongs to the previous day.
- Leads are matched to visits by label and day only; there is no way to follow one person (on purpose).
- There is no unlabelled-vs-labelled warning and no chart: a table of text from a command is the whole interface.

### Numbers (funnel)

- 27 files changed, +743 / -15 lines against the commit before this stage (`dc08508`, code, tests and docs; this numbers note itself not counted).
- Tests: 756 in 58 files (`pnpm test`: 712 in 52 files; `pnpm test:integration`: 44 in 6 files, also run without a `.env` as CI does). Typecheck, lint and `next build` clean.

## Phase 1 final stage (2026-12-17): print version, export, CSV import, freeze (v1.0.0)

Closes the list and freezes the version. After this the code changes only for bugs and for what real users' data asks for.

### Delivered

- **Print version of the report** (`/r/<token>`): button "Печать / сохранить как PDF" (`window.print()`, hidden in print), A4 with margins, a running head "organization · work-order number" on every page and "Стр. N из M" at the bottom
  (CSS paged media: the head is a custom property written into a `<style>` from the snapshot with the string escaped, `@page { @top-left }`), checklist rows, definition-list items and photos with `break-inside: avoid`, photos at most the page width and 85 mm high,
  photos loaded eagerly so a printed page never lacks a lazy image. Verified by printing to PDF in headless Edge: a 2-page report, then a stress report (36 checklist rows, 9 photos, 4 pages), every page looked at. A server-side PDF stays deferred (ADR 0002 addendum, README).
- **`pnpm org:export`** (`prisma/org-export.ts`, `src/modules/org-export`): `ORGANIZATION` (exact name) and `OUT_DIR` (new or empty) are required, there is no mode without a filter. CSV files (customers, locations, assets, work orders, checklist results one row per item, users, audit log, photos), `photos/`, `manifest.json`
  (format, version, date, organization, counts, size and SHA-256 of every file, missing photos). UTF-8 with BOM, `;`, CRLF; values starting with `= + - @`, tab or CR get a leading apostrophe. One repeatable-read transaction. Never exported: password hashes, sessions, asset QR tokens, report tokens (users are selected by an explicit column list).
  Exit code 1 and a named list when a photo file is missing. Documented in operations.md and PILOT.md.
- **CSV import** (`src/modules/imports`, `/api/imports/[kind]`, page `/import`, nav entry for admin and dispatcher): own reader in `src/platform/csv.ts` (no new dependency: quotes, doubled quotes, line breaks inside quotes, BOM, `;`/`,`, UTF-8 strictly decoded first, then Windows-1251 only if the non-ASCII text reads as Russian; UTF-16, DOS 866 and binary data are refused).
  Check mode writes nothing and is allowed in the demo; commit mode is `assertNotDemo` + one transaction under an organization lock (duplicate check, the 20-a-day limit and the write cannot go stale), one audit record `import` with kind, rows, created, skipped. Row errors are (row as a spreadsheet numbers it, column title, reason code);
  at most 200 are listed, the totals are exact. Limits are constants: 1 MB, 1000 rows, 20 per day. Templates (three, UTF-8 BOM, two example rows) come from the same column definitions the import reads.
- **Freeze:** CHANGELOG.md, README "Status", the Phase 2 backlog below, README links to documents checked.

### Assumptions to verify via interviews

- The customer's lists are spreadsheets that can be saved as CSV with these columns (INTERVIEWS Г-27); that an asset is found by customer + location name and a duplicate is the same serial number at the same location.
- A pilot customer does not need a button to export their own data (Г-28) and the printed report is enough without a server PDF (Г-29).
- Undoing an import by archiving rows one by one is acceptable.

### Gaps and technical debt

- ~~Imported assets have no audit record each.~~ Closed in 1.0.1 (see below): every created row has its own `import_create` record.
- **The print head and page numbers need CSS margin boxes** (Chrome, Edge); Firefox and Safari print the content without them. Not checked in other browsers or on a phone's print dialog.
- **The import counts rows by the file's records, not lines;** a cell with a line break is one row. Rows are matched by exact normalized name: "ООО Ромашка" and "Ромашка ООО" are different customers.
- **The 20-a-day limit counts audit records** of committed imports (a record disappears with a rollback, so a failed import does not use a slot); a check does not count and is not limited except by the size and row limits.
- **The export of a very large organization is built in memory** (counts in the thousands are fine; tens of thousands of audit rows were not tried).
- Checked at 375 px and at 1280 px: the import page (check with errors, duplicates, load); not the print version on a phone.

### Numbers (Phase 1 final stage)

- 36 files changed, +3063 / -29 lines against the commit before this stage (`e0e9e1c`): about 1530 lines of code, 1340 of tests and 200 of docs (this numbers note itself not counted).
- Tests: 836 in 63 files (`pnpm test`: 789 in 56 files; `pnpm test:integration`: 47 in 7 files, also run without a `.env` as CI does). Typecheck, lint and `next build` clean.
  New: the CSV reader and writer (15), the printable report (4), the export (10 + the command), the import service (47) and over HTTP on a real server (2).
- No new dependency (the CSV reader is 140 lines and is tested for quotes, line breaks in quotes, encodings and the formula guard).

## Phase 2 backlog

A reference list, not a to-do list: nothing here is started, and every item says what it waits for. Phase 2 is driven by pilot feedback.

1. **Server-side PDF report.** Print from the browser exists. Блокируется: нет данных рынка (хотят ли получатели отчёта файл, а не ссылку и печать: Г-29).
2. **Mobile app and offline mode.** Блокируется: нет клиента с реальными данными (работают ли техники без связи, в подвалах и холодильных камерах: Г-04).
3. **SLA engine** (response and repair deadlines, escalation). Блокируется: нет клиента с реальными данными (какие сроки реально записаны в договорах и кто за ними следит).
4. **Planned maintenance** (schedules, recurring work orders). Блокируется: нет клиента с реальными данными (как компания сейчас планирует ТО и по каким периодам).
5. **Inventory** (parts, stock, consumption on a work order). Блокируется: нет данных рынка (нужен ли учёт запчастей именно в этом продукте, а не в 1С или таблице).
6. **1C integration.** Блокируется: нет клиента с реальными данными (какая конфигурация 1С, что и в какую сторону переносить).
7. **QR token reissue** (an admin action that replaces a lost or leaked token and writes an audit record). Блокируется: нет клиента с реальными данными (теряются ли наклейки и сколько их).
8. **Backup schedule to external storage** (a scheduled dump copied off the host; restore rehearsed on Fly). Блокируется: нет клиента с реальными данными (нужна реальная база, которую жалко потерять, и решение владельца о плане Fly).
9. **Limits** (photo quota, 50 users, import sizes, request rates) tuned to real use. Блокируется: нет клиента с реальными данными (сколько фото, людей и записей на самом деле).
10. **CAPTCHA on the landing form.** Блокируется: нет данных рынка (сколько спама придёт, пока форма видна только по ссылкам с метками; сейчас хватает лимита заявок).
11. **Kazakh language** (UI and report). Блокируется: нет данных рынка (просят ли целевые компании интерфейс на казахском).

## v1.0.1 (2026-12-18): the import audits every created row

### CI of the commit behind the `v1.0.0` tag

Checked on GitHub (the Actions page and the tag page): the tag `v1.0.0` points to `7c96780`, and **CI run #20 on `7c96780` passed (5 min 54 s)**. The commit before it, `b4b091b` (the first one of the stage's end), **failed** (#19, 49 s):
`prettier --check` did not know the new `CHANGELOG.md` (it was written after the last local `pnpm lint`). Fixed in `7c96780` (`CHANGELOG.md` joins the hand-written documents in `.prettierignore`) before the tag was made; the live demo was redeployed on that same commit.
Lesson kept: `pnpm lint` is run again after the last documentation edit, not before it. A push of a tag starts no CI run of its own (the workflow runs on branch pushes).

### Delivered

- **An audit record per created row** of an import: `entity_type` customer, location or asset (the first two are new audit entity types), `action = import_create`, `before` null, `after` = the fields of an ordinary creation plus `importId` (never the QR token; a test compares an imported asset's record with the one `createAsset` writes: same keys, same values).
  One summary record `import` as before, now with the same `importId` (it is its `entity_id` and in `after`). Skipped duplicates and rows with errors write none. All in the import's transaction: a failure of the batch, of the summary or at COMMIT rolls back rows and records together (tested for all three).
- **Batches:** `createManyAndReturn` per table (the ids come back) and `recordMany` (new in the audit module: one `createMany`, same validation and redaction as `record`).
- **Measured** (test database, a laptop, two runs): 1000 customers 660-810 ms, 1000 locations 570-600 ms, 1000 assets (the widest rows, about 12 000 parameters) 720-790 ms, **each with 1000 audit records**, against a transaction timeout of 60 s and PostgreSQL's limit of 65 535 parameters per statement. A test keeps the three imports under 20 s each on any runner.
- Docs: new [ADR 0010](decisions/0010-csv-import-and-its-audit.md) (the first import had no ADR), WALKTHROUGH section 6, operations.md, README, INTERVIEWS Г-27 (one more question: does the customer need to see who loaded which list).

### Assumptions and gaps

- **`importId` lives in `after` (JSON),** not in its own column: finding the rows of one import is `after->>'importId' = '<id>'`, a scan of the organization's audit rows (no index). Hypothesis: that query is rare; if it is not, it becomes a column with an index.
- **An import of 1000 rows adds 1001 audit rows;** 20 imports a day can add 20 000. Nothing prunes the audit log (no retention rule yet: **verify via interviews** how long customers must keep history).
- Customers and locations created **by hand** are still not audited (only imports audit them); not part of this change.
- Records written by the 1.0.0 import (one summary record per import, nothing per row) stay as they are: they exist only on the test database and on the demo, where imports are refused, so nothing real was affected.

### Numbers (v1.0.1)

- 6 files changed, +402 / -14 lines of code and tests against `v1.0.0` (about 117 of code, 285 of tests; the docs of this stage are not counted).
- Tests: 847 in 63 files (`pnpm test`: 800 in 56 files; `pnpm test:integration`: 47 in 7 files). Typecheck, lint and `next build` clean.
