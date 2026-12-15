# ADR 0006: Demo mode and the demo world

Status: accepted (slice 12). Date: 2026-12-15.

## Context

The live demo has to work for a person who opens the link and knows nothing: in about two minutes they should see the whole loop
(dispatcher creates and assigns, technician completes with checklist and photos, customer report). Three things stood in the way: nobody
wants to copy logins from a README, the database held a handful of rows, and the first page after login said "here the work orders will
appear". All three are demo problems, and none may leak into a real deployment.

## Decisions

### `DEMO_MODE` is a deployment switch, off by default, and fails closed

- `DEMO_MODE=true` together with `DEMO_PASSWORD` (the public password of the demo accounts, at least 12 characters) turns it on. A value that
  is not exactly `true`, or a missing/short password, means off (`getDemoLogin()` returns `null`). `parseEnv` additionally refuses to start with
  `DEMO_MODE=true` and no usable password, so a half-configured demo is an error, not a silent "off".
- The password is a Fly secret, not a line in `fly.toml`: it is public (it is in the README), but keeping it out of the repository follows
  the same rule as every other credential and costs nothing.
- When it is off, **nothing** of the demo exists in the page: no buttons, no banner, no tour, no password, and the demo texts are not even in
  the JavaScript bundles (the strings live in `src/i18n/demo.ts`, imported only by server components). `tests/demo-mode.integration.test.ts` starts
  a real server with demo mode off (and with a `DEMO_PASSWORD` set anyway) and searches the HTML and every script the page loads.

### The buttons fill the form, they do not sign anybody in

- The three buttons ("Войти как диспетчер / техник / администратор") are a plain `GET` form: the page is rendered again with the email and the
  public password as the *values* of the normal login form. The person still presses "Войти", so the login throttle, the session and every
  check run exactly as for a typed login. There is no demo endpoint, no demo session, no bypass to get wrong.
- Because it is a server round trip and not client code, there is no client component to carry the password into a bundle. The only accounts
  that can be filled in are the three in `src/i18n/demo.ts`; `?demo=anything-else` fills nothing (tested).

### The demo world is built through the real services

- `src/seed/demo-world.ts` creates customers, locations, assets and work orders with the same services the app uses, so the numbering,
  the state machine, the checklist rules, the audit log and the report snapshots are the real ones, not rows inserted by hand. A completed demo
  work order needs its required checklist items and minimum photos, because the real completion demands them.
- Only the clock is adjusted afterwards (`created_at`, `started_at`, `completed_at`, photo and report times), so the history spans weeks.
  This is the one place that writes timestamps directly; audit records keep the real creation time.
- Photos are generated in code (`src/seed/demo-photos.ts`: flat drawings of a unit, a gauge, a name plate, pipes and a coil, written as PNG with
  `node:zlib`; no people, no text, no third-party image, no new dependency) and stored through the `Storage` interface like a technician's photo.
- Everything is invented and marked as such (customer notes, the banner). Phone numbers are in a `000` range, e-mails use `.test`.
- `seed-demo` creates the world only for an organization that has no customers yet; `demo:reset` deletes the demo organizations and builds
  the world again, so it looks the same after every reset (counts are asserted in `src/seed/demo-world.test.ts`).

## Consequences

- One more environment variable pair and one more branch in the login page and the layout. The branch is small and tested from both sides.
- The demo password appears in the HTML of the login page when demo mode is on (as a field value, after a button press). That is the point
  of a public demo; it is also why the switch is strict and why it must never be turned on for a deployment with real data.
- A reset removes anything visitors created. That is intended; the banner says so.
- Hypothesis, **verify via interviews** (with whoever looks at the demo): that two minutes and four tour lines are enough to understand the loop.
