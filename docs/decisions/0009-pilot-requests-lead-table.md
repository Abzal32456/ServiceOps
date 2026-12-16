# ADR 0009: The landing page and the global `lead` table

Status: accepted (pilot-landing stage). Date: 2026-12-16.

## Context

The public demo had no way for a company to say "we want a pilot". `/` redirected to the login page. The product now needs a page that
explains itself to a stranger and a form that takes a request for the free 30-day pilot. A request comes from somebody who is **not a
customer yet**: there is no organization, no user and no session to attach it to.

## Decision

A table `lead` (id, name, company, phone, technicians range, comment, created_at) **without `organization_id`**, and without a user agent,
an address or any other trace of the visitor. It is not tenant data. It belongs to the platform operator (the owner of the deployment), in the
same way as `login_attempt`, which is also global and keyed by hashes.

### Why this does not break multitenancy

The rule in CLAUDE.md ("every business table has organization_id, every query on business data is scoped by it") protects one customer's data
from another customer. A lead is not a customer's data: no organization has any claim on it, and no organization may read it. What has to hold
is the opposite direction: **the tenant application must not be able to reach this table**, and the table must not be able to reach tenants.
That is enforced, not assumed:

- **No foreign keys** in either direction, and no `organization_id`: a join between a lead and any business row is impossible. A test reads
  `information_schema` and fails if a column or constraint is added.
- **One module, one route, two commands.** Only `src/modules/leads`, the public route `POST /api/leads` and the ops commands `leads:list` and `leads:delete`
  touch the table. `tests/leads-isolation.test.ts` scans the source tree and fails if anything else mentions the module, `db.lead` or the table name.
  The tenant services never import it.
- **No read API and no UI.** A visitor can create a lead and nothing else; there is no endpoint that returns one, not even to a signed-in admin.
  Reading and deleting are shell commands inside the deployment (docs/operations.md), i.e. they need the operator's access to the platform, not a login.
- **Not audited.** `audit_log` is organization-scoped (organization_id is mandatory, ADR 0001) and records actors of an organization. Leads have neither.
  The commands print what they did; deleting is by id only.

### Abuse limits

A public form is an open door to the database, so it is closed in layers: strict Zod validation (lengths, phone shape, one of four ranges, explicit consent),
a honeypot field (a filled one gets the normal answer, stores nothing and counts against nothing), the Origin check of every API route, a limit of **3 requests per client
address per hour** using the login limiter (`reserveAttempt`, key = hash of the address under its own namespace; the address itself is never stored), and an overall cap of **500 rows**
checked under an advisory lock (over the cap: 429 `leads_full`, nothing written; the lock makes the cap hold under concurrent requests). When the address cannot be known
(`TRUST_PROXY` off) everybody shares one counter: three requests an hour for the whole site, the safe failure.

### Privacy

No cookies, no third-party scripts or analytics (the CSP forbids any third-party origin), consent text next to the checkbox and a `/privacy` page that says what is stored, why,
for how long and how to have it deleted. Retention: **12 months by default** (an assumption of the owner, not a legal opinion: verify before relying on it); `leads:list` marks older
rows and `leads:delete <id>` removes one. Nothing deletes by itself: a job scheduler is out of Phase 1 scope.

### Indexing

Only `/` and `/privacy` may be indexed (`robots.txt`, a sitemap with these two). Every other page gets `X-Robots-Tag: noindex, nofollow` from the proxy, the API from `next.config.ts`,
the public report already had it. A real-server test checks the header on ten routes.

## Addendum: measuring the funnel without third-party analytics

Where do visitors come from, and does a message convert? Two small additions answer it without a cookie, a script from another origin or a stored identifier:

- **`lead.src`** (nullable): the label of the link (`/?src=wa1`; letters, digits and hyphens, at most 20, lower-cased; anything else is ignored, never an error). It lives only in a hidden field of the form on the page the visitor came to, not in a cookie, so it is lost when the visitor navigates away and back.
- **`landing_visit`** (day, src, count; primary key day + src): a global table like `lead`, no `organization_id`, no foreign keys, no column that could hold a visitor. The landing page adds one to today's (UTC) row of its label with a single atomic UPSERT when it is rendered for somebody who is not signed in. Not counted: a User-Agent with `bot`, `crawler`, `spider`, `preview`, `facebookexternalhit`, `whatsapp` or `telegrambot`, and prefetch requests. A day holds at most 50 labels (the rest go to `other`), so a flood of invented labels cannot grow the table; a counter failure is logged without data and never breaks the page.
- **Reading:** `pnpm funnel` (read-only, an ops command like the lead ones). The tenant-isolation scan (`tests/leads-isolation.test.ts`) covers `landing_visit` and `landingVisit` too.

The counts are indicative, not exact: a reload counts again, the owner's own visits count, and a program that hides its User-Agent is counted. That is acceptable for comparing two message texts after dozens of visits and wrong for anything else.

## Consequences

- The `lead` table is the one table without `organization_id` besides `login_attempt`; a new such table needs its own ADR.
- Every deployment, including a customer's own pilot app, serves the landing page at `/`. If a pilot customer should not have it, that is a small switch to add later; there is no consumer for it yet.
- The contacts on the page come from `LANDING_WHATSAPP`, `LANDING_TELEGRAM` and `LANDING_EMAIL` (empty or malformed means hidden), so no personal contact lives in the repository.
- Whether the form converts is a hypothesis (verify via interviews and by counting leads against visits by other means: there is no analytics on purpose).
