# ADR 0007: The release command retries when the database is unreachable

Status: accepted (admin-tools stage). Date: 2026-12-16.

## Context

On Fly the migrations run as the release command (`fly.toml`, `[deploy] release_command`) in a temporary machine started from the new
image. Once a deploy failed with `release command failed ... P1001: Can't reach database server at direct.<cluster>.flympg.net:5432`; the
very next attempt succeeded without any change. The release machine starts cold, and the Managed Postgres endpoint can need a few
seconds before it accepts a connection. A failed release is harmless (nothing is switched, the old version keeps running), but a deploy
that has to be repeated by hand because of a transient network error is noise, and it hides the real failures.

## Decision

`scripts/ops-migrate.sh` (the release command and the compose `migrate` service) runs `prisma migrate deploy` up to 5 times, pausing
5, 10, 20 and 40 seconds between attempts (`MIGRATE_ATTEMPTS`, `MIGRATE_FIRST_PAUSE`). It retries **only** when the output contains
Prisma's connection errors (`P1001` cannot reach the server, `P1002` the server did not answer in time). Any other failure (a migration
that fails, a checksum mismatch, a failed migration recorded in the database) stops at once with the original exit code: a broken
migration is not run again and again.

After the last attempt the script says so and fails the release; the old version keeps running, as before.

## Consequences

- A deploy survives roughly 75 seconds of an unreachable database; a longer outage still fails, visibly.
- `prisma migrate deploy` takes an advisory lock and applies each migration in a transaction (or fails whole), so repeating it after a
  connection error cannot apply a migration twice. A connection that dropped *during* a migration is reported by Prisma with other
  codes and is deliberately not retried: a person looks at it.
- `tests/ops-migrate.test.ts` runs the script against a stand-in for Prisma that fails a chosen number of times (success first time,
  retry then success, give up, no retry for another error).
- Not verified: the real Fly failure. It happened once and is not reproducible on demand; the retry is tested against the error text
  that Fly's output showed.
