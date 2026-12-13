# ADR 0001: Architecture and tooling for Phase 1

Status: accepted (2026-12-13)

## Context

Solo developer, 15-20 hours a week, a working demo of one scenario. The long-term vision in `docs/PLAN.md`
(NestJS, monorepo, mobile app, Redis/BullMQ, MinIO, RLS, outbox) is too heavy for that.

## Decisions

| Area | Choice | Alternative | Why |
|---|---|---|---|
| Backend | Next.js route handlers as thin adapters over `modules/*/service.ts` | Separate NestJS app | One deploy and one repo; Zod schemas shared with forms; business logic is in services either way. Route handlers also serve upload, PDF and the public report link, and can be reused by a future mobile client. |
| Repository | Single Next.js app, no monorepo | pnpm workspaces | No second app or shared package exists to justify workspace overhead. |
| Auth | Own DB sessions: random token in an httpOnly SameSite=Lax cookie, sha256 stored; scrypt (`node:crypto`) password hashes; 30-day sliding expiry | Auth.js | Immediate revocation and deactivation, no dependency; Auth.js Credentials is awkward and JWT-bound. |
| CSRF | `Origin` must equal `Host` / `X-Forwarded-Host` on every non-GET request | CSRF tokens | Simple and robust for same-origin JSON APIs; SameSite=Lax is the second layer. |
| RBAC | Static role -> permission map, checked in services, fail closed | CASL, permissions in DB | Three fixed roles. |
| Tenant isolation | Explicit `organizationId` from `AuthContext` in every query, plus a two-organizations test per service | Prisma client extension auto-injecting the filter; composite FKs; RLS | Extensions hide behaviour (`findUnique`, nested writes, raw SQL). RLS is deferred by decision. Cross-entity references are validated with org-scoped lookups. |
| Validation | Services validate their own raw input with Zod; error messages are stable codes translated by the UI | Validate only in routes | Every caller (route, test, future job) gets the same guarantees. |
| Tests | Vitest against a real Postgres (`serviceops_test`), files run sequentially, tables truncated before each test | Mocked DB, Playwright | Mocks would not prove tenant isolation. E2E is cut in Phase 1. |
| UI language | Russian strings in `src/i18n/ru.ts`, no i18n library | next-intl | One language; the single file makes wrapping later cheap. |

## Tooling pins and deviations (found while building slice 1)

- `prisma` CLI is pinned to 7.10.1: the npm `latest` tag pointed at an 8.0.0-rc that does not support `migrate dev`
  and does not match `@prisma/client` 7.10.1.
- Prisma 7 requires a driver adapter, so `@prisma/adapter-pg` is a necessary dependency. It also does not load `.env`;
  `prisma.config.ts` uses Node's built-in `process.loadEnvFile()` instead of adding `dotenv`.
- TypeScript is pinned to 5.x and ESLint to 9.x because `eslint-config-next` does not yet support TypeScript 7 / ESLint 10.
- shadcn/ui's current template imports `cn` from the `cn` package (published by the shadcn-ui organization, 0.x,
  claims to be a faster drop-in for `clsx` + `tailwind-merge`). Replaced after review with the standard
  `src/lib/utils.ts` on `clsx` and `tailwind-merge`: two widely used libraries are a safer base than a pre-1.0 package
  with no benefit that matters here. The shadcn CLI re-adds `cn` and imports it whenever a component is added
  (`shadcn add`); change the import to `@/lib/utils` and run `pnpm remove cn` afterwards.
- `tsx` is a dev dependency used only by `pnpm db:seed`; Node's native TypeScript support cannot load the generated
  Prisma client (extensionless imports) or the `@/` alias.
- `next dev` writes an `AGENTS.md` into the repo; disabled via `agentRules: false` in `next.config.ts`.

## Known gaps (accepted for Phase 1)

- No login rate limiting or account lockout.
- No password reset by email; an admin will reset passwords (later slice).
- One user belongs to exactly one organization.
