# ADR 0010: CSV import and what it writes to the audit log

Status: accepted (Phase 1 final stage, amended in 1.0.1). Date: 2026-12-17, amended 2026-12-18.

## Context

A pilot customer keeps lists of customers, sites and equipment in spreadsheets. Typing them in by hand limits a pilot to a handful of objects, so
admins and dispatchers can import them from CSV. The rules of the project apply to the import as to any other write: one organization never sees
another's data, a state change leaves an audit record in the same transaction, the demo does not accept writes. What is **not** known is what real
files look like (format, encoding, duplicates): that is a hypothesis (INTERVIEWS Г-27, verify via interviews).

## Decision

- **Check first, then load.** `check` reads the file and reports row errors and what would be created or skipped; it writes nothing and is allowed in the
  demo. `commit` repeats the same analysis inside the transaction that writes, so the answer cannot go stale between the check and the load.
- **All or nothing.** One row with an error stops the whole file (`import_has_errors`). Duplicates are not errors: they are skipped and listed.
  The transaction takes the organization's row lock, so two imports of one organization run one after the other and the daily limit and the duplicate check stay true.
- **Own reader, no dependency** (`src/platform/csv.ts`): quotes, doubled quotes, line breaks inside quotes, BOM, `;` or `,`; UTF-8 read strictly first, Windows-1251
  only when the non-ASCII text reads as Russian; any other encoding is refused instead of guessed.
- **Links by name inside the caller's organization.** A location names its customer, an asset names customer and location; a name that does not exist
  for the caller (including one that exists only in another organization), is archived or is ambiguous is a row error.
- **Limits are constants:** 1 MB, 1000 rows, 20 committed imports per organization in any 24 hours.

### Audit (amended in 1.0.1)

The first version wrote **one** record per import. That broke the project rule that a change to an asset leaves its own record, and it made an
imported asset impossible to trace. Now a commit writes, in the same transaction as the rows:

1. **One record per created row** (customer, location or asset): `entity_type` = `customer` | `location` | `asset`, `entity_id` = the row's id, `action` = `import_create`,
   `before` = null, `after` = the fields an ordinary creation records (for an asset exactly the fields `createAsset` records, a test compares the two) **plus `importId`**.
   Never the QR token. Skipped duplicates and rows with errors have no record.
2. **One summary record:** `entity_type` = `import`, `entity_id` = the `importId`, `action` = `import`, `after` = `{ importId, kind, rows, created, skipped }`: numbers, no content.
   The daily limit counts these.

`importId` is a fresh uuid per import. It lives in `after` (JSON), not in a column of its own: `audit_log` has no spare column and a migration for one value was not worth it;
finding the rows of an import is `after->>'importId' = '<id>'` (a hypothesis that nobody needs that query often; if somebody does, it becomes a column).

The rows are inserted with `createManyAndReturn` (one statement per table, the ids come back) and the audit records with one `createMany` (`recordMany` in the audit module, same
validation and redaction as `record`). Measured on the test database: 1000 rows with 1000 audit records take 0.6 to 0.8 s per table (customers, locations, assets), against a transaction limit of 60 s;
the largest statement (assets, about 12 000 parameters) is far below PostgreSQL's limit of 65 535.

## Consequences

- An import of 1000 rows adds 1001 audit rows. Customers and locations created by hand are still **not** audited (only imports audit them); making ordinary customer and location writes audited is separate work.
- Undoing an import is not built. The rows can be found by `importId` and archived one by one.
- A file that is too large, has too many rows, an unknown encoding or unknown columns is refused as a whole, with a code the page turns into Russian text.

## Alternatives considered

- A library for CSV (`papaparse`, `csv-parse`): reliable, but the format needed is small and the tests cover the cases that matter; no dependency was added.
- Calling `createCustomer`, `createLocation` and `createAsset` for every row: reuses the validation, but one transaction and one audit record per row is slow, and all-or-nothing needs one transaction.
  The Zod schemas of those modules are reused instead (`customerInput`, `locationUpdateInput`, `assetUpdateInput`).
- An `import_id` column on `audit_log`: cleaner to query, needs a migration; deferred.
