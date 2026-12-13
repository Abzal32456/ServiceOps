# ServiceOps — Rules for Claude Code

## Context
Portfolio project, solo developer (student). Field service management for HVAC/refrigeration companies.
Phase 1 core loop: dispatcher creates work order -> assigns technician -> technician completes checklist + photos on a mobile-friendly web page -> PDF report -> dispatcher sends link to customer.
Full vision is in docs/PLAN.md. It is a reference, NOT a to-do list.

## Phase 1 scope (current milestone)
- Web only. TypeScript, Next.js (App Router), PostgreSQL, Prisma, Tailwind + shadcn/ui, Docker Compose (DB only), Vitest.
- Modular monolith. Every business table has organization_id.
- OUT of scope until I say otherwise: mobile app, offline mode, Redis, BullMQ, MinIO, microservices, on-premise, SLA engine, inventory, 1C integration, AI, RLS.

## Rules
1. Business logic and state transitions live in domain services, never in React components.
2. Define Zod schemas for inputs/outputs before wiring routes and forms.
3. State changes on WorkOrder/Assignment/Asset write an AuditLog record (actor, organization, entity, action, before, after, timestamp).
4. Every query on business data is scoped by organization_id. Write tests proving one org cannot see another's data.
5. Strict TypeScript, no `any` without a comment explaining why.
6. Vertical slices only: DB -> service + tests -> route -> UI. No half-built horizontal layers.
7. Every new dependency needs a one-line justification. If you can avoid it, don't add it.
8. If I ask for something that inflates scope, push back and suggest what to cut.
9. Anything that depends on real customers is a hypothesis: mark it "verify via interviews".
10. After each slice: run typecheck and tests, list changed files and assumptions, update docs/PROGRESS.md, then stop and wait for my review.