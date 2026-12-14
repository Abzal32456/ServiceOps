# ADR 0003: Archive instead of delete; refuse to archive a customer that has active locations

Status: accepted (2026-12-13)

## Context

Customers and locations will be referenced by assets, work orders and customer reports. Deleting them would break
history, so records are archived (`archived_at`). The open question was what happens to a customer's locations when the
customer is archived.

## Options

1. **Cascade:** archiving a customer archives all its locations.
2. **Forbid:** archiving a customer fails while it has active locations; the user archives the locations first.

## Decision: forbid (option 2)

- A cascade hides many records with one click, and later also their assets and open work orders. That is hard to notice and
  hard to undo precisely: restoring the customer cannot know which locations were archived by the cascade and which were
  archived on purpose earlier, so a cascading restore would resurrect the wrong ones.
- With "forbid" every archive is a deliberate act on exactly the records it affects, and the rules stay simple and symmetric:
  an active location always belongs to an active customer.
- The cost is a few extra clicks for a customer with many sites. The error says why (`customer_has_active_locations`).
  If interviews show chains with dozens of sites being retired together, a bulk "archive customer and all locations"
  action can be added explicitly, on top of this rule, without changing it.

## Consequences

- Restoring a customer does not restore its locations; each location is restored on its own, and only under an active customer.
- Creating a location under an archived customer is refused. Archived records are read-only until restored.
- Archiving is idempotent and keeps the original `archived_at`.
- The rule now covers the whole chain: a customer with active locations, a location with active assets or open work orders, and
  an asset with open work orders cannot be archived (409). "Open" means any status that still has a way out in the work order state
  machine (new, assigned, in progress); completed and cancelled work orders do not block.
- Whether dispatchers really want a one-click cascade is a hypothesis, verify via interviews.
