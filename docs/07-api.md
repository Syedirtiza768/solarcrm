# API Reference (overview)

Interactive OpenAPI documentation: **`/api/docs`** (JSON: `/api/docs.json`). All routes are prefixed
with **`/api/v1`**. This page summarizes conventions and the route map; Swagger has the schemas.

## Authentication

| Client | Mechanism |
| --- | --- |
| Browser (web app) | `POST /auth/login` sets HTTP-only cookies: `sc_access` (JWT, 15 min), `sc_refresh` (opaque, rotated, path `/api/v1/auth`), and a readable `sc_csrf`. Mutating requests must send header `X-CSRF-Token` equal to `sc_csrf` (double-submit). `POST /auth/refresh` rotates; reuse of a rotated refresh token revokes the whole session family. |
| MFA | If enabled, login returns `{ mfaRequired: true, mfaToken }`; complete with `POST /auth/mfa { mfaToken, code }` (TOTP). |
| Service integrations | `Authorization: Bearer sk_…` scoped API keys (created at `POST /api-keys`, shown once, stored hashed). Accepted only on routes that allow them — currently `GET /integrations/solcertain/deals` (scope `solcertain.deals.read`). |
| Inbound partner webhooks | `Authorization: Bearer <connection inbound secret>` on `POST /inbound/:connectionId/leads`. |

Rate limits: 300 requests/min/IP globally; login/MFA 10/min; inbound webhook 120/min.

## Conventions

**Error envelope** (every error):

```json
{ "error": { "code": "stage_requirements_not_met", "message": "Cannot move to Closed Won", "details": [{ "field": "contract", "message": "A signed primary contract is required" }] },
  "requestId": "6c1b…" }
```

Common codes: `unauthenticated` (401), `csrf_failed` / `permission_denied` / `out_of_scope` (403),
`not_found` (404), `conflict` (409, includes unique violations), business rule violations (422 with a
specific code), `rate_limited` (429). Validation errors list field messages in `details`.

**Pagination**: list endpoints accept `page` (1-based), `pageSize` (≤ 200), `q`, `sort`, `dir` and
return `{ data: [...], meta: { page, pageSize, total, totalPages } }`.

**Idempotency**: business actions accept an optional `Idempotency-Key` header (24 h). Replays with
the same body return the stored response (`Idempotent-Replay: true`); a different body returns 409.
The actions are idempotent by design anyway (row locks + unique constraints).

**Money** is returned as decimal strings; **system size** in integer DC watts; **timestamps** ISO 8601 UTC.

## Route map

### Identity & administration
`POST /auth/login|mfa|refresh|logout|password|mfa/setup|mfa/confirm|mfa/disable`, `GET /auth/me` ·
`GET|POST /users`, `GET /users/directory`, `GET|PATCH /users/:id` · `GET /roles`, `GET /permissions`,
`PUT /roles/:id/permissions` · `GET|POST /teams`, `PATCH /teams/:id` · `GET|POST /territories`,
`PATCH /territories/:id` · `GET|POST /api-keys`, `DELETE /api-keys/:id` · `GET|PATCH /organization` ·
`GET /audit-logs` · `GET /notifications`, `POST /notifications/read`, `GET /events/stream` (SSE) ·
`GET /search?q=` · `GET /health` (public).

### CRM
* Contacts: `GET|POST /contacts`, `GET /contacts/export.csv`, `GET /contacts/duplicates`,
  `POST /contacts/bulk-assign`, `POST /contacts/merge`, `GET|PATCH|DELETE /contacts/:id`,
  `GET /contacts/:id/timeline`, `GET /contacts/:id/duplicates`, `POST /contacts/:id/consents`.
* Saved views: `GET|POST /saved-views`, `DELETE /saved-views/:id`.
* Properties: `GET|POST /properties`, `GET|PATCH /properties/:id`, `POST /properties/:id/contacts`.
* Leads: `GET|POST /leads`, `POST /leads/import` (multipart CSV, `?dryRun=true`), `POST /leads/assign`,
  `POST /leads/auto-assign`, `GET|PATCH /leads/:id`, `POST /leads/:id/attempts|qualify|status|external-references`,
  `POST /leads/:id/convert`.
* Lead providers / sources: `GET|POST /lead-providers`, `PATCH /lead-providers/:id`, `GET|POST /lead-sources`, `PATCH /lead-sources/:id`.
* Pipelines: `GET /pipelines`, `POST /pipelines/:id/stages`, `PATCH /pipeline-stages/:id`, `GET /project-stages`.
* Opportunities: `GET|POST /deals`, `GET /deals/board`, `GET|PATCH|DELETE /deals/:id`,
  `GET /deals/:id/timeline`, `GET|PUT /deals/:id/attribution`.
* **Business actions**: `POST /deals/:id/transition`, `POST /deals/:id/close-won`,
  `POST /deals/:id/cancel`, `POST /projects/:id/confirm-installation`.
* Contracts: `GET /contracts`, `POST /deals/:id/contracts`, `PATCH /contracts/:id`,
  `POST /contracts/:id/sign|amend|void`.
* Projects: `GET /projects`, `GET|PATCH /projects/:id`, `POST /projects/:id/transition`,
  `POST /projects/:id/milestones`, `POST /project-milestones/:id/complete`.
* Activities: `GET|POST /notes`, `PATCH /notes/:id` · `GET|POST /tasks`, `PATCH /tasks/:id` ·
  `GET|POST /appointments`, `PATCH /appointments/:id` · `GET|POST /custom-fields`, `PATCH /custom-fields/:id` ·
  `POST|GET /attachments/:entityType/:entityId`, `GET /attachments/:id/url` (5-minute signed URL),
  `GET /files/download` (signed, local storage driver).

### Integrations
`GET /integrations/providers` · `GET /integrations/connections` · `POST /integrations/connections/:providerKey` ·
`GET|PATCH /integrations/connections/:id` (`:id` may be the provider key, e.g. `solcertain`) ·
`POST …/:id/enabled` · `PUT …/:id/credentials` · `POST …/:id/test` · `GET …/:id/events`,
`GET …/:id/events.csv` · `POST …/:id/deals/:dealId/sync` · `GET …/:id/mappings`,
`PUT …/:id/mappings/inbound` · `GET …/:id/inbound-logs` · `GET /integrations/events/:id` ·
`POST /integrations/events/:id/retry|revalidate|void` · `GET /integrations/deals/:dealId/events` ·
`GET /integrations/solcertain/deals` (pull API, disabled by default) · `POST /inbound/:connectionId/leads`.

The specified alias `POST /api/v1/integrations/events/:id/retry` is implemented as listed.

### Revenue & reporting
`GET /reconciliation`, `GET /reconciliation/export.csv`, `PUT /reconciliation/:revenueShareRecordId` ·
`GET|POST /partner-agreements`, `PATCH /partner-agreements/:id` ·
`GET /reports/dashboard|trend|lead-sources|rep-performance`.

## Domain events

Published inside the business transaction to `event_outbox` and routed to provider adapters:

```
lead.created  lead.assigned  lead.qualified  contact.created
appointment.scheduled  appointment.completed  appointment.no_show
deal.created  deal.stage_changed  deal.closed_won  deal.closed_lost  deal.cancelled  deal.reopened  deal.attribution_changed
contract.signed  project.created  project.installed  project.pto_approved
```

Reserved for Phase 2: `communication.received`, `communication.sent`, `consent.updated`.
`deal.closed_won` carries `isFirstClose`; only `true` is billable to lead partners.
