# Changelog

ServiceOps, by project stage (not by semantic-version release: there was one deployable thing the whole time, the live demo).
Dates are when the stage was done. Details, numbers and open gaps of every stage are in [docs/PROGRESS.md](docs/PROGRESS.md).

## v1.0.1 (2026-12-18): the import audits every row

- **CSV import writes an audit record per created row** (customer, location, asset): `import_create`, `before` null, `after` with the fields of an ordinary creation (never the QR token) and a common `importId`;
  plus the summary record of the import with the same `importId`. Skipped duplicates write none. Everything in the import's own transaction, inserted in batches: 1000 rows with 1000 audit records take under a second.
  ADR 0010 describes the decision. Customers and locations get audit entity types for it.
- CI result of the commit behind the `v1.0.0` tag recorded in PROGRESS.

## v1.0.0 (2026-12-17): Phase 1 complete

Last stage of Phase 1. From here the code changes only for bugs and for what real users' data asks for.

- **Print version of the customer report:** button "Печать / сохранить как PDF", A4, the organization and work-order number as a running head, page numbers, checklist rows and photos never cut by a page break.
  A server-side PDF is deferred until real demand (ADR 0002 addendum).
- **`pnpm org:export`:** one organization's data (customers, locations, assets, work orders, checklist answers, users without credentials, audit log) as Excel-friendly CSV, the photos, and a manifest with counts and checksums.
  Never passwords, tokens or QR codes; formula-injection safe.
- **CSV import** of customers, locations and assets for admins and dispatchers (page "Импорт"): templates, a check before any write, all-or-nothing load, duplicates skipped, UTF-8 or Windows-1251, limits of 1 MB / 1000 rows / 20 a day, one audit record per import, read-only in the demo.
- This changelog, the README status and the Phase 2 backlog with what each item waits for.

## Funnel without third-party analytics (2026-12-16)

- `?src=<label>` on the landing page, stored with the request; an anonymous per-day visit counter (no cookies, no identifiers, bots and prefetches not counted); `pnpm funnel`.

## Landing page and pilot requests (2026-12-16)

- Public landing page and privacy page, the pilot request form into a global `lead` table that no tenant code can read, `pnpm leads:list` / `leads:delete`, the pilot runbook ([docs/PILOT.md](docs/PILOT.md)) and the interview material ([docs/INTERVIEWS.md](docs/INTERVIEWS.md)).

## Debt closing (2026-12-16)

- Operator recovery command for a lone admin who lost the password, throttling of the own-password change, an inactive assignee cannot start work, organization lock fixed so it no longer blocks audit foreign keys, retry of the release command, what Fly keeps as backups.

## Admin tools (2026-12-16)

- User administration (create with a one-time temporary password, deactivate, reactivate, change role, reset password, forced change at first sign-in, 50 active users), checklist template editor, demo restrictions (`DEMO_MODE`, demo organizations), backup and restore scripts with a rehearsed restore.

## First deploy and demo polishing (2026-12-15)

- Demo polishing (slice 12): `DEMO_MODE` with login buttons, the demo world (customers, locations, assets, work orders in every status, generated photos, reports), `demo:reset`, Russian 404/500/empty states, README with screenshots.
- Live demo on Fly.io (`serviceops-demo`), standalone image, CI, smoke test, `ops-script` for operator commands.

## Production readiness (2026-12-15)

- Closed sign-up in production, login throttling, a photo quota per organization, security headers with a nonce-based CSP, Docker image, hosting decision (ADR 0004), WALKTHROUGH in Russian.

## Slices 1-9 (2026-12-13 to 2026-12-14)

| Slice | What |
| --- | --- |
| 1-2 | Skeleton, organizations and sign-up, login and sessions, RBAC core, seeded users in two organizations |
| 3 | Customers and locations (CRUD, search, archive) |
| 4 | Assets with a QR token and image, the audit log infrastructure |
| 5 | Work orders: create, list, detail, cancel, numbering, state machine |
| 6 | Assignment, technician "My work orders" (mobile layout) |
| 7 | Start and complete a work order, the frozen customer report at `/r/<token>` |
| 8 | Checklists from templates, autosave, required items in the report |
| 9 | Photos: storage interface, upload, authorized download, minimum on completion |

Slice 10 (completion rules) was delivered inside slices 8 and 9; slice 11 (server-side PDF) was postponed on purpose and is now in the Phase 2 backlog.
