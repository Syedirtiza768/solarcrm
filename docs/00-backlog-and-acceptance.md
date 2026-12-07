# Implementation Backlog & Acceptance Tests

Document index: `01-product-requirements` · `02-architecture` · `03-rbac` · `04-data-model` ·
`05-solcertain-integration` · `06-kpi-definitions` · `07-api` · `08-operations` · `09-admin-guide` ·
`10-roadmap`.

## Phase 1 backlog

| # | Item | Status |
| --- | --- | --- |
| 1 | Monorepo (pnpm), Docker Compose (Postgres 16, Redis 7), env documentation | Done |
| 2 | 55-entity schema (57 tables) via migrations; DB integrity triggers (append-only, immutability) | Done |
| 3 | Auth: scrypt passwords, HTTP-only JWT cookies, refresh rotation w/ reuse detection, CSRF, lockout, optional TOTP MFA | Done |
| 4 | RBAC: 46 permissions, 12 system roles, own/team/org record scopes, role editor API | Done |
| 5 | Tenant isolation across queries, jobs, storage, reports, credentials | Done |
| 6 | Contacts: CRUD, search/filter/sort/paginate, saved views, bulk assign, CSV export, duplicates + controlled merge, consent ledger, DNC, timeline, custom fields | Done |
| 7 | Properties as first-class entity, contact ↔ property links, territory resolution | Done |
| 8 | Leads: unified intake (manual, CSV, inbound webhook, API), immutable external IDs, attribution policy, round-robin/territory/team assignment, attempts, qualification | Done |
| 9 | Pipelines: default 14 + 6 stages, stable keys & semantics, admin customization, requirements | Done |
| 10 | Opportunities: Kanban/table, transitions with validation, immutable history, Closed Won business event, reopen, cancellation, Closed Lost reasons, owners/splits | Done |
| 11 | Contracts: draft → signed, amendments, void, DC watts + fixed-precision value | Done |
| 12 | Projects: 15-stage post-sale pipeline, installation confirmation, PTO, milestones | Done |
| 13 | Tasks, notes, appointments, attachments (local/S3, signed URLs) | Done |
| 14 | Integration framework: providers, connections, encrypted credentials, transactional outbox, BullMQ delivery, backoff + jitter, leases/crash recovery, ordering, dead-letter, replay, void, revalidate, field mappings, inbound logs | Done |
| 15 | Solcertain adapter: closed_won / installed / cancelled (90-day window), exact 9-field payload, mock/sandbox/production with production lock, connection test (reachability only) | Done |
| 16 | Solcertain pull API (disabled by default) + scoped service API keys | Done |
| 17 | Revenue: revenue-share records, partner agreements (pricing unconfigured), reconciliation report + CSV | Done |
| 18 | Reporting: dashboard KPIs with definitions & previous-period comparison, lead-source economics, rep performance, trend | Done |
| 19 | Audit log, notifications, SSE real-time updates, global search | Done |
| 20 | Web app: navigation limited to functional modules, command palette, Customer 360, Kanban, integration admin, reconciliation | In progress (web workstream) |
| 21 | Seed data (synthetic) & demo accounts; mock Solcertain receiver; onboarding test-event script | Done |
| 22 | Dockerfiles, CI (typecheck, tests, web build, audit, image builds), docs | Done |
| 23 | Playwright E2E smoke of the UI | Next |
| 24 | Credential re-encryption job, retention jobs | Next (see roadmap) |

## Acceptance scenarios → automated tests

Browser E2E coverage of Scenario A (UI → worker delivery → reconciliation) and tenant isolation lives in
`apps/web/e2e/scenario-a.spec.ts`.

All scenarios run in `apps/api/test/acceptance.int-spec.ts` against a real PostgreSQL database,
the full Nest application (HTTP via supertest with cookie + CSRF auth) and the mock Solcertain
receiver (`apps/mock-solcertain/server.js`) started in-process. Run with `pnpm --filter api test`.

| Scenario | Requirement | Test (`describe` / `it`) |
| --- | --- | --- |
| **A** Successful Solcertain conversion | Lead ingested with external ID preserved, contact + property, assignment, opportunity, contract, Closed Won, durable event, exact payload delivered, event ID recorded, appears in reconciliation | `Scenario A — successful Solcertain lead conversion` (3 tests) |
| **B** Installation | Installed event with original closed_at; no second closed_won | `Scenario B — installation sends installed without a second closed_won` |
| **C** Eligible cancellation (45 days) | Cancelled event sent; clawback expected | `Scenario C / D — cancellation window` → `C: …` |
| **D** Ineligible cancellation (120 days) | Recorded internally; no partner event | `Scenario C / D — cancellation window` → `D: …` (+ guard: never-closed deals cannot be cancelled) |
| **E** Endpoint unavailable | Deal + event durable; retries; dead-letter; replay without duplicates; timeouts retried with identical payload; partner dedupe on re-send | `Scenario E — partner endpoint unavailable` (3 tests) |
| **F** Reopen and re-close | No second billable event | `Scenario F — reopen and re-close` |
| **G** Non-Solcertain lead | Converted/closed without Solcertain events | `Scenario G — non-Solcertain lead` |
| **H** Missing external lead ID | Submission blocked, remediation task, recovery after ID added | `Scenario H — missing external lead ID` |
| **I** Concurrent close | One first-close transition, one billable event; Idempotency-Key replay | `Scenario I — concurrent close requests` (2 tests) |
| **J** Tenant isolation | Cross-tenant read/write/list/report/reconciliation blocked; credentials never returned; own-scope rep isolation; CSRF enforced | `Scenario J — tenant isolation and record scope` (6 tests) |
| Integrity | Append-only history & audit, immutable first close, external IDs, sent payloads | `Database integrity guards` |
| Pull API | Disabled under push; scoped key returns only Solcertain deals, paginated | `Pull API alternative` |

Partner onboarding (manual, against sandbox): `pnpm --filter api solcertain:test-events` — see
`docs/05-solcertain-integration.md` and the go-live checklist in `docs/08-operations.md`.
