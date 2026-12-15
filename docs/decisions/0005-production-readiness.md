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
- The client address is read from a header only when `TRUST_PROXY=true`. Default `X-Forwarded-For`, and only its **last** entry
  (what a single trusted proxy appended; earlier entries are client-supplied). `CLIENT_IP_HEADER` names another header, read as one
  address: **Fly.io needs `CLIENT_IP_HEADER=fly-client-ip`** (see "Fly.io: which header" below; the default is wrong there).
  Without TRUST_PROXY the key is the e-mail alone.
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
  root), then drops privileges with `su-exec`. No devDependencies in the final image. `prisma` (the CLI runs `migrate deploy` from the
  production image, so the migration that is applied is the one in the image) and `tsx` (the TypeScript ops scripts) are
  production dependencies on purpose; compiling the scripts separately would add a build step for no gain. The `shadcn` and
  `tw-animate-css` packages only supply CSS at build time, so they are devDependencies.
- `output: "standalone"` is used (see "Standalone output" below, which replaced my first decision to run `next start`).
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

## Addendum, 2026-12-15, after the first real deploy

### Fly.io: which header carries the client address

My first assumption (ADR text above, before this addendum) was that Fly's proxy appends the client to `X-Forwarded-For`, as nginx does.
The Fly documentation says the rightmost entry is the **address assigned to the app**, and that the client is in `Fly-Client-IP`. It
was proven on the live deployment, which showed the first version was wrong: with the last `X-Forwarded-For` entry every client had the
same key, so five failures from one machine blocked the same e-mail from a second client (a request made from inside the Fly machine
got 429).

Now `fly.toml` sets `TRUST_PROXY=true` and `CLIENT_IP_HEADER=fly-client-ip`. Proof on https://serviceops-demo.fly.dev, with unused
e-mails: client 1 (this computer): five wrong logins for e-mail C gave 401 and the sixth 429 (Retry-After 899); e-mail D from the
same client gave 401 (other key); e-mail C with a different forged `X-Forwarded-For` on each attempt still gave 429; e-mail C from
client 2 (a request made from inside the machine, a different address) gave 401 and e-mail D 401; client 1 with e-mail C was still
blocked afterwards. The same scenario is covered by the test "with CLIENT_IP_HEADER=fly-client-ip..." in `tests/login-route.test.ts`.

`CLIENT_IP_HEADER` must name a header that the proxy overwrites on every request. Behind a different proxy a client could forge
`Fly-Client-IP`, which is why it is configuration and not a rule that applies everywhere.

### Always-on machine (`min_machines_running = 1`)

The demo must answer at once when somebody opens the link (a cold start measured 9.6 s), so `fly.toml` asks for one machine that is
always running. Cost: `shared-cpu-1x` with 512 MB is about $3.69 a month when running all month (price checked 2026-12-15, ADR 0004),
against roughly nothing while stopped; with the volume ($0.45) and Managed Postgres Developer (about $4) the demo is about $8 a month. To
go back to sleeping when idle, set `min_machines_running = 0` in `fly.toml` and deploy: the machine stops after a few minutes
without requests and the first request after that pays the cold start. **Not effective yet:** on starter credit (no card) Fly stops
every machine five minutes after it starts regardless of `fly.toml`; the setting works once a card is added.

### `demo:reset`

`pnpm demo:reset --i-understand-this-deletes-demo-data` (with `SEED_PASSWORD`, 12+ characters) deletes the demo organizations with
all their rows and photo files, in one transaction per organization, and creates them again from the seed. It touches an organization
only if its name is a demo name and **every** user of it is one of the seed's users (reserved `.test` addresses); otherwise it
refuses before deleting anything. It deletes `audit_log` rows, the only code that does: a justified, commented ESLint exception,
because the history of throw-away demo data goes with it. It does not change `db:seed`, which still refuses in production.

### Standalone output

`output: "standalone"` makes Next trace what the server loads: the server is 66 MB instead of a 909 MB `node_modules`. What does not
belong to the server (the Prisma CLI for migrations, `tsx` and the libraries the ops scripts import) lives in its own tree `/opt/ops`,
installed from the same `pnpm-lock.yaml` minus the user-interface packages, with wrappers `ops-migrate` and `ops-script`. This needed
one code change: `parseWith` moved from `platform/http.ts` (which imports Next) to `platform/parse.ts`, so domain services and
scripts no longer depend on the web framework (a good rule on its own). Measured:

| | `next start`, full node_modules | standalone + `/opt/ops` |
| --- | --- | --- |
| image, unpacked locally | 1.42 GB | 792 MB |
| image size reported by Fly (compressed) | 248 MB | 143 MB |
| `fly deploy` from `serviceops-demo` (build, push, release, start) | 3 min 02 s | 2 min 25 s |

Verified on the standalone image, locally with `docker-compose.prod.yml` and on Fly: migrations, `ops-script` for `seed-demo`,
`bootstrap-admin` and `demo-reset`, health, and the whole `scripts/smoke.mjs` (20 steps). `/opt/ops` is still 362 MB (Prisma's
tooling); trimming it is possible and not needed.

### Tests: `pnpm test` and `pnpm test:integration`

Files named `*.integration.test.ts` (they start other processes: a real `next dev` server, the ops scripts through `tsx`) run only
under `pnpm test:integration` (`vitest.integration.config.ts`); `pnpm test` runs everything else. CI runs both. Measured locally:
`pnpm test` 550 tests, 2 min 16 s wall; `pnpm test:integration` 20 tests, 20 s. The split is for clarity and for running the cheap set
often, not a big saving: the time is in the 550 tests that share one real database and run one file at a time. A database per worker
would parallelize them; not done.

