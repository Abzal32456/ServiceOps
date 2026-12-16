# ADR 0008: User administration, temporary passwords and demo restrictions

Status: accepted (admin-tools stage). Date: 2026-12-16.

## Context

Until now users were created by scripts. A real company cannot use the product without a way to add and switch off people and to
recover a forgotten password. The same screens must not let a visitor of the public demo lock everybody out.

## Decisions

### Passwords

- An admin creates a user (email, name, role). The service generates a **temporary password** (14 characters from an alphabet without
  look-alikes, `crypto.randomInt`), returns it once in the response (`Cache-Control: no-store`) and shows it once on the screen. It is
  never logged and never audited: audit snapshots carry `mustChange`, not a password or a hash (the audit module's redaction by key name
  is a second line of defence, and would redact a key named `mustChangePassword`, which is why the snapshot key is `mustChange`).
- The flag `must_change_password` is set for new users and after an admin reset. While it is set the user can only open `/account` and
  `POST /api/account/password`: `requireAuthApi` answers `403 password_change_required`, `requireAuthPage` redirects to `/account`. The rule is
  enforced in those two places, not in every service, so it cannot be forgotten by a new route (a route has to opt out explicitly).
- Reset and deactivation revoke all of the user's sessions; a password change revokes the others and keeps the current one.
- An admin cannot reset their own password (`cannot_reset_self`): they use the change form, which needs the current password.

### Who can be removed

- Not oneself (`cannot_deactivate_self`), not the last active admin (`last_admin`, also for a role change). Mutations lock the
  organization row, so two admins removing each other at the same moment cannot leave none (tested).
- A technician with a work order **in progress** cannot be deactivated (409 `technician_has_work_in_progress` with the numbers):
  somebody has to finish or cancel that work first. With only `assigned` orders it is allowed; the work order list marks them
  "исполнитель неактивен" and has a filter for them, so the dispatcher can reassign. Hypothesis: **verify via interviews**.
- The limit of 50 users counts **active** users (a deactivated user frees a slot). The number is a constant, a guess.

### Demo restrictions

- In `DEMO_MODE` and for users of a demo organization (`organization.is_demo`, set by the seed) the service refuses password change,
  reset, role change, deactivation, reactivation and user creation with `403 demo_restricted`; the UI shows a note instead of the
  controls. Without that, one visitor could change the shared demo password or deactivate the demo admin. Both conditions are checked
  because the flag protects a demo organization even if the environment switch is missing, and the switch protects organizations that
  were created before the flag existed.
- The checklist template editor stays available in the demo (nothing there can lock anybody out); `demo:reset` recreates the templates.

## Consequences

- Closed afterwards (debt-closing stage): `changeOwnPassword` is throttled with the login limiter under its own key (user + client address);
  `startWorkOrder` locks the work order and then the user row and refuses an inactive assignee (409 `assignee_inactive`), so a start that races with a
  deactivation loses or wins cleanly; the organization lock is `FOR NO KEY UPDATE` so that it cannot deadlock with the audit foreign keys of work order changes.
- A lone admin who loses their password is recovered by an operator command (`pnpm admin:reset-password`, docs/operations.md), not by the product.
- `DEMO_MODE` is a switch of the whole deployment: on the demo app these operations (and the operator command) are refused for everybody, so a pilot with real
  people needs a separate Fly app (own database and volume) without the switch.
- Live organizations created before this stage have `is_demo = false`; the live demo is covered by `DEMO_MODE`, and `demo:reset`
  recreates the organizations with the flag.
