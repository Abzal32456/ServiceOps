# ADR 0005: Production readiness: defaults and trade-offs

Status: accepted (2026-12-15)

Decisions taken without asking, each with the reason and what would change it. Everything that depends on real customers
is a hypothesis: **verify via interviews**.

## Self-service sign-up is closed in production

`SIGNUP_ENABLED` defaults to `false` when `NODE_ENV=production` and to `true` otherwise (tests and development create
organizations through the form). When it is false, `/signup` and `POST /api/auth/signup` answer 404, before any other
check. A bad value (`yes`, `1`) is read as "closed". The first administrator is created on the server with
`pnpm bootstrap:admin` (organization and e-mail from variables; password from a variable or generated and printed once; refuses
to run when a user already exists, `--additional` allows another organization). A public demo with open sign-up would let
strangers fill the volume and the database.

## Login throttling

- Table `login_attempt`, key = SHA-256 of normalized e-mail + client address, so the table holds no personal data. Not
  scoped by `organization_id` on purpose: it is checked before the organization is known.
- 5 attempts per fixed 15-minute window (constants in `src/modules/auth/rate-limit.ts`); the 6th gets 429 with `Retry-After`.
  Attempts are counted **before** the password is checked, in one atomic `INSERT … ON CONFLICT DO UPDATE`, so parallel guesses
  cannot exceed the limit. A successful login deletes the counter. Unknown e-mails are counted and answered exactly like known
  ones (same status, body, and a password hash is still computed), so the throttle does not reveal which accounts exist.
- The client address is read from `X-Forwarded-For` only when `TRUST_PROXY=true`, and only the **last** entry (the one the single
  trusted proxy appended; earlier entries are client-supplied). Without it the key is the e-mail alone.
- Accepted trade-offs: (1) with the e-mail alone as the key, anyone can lock a known user out for 15 minutes by guessing wrongly
  (a denial of service on one account; the address in the key limits this when the proxy is trusted); (2) a fixed window allows up
  to 2×5 attempts around a window boundary; (3) an attacker with many addresses can try 5 passwords per address and e-mail. This
  is protection against online guessing, not against a botnet. Revisit with IP-level limits at the proxy if interviews or logs show abuse.

## Quota: 500 photos per organization

`MAX_ATTACHMENTS_PER_ORGANIZATION = 500` (409 `organization_quota_reached`), checked inside the upload transaction under a
per-organization advisory lock so two parallel uploads cannot both take the last place. With the 10 MB per photo limit that is at
most 5 GB in the worst case; a phone photo is typically 2-4 MB, so about 1-2 GB, and the 3 GB volume suggested in docs/deploy.md
is a deliberate compromise (about $0.45 a month). This is a guard for the shared demo, not a product limit. A real limit and price per plan is a **hypothesis: verify via interviews**.

## Content-Security-Policy with a nonce

The policy is built per request in `src/proxy.ts` (`src/platform/csp.ts`): `script-src 'self' 'nonce-…' 'strict-dynamic'`, no
`unsafe-inline` or `unsafe-eval` for scripts in production, `frame-ancestors 'none'`, `object-src 'none'`. Next.js puts the nonce
on its own scripts when the request carries the policy. `style-src` keeps `'unsafe-inline'` (Tailwind/Next emit style
attributes; style injection is a much smaller risk). A nonce makes every page dynamic (no static caching of HTML), which costs
nothing here: all pages are authenticated. Other headers (`nosniff`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`)
are static in `next.config.ts`. **HSTS is left to the platform** (Fly adds it with `force_https`; a wrong HSTS set by the app
behind a misconfigured proxy is hard to undo for a browser). The session cookie is `Secure` in production
(`src/platform/cookie-options.ts`, tested).

## Image and runtime

- `node:26.15-alpine3.25`: Node 26 has been Active LTS since 2026-10-28 (ADR 0004), and it is the version used for development, so
  tests and production run on the same major. Pinned to minor and Alpine release for reproducible builds.
- Multi-stage, non-root (uid 10001). The entrypoint starts as root only to `chown` the mounted volume (a fresh volume belongs to
  root), then drops privileges with `su-exec`. No devDependencies in the final image. Exceptions, moved to `dependencies` on
  purpose: `prisma` (the CLI runs `migrate deploy` from the production image, so the migration that is applied is the one in the
  image) and `tsx` (the TypeScript ops scripts `bootstrap:admin` and `db:seed:demo` run in the image; compiling them separately
  would add a build step and a dependency for no gain). The `shadcn` and `tw-animate-css` packages only supply CSS at build time,
  so they moved to devDependencies.
- Not `output: "standalone"`: `next start` with production `node_modules` is simpler, and the image (about 1.4 GB, mostly
  `node_modules`: Prisma, Next's SWC binaries) is acceptable for one machine. Shrinking it is optional work, not a risk.
- Migrations are a separate command (`release_command` on Fly, the `migrate` service in docker-compose.prod.yml), never run by
  the app at start: two instances starting at once would race, and a failed migration should stop the release, not crash-loop the app.

## Backups

`scripts/backup.sh` (pg_dump custom format + tar of the uploads + checksums, keeps 14), `restore.sh` (refuses a non-empty target),
`verify-restore.sh` (restores into scratch and compares counts and bytes). Operating procedure and the result of a real
restore: docs/operations.md. Backups taken by the platform (Managed Postgres daily backups) are in addition; the volume is not
covered by them.

## CI

One workflow, `.github/workflows/ci.yml`: typecheck, lint, build and tests on a Postgres service container. No deploy: a deploy from
CI needs a platform token stored in GitHub, which is a decision for the owner once the manual deploy has worked.
