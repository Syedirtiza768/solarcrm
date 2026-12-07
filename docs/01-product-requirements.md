# SolarOS CRM — Product Requirements (Phase 1)

## 1. Positioning

SolarOS is a **Solar Revenue & Operations Platform**: a CRM built for US residential and
commercial solar companies, covering the customer journey from lead acquisition to
installation and Permission to Operate (PTO). Phase 1 delivers a production-grade core CRM and
the first partner integration — the **Solcertain RevShare** outbound webhook — on an
integration framework that later providers will reuse.

The Solcertain integration is the *first* integration, not the shape of the platform.

## 2. Phase 1 scope (this release)

| Module | Included in Phase 1 |
| --- | --- |
| Authentication & RBAC | Email/password login, HTTP-only cookie sessions with refresh rotation, CSRF double-submit, 12 seeded roles, granular permissions, own/team/organization record scopes |
| Organizations | Tenant isolation on every table, query, job, credential and report; branches/territories/teams |
| Contacts | Full contact record, consent ledger, DNC flag, tags, notes, timeline, search/filter/sort/paginate, saved views, bulk assign, CSV import/export, duplicate detection and merge |
| Properties | First-class property entity, many-to-many with contacts, solar-specific attributes |
| Leads | Multi-source leads, external lead references (never overwritten), attribution records, round-robin / territory / team / manual assignment, conversion to opportunity |
| Opportunities | Kanban + table, stage transition validation, immutable stage history, Closed Won as a formal event, reopen, cancellation |
| Pipelines | Default 14-stage residential pipeline + 6 alternative outcomes, admin-configurable labels/colors/order/probability/requirements, stable stage keys + semantic class |
| Contracts | Contract records with signed status, DC watts, value, financing |
| Projects | Basic post-sale project pipeline (15 stages), installation confirmation, cancellation |
| Tasks & appointments | Tasks (incl. remediation tasks), basic appointments for KPI tracking |
| Integration framework | Providers, connections, encrypted credentials, transactional outbox, BullMQ delivery, retries w/ jitter, dead-letter, replay, per-deal ordering, inbound lead webhook, field mapping |
| Solcertain adapter | closed_won / installed / cancelled events, 90-day window, idempotency, admin UI, pull API (disabled by default), reconciliation |
| Reporting | Dashboard KPIs with defined denominators, lead-source & rep performance, reconciliation export |
| Audit | Append-only audit log for sensitive actions |

## 3. Explicitly out of Phase 1 (roadmap)

SMS/email/calling inbox (Phase 2), calendar & public booking pages (Phase 2), visual workflow
builder & marketing campaigns (Phase 3), advanced project execution/engineering (Phase 4),
AI agents (Phase 5), SaaS billing (Phase 6). The navigation does not show these modules.

## 4. Personas

Company Admin, Sales Manager, Sales Rep, Appointment Setter, Marketing Manager, Operations
Manager, Project Coordinator, Finance Manager, Integration Admin, Support Rep, Read-only User,
Platform Admin. See `docs/03-rbac.md` for the permission matrix.

## 5. Key business rules

1. Every business record carries `organization_id`; there is no query path without it.
2. A lead's external provider ID is stored in `external_lead_references` and is immutable.
   Multiple providers supplying the same person each keep their own reference; an
   attribution policy (default: *first touch*) chooses the billable provider, recorded in
   `attribution_records`.
3. **Closed Won** requires a signed contract with DC system size (watts) and signed contract
   value. The first entry into a stage with `semantic = closed_won` stamps
   `deals.first_closed_won_at`, which is never overwritten.
4. Reopening and re-closing a deal never produces a second billable event.
5. Cancellation after Closed Won records `cancelled_at` + reason. Partner cancellation events
   are only produced inside the partner's window (Solcertain: 90 days, configurable boundary).
6. Integration events are created in the same database transaction as the business change
   (transactional outbox). Delivery is asynchronous and retried with the original payload.
7. Missing partner data (e.g. Solcertain lead ID, ZIP) never blocks the sale itself; it blocks
   the partner submission, flags the deal and creates a remediation task.
8. Money is stored as `numeric(14,2)`; system size as integer DC watts (UI shows kW);
   timestamps as `timestamptz` (UTC) and rendered in the viewer's timezone.

## 6. KPI definitions

See `docs/06-kpi-definitions.md`. Signed contract value ("contracted revenue") is always
labelled separately from installed, collected and recognized revenue.

## 7. Non-functional requirements

* Modular monolith (NestJS modules per bounded context), extractable later.
* Migrations only (`synchronize: false`).
* OpenAPI at `/api/docs`.
* Structured JSON logs with secret redaction.
* Rate limiting on all routes; stricter on auth.
* Partner API keys encrypted with AES-256-GCM at rest; never returned to the browser.
* The app runs in **mock mode** for Solcertain until sandbox/production credentials are
  configured by an Integration Administrator. Mock deliveries are labelled as mock and are
  never presented as partner confirmations.

## 8. Open items requiring Solcertain confirmation

| Item | How the system isolates it |
| --- | --- |
| Inbound lead delivery spec | Generic inbound lead webhook + configurable field mapping + CSV import |
| Sandbox URL & key | Admin-configurable per environment; mock receiver for development |
| Production credentials | Production environment locked behind `SOLCERTAIN_ALLOW_PRODUCTION` + admin action |
| RevShare pricing formula | `partner_agreements.pricing_model = 'unconfigured'`; liability shows "not configured" |
| Duplicate-lead attribution rules | Attribution policy setting (first touch / last touch / manual) |
| Contract amendments after close | Amendments are recorded on the contract; sent payload snapshot is immutable; flagged for manual reconciliation |
| Cancellation followed by reinstatement | Reinstatement does not create a new closed_won event; flagged for reconciliation |
| Exact 90-day boundary | `cancellation_window_days` + `cancellation_window_mode` on the connection |
| Invoice format | Invoiced/clawback amounts entered or imported into `reconciliation_records` |
