# Roadmap

Phase 1 (this release) delivers the core CRM and the Solcertain RevShare integration. Later phases
build on the same modules, domain events and integration framework.

## Phase 2 — Omnichannel communications & appointments (High)

* Communication provider abstraction (`CommunicationsProvider` adapter like `ProviderAdapter`):
  Twilio (SMS, voice, recordings where lawful), SendGrid / Microsoft 365 email.
* Unified inbox: conversations linked to contact / lead / deal / property; ownership, unread state,
  templates, internal notes. Emits `communication.sent` / `communication.received`.
* **Compliance gate** in front of every outbound message/call: consent ledger, DNC (federal + state
  lists), contact window in recipient timezone (already stored in org settings), A2P 10DLC
  registration status, opt-out keyword handling (`consent.updated`).
* Calendar: rep/team availability, round-robin and territory booking, public booking pages,
  reminders, reschedule/cancel flows, Google Calendar & Outlook sync, DST-correct timezone handling.

## Phase 3 — Workflow automation & marketing (High)

* Visual workflow builder: triggers (domain events), conditions, delays, branches, actions (SMS,
  email, task, assign, stage update, tag, webhook, approved AI call). Versioning, execution history,
  enrollment rules, throttling, stop conditions, loop guards. Consumes `event_outbox.processed_at`.
* Outbound customer webhooks (generic subscriptions on domain events).
* Campaigns, forms, landing pages, audience segmentation, nurture sequences, conversion attribution.
* Meta Lead Ads and Google Ads lead ingestion adapters; cost import for CPL reporting.

## Phase 4 — Solar project lifecycle (High)

* Site survey scheduling and checklists, engineering/design (Aurora Solar, OpenSolar adapters),
  permitting and AHJ tracking, utility interconnection, HOA approvals, inspection, PTO evidence.
* Document generation & e-signature (DocuSign) feeding the contract model.
* Installer crew scheduling, equipment/BOM, milestone payments, change orders.
* Customer portal (project status, documents).

## Phase 5 — AI sales intelligence (Expansion)

* AI receptionist / appointment setter (Retell AI) operating under the same permission and consent
  framework; AI can never alter signed values, confirm installation, fabricate consent or trigger
  billable events.
* Call transcription & summarization, lead scoring, next-best-action, forecasting, natural-language
  CRM search, coaching.

## Phase 6 — Multi-company SaaS (Future)

* Self-serve tenant provisioning (already modelled: `provisionOrganization`), custom domains and
  branding, per-tenant provider credentials, plan limits and Stripe billing, platform admin console,
  data residency options.

## Platform & technical debt

| Item | Notes |
| --- | --- |
| Upgrade framework majors | NestJS 12, TypeORM 1.x, TypeScript 7 (pinned to Nest 11 / TypeORM 0.3 / TS 5.9 for stability at release) |
| Credential re-encryption job | Bulk re-encrypt `integration_credentials` and MFA secrets after `CREDENTIALS_ENCRYPTION_KEY` rotation |
| Custom role editor | UI to clone roles and edit data scope |
| Retention jobs | Purge expired idempotency keys and old sessions; archive audit logs |
| Read replica for reporting | Route `ReportingService` to a replica |
| Allocation of fixed fees / commissions | Into lead-source cost metrics |
| Cash collected & recognized revenue | Payments/financing and accounting integrations |
| Address validation & enrichment | USPS/Smarty, satellite imagery, solar potential (fields exist in `properties.enrichment`) |
| Metrics endpoint | Prometheus/OpenTelemetry traces and metrics |
| Contract amendments → partner | Process depends on Solcertain's amendment procedure (below) |

## Open questions for Solcertain

| Missing information | Needed for | Current handling |
| --- | --- | --- |
| Inbound lead delivery API/webhook spec | Automatic lead receipt | Provisional inbound webhook + configurable mapping; CSV import |
| Sandbox URL and test key | Integration testing | Sandbox environment configurable; mock receiver meanwhile |
| Production credentials | Go-live | Locked behind `SOLCERTAIN_ALLOW_PRODUCTION` |
| RevShare pricing formula | Liability calculation | Partner agreement `unconfigured`; no rate assumed |
| Duplicate-lead attribution rules | Attribution disputes | Configurable policy (first/last/manual), all records kept |
| Contract amendment procedure | Size/value changes after close | Sent payload immutable; record flagged `contract_amended_after_close` |
| Cancellation then reinstatement | Reconciliation | No second closed_won; flagged `reinstated_after_cancellation` |
| Exact 90-day boundary | Cancellation eligibility | `cancellationWindowDays` + `cancellationWindowMode` (default elapsed ≤ 90×24 h) |
| Invoice format & availability | Automated reconciliation | Manual entry/export; importer when format is known |
| Pull-mode filters & post-close discovery | Pull integration | `GET /integrations/solcertain/deals` drafted, disabled by default |
