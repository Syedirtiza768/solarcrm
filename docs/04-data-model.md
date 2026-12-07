# Data Model

Entities live next to their bounded context (`apps/api/src/modules/*/*.entities.ts`) and are
registered in `apps/api/src/database/entities.ts`. The schema is created only by migrations
(`apps/api/src/database/migrations`); `synchronize` is always off. Column names are snake_case
(`SnakeNamingStrategy`).

## Core relationships

```mermaid
erDiagram
  organizations ||--|| organization_settings : has
  organizations ||--o{ users : employs
  organizations ||--o{ roles : defines
  roles }o--o{ permissions : "role_permissions"
  users }o--o{ roles : "user_roles"
  teams ||--o{ users : groups
  territories ||--o{ users : covers
  teams ||--o{ territories : owns

  contacts ||--o{ contact_consents : "consent ledger"
  contacts ||--o{ contact_methods : has
  contacts }o--o{ properties : "contact_properties"
  contacts ||--o{ leads : "acquired as"
  properties ||--o{ leads : "for"
  lead_providers ||--o{ leads : supplies
  lead_sources ||--o{ leads : tags
  leads ||--o{ external_lead_references : "original IDs (immutable)"
  leads ||--o{ lead_assignments : history
  leads ||--o| deals : "converted to"
  deals ||--o{ attribution_records : "billable provider"

  pipelines ||--o{ pipeline_stages : has
  deals }o--|| pipeline_stages : "current stage"
  deals ||--o{ deal_stage_history : "append-only"
  deals ||--o{ deal_owners : "ownership/splits"
  deals ||--o{ contracts : has
  contracts ||--o{ contract_documents : has
  deals ||--o| solar_projects : "post-sale"
  solar_projects }o--|| project_stages : "current stage"
  solar_projects ||--o{ project_stage_history : history
  solar_projects ||--o{ project_milestones : has

  integration_providers ||--o{ integration_connections : "per org"
  integration_connections ||--o{ integration_credentials : "encrypted"
  integration_connections ||--o{ integration_events : emits
  integration_connections ||--o{ integration_field_mappings : maps
  integration_events ||--o{ integration_delivery_attempts : attempts
  integration_events ||--o{ dead_letter_events : "on exhaustion"
  event_outbox ||--o{ integration_events : "source domain event"
  deals ||--o{ integration_events : subject

  lead_providers ||--o{ partner_agreements : "commercial terms"
  deals ||--o{ revenue_share_records : "partner liability"
  revenue_share_records ||--o| reconciliation_records : reconciled
```

Activity-type tables (`activities`, `notes`, `tasks`, `appointments`, `attachments`) carry nullable
link columns (`contact_id`, `lead_id`, `deal_id`, `property_id`, `project_id`) so one row can appear
on several timelines. `audit_logs`, `notifications`, `saved_views`, `tags`, `custom_field_definitions`,
`api_keys`, `user_sessions`, `idempotency_keys`, `integration_inbound_logs` and `org_units`
complete the schema (55 entities; 57 tables including the `role_permissions` and `user_roles` join tables).

## Tenancy rules

* Every table except the global catalogues (`permissions`, `integration_providers`) has
  `organization_id` (FK → `organizations`, `ON DELETE CASCADE`, indexed). `audit_logs` stores
  `organization_id` without an FK so audit history survives independently.
* Uniqueness that is meaningful per tenant includes `organization_id`
  (e.g. `deals (organization_id, reference)`, `lead_providers (organization_id, key)`).
* Services never query without `ctx.orgId`; background jobs re-load events filtered by their stored
  `organization_id`. Storage keys are prefixed with the organization id and checked on download.
* Hierarchy: `organizations.parent_id` (platform → organization), `org_units` (business unit → branch
  → department), `teams`, `territories` (states + ZIP prefixes).

## Key constraints and indexes

| Table | Constraint / index | Purpose |
| --- | --- | --- |
| `external_lead_references` | UNIQUE (organization_id, provider_id, external_id) | One lead per provider record; idempotent intake |
| `deals` | UNIQUE (organization_id, reference) | Stable human-readable `deal_id` sent to partners |
| `deal_stage_history` | partial UNIQUE (deal_id) WHERE is_first_closed_won | At most one first Closed Won per deal |
| `integration_events` | UNIQUE (organization_id, connection_id, subject_type, subject_id, event_key) `uq_integration_event_identity` | One event per (deal, stage) per connection — no duplicate billing |
| `integration_events` | partial index on next_attempt_at WHERE status IN (pending, retry_scheduled) | Sweeper scan |
| `integration_connections` | partial UNIQUE (organization_id, provider_key) WHERE status <> 'archived' | One live connection per provider |
| `integration_credentials` | partial UNIQUE (connection_id, kind, environment) WHERE is_active | One active key per environment; rotations keep history |
| `revenue_share_records` | UNIQUE (organization_id, deal_id, provider_id) | One liability record per deal/provider |
| `reconciliation_records` | UNIQUE (organization_id, revenue_share_record_id) | One reconciliation per liability |
| `pipeline_stages` | UNIQUE (pipeline_id, key) | Stable stage identifiers |
| `idempotency_keys` | UNIQUE (organization_id, key, route) | Request replay protection |
| `contacts` | indexes on (org, normalized_email), (org, normalized_phone); GIN full-text | Duplicate detection & search |
| `contracts` | CHECK system_size_watts > 0, contract_value > 0 | Data sanity |
| `properties` | CHECK zip ~ `^[0-9]{5}(-[0-9]{4})?$` | ZIP kept as text (leading zeros) |
| `integration_events` | CHECK status IN (…) | State machine values |

## Database-enforced invariants (migration `IntegrityGuards`)

| Trigger | Effect |
| --- | --- |
| `audit_logs_append_only` | Blocks UPDATE/DELETE of audit rows |
| `deal_stage_history_append_only` | Blocks UPDATE of stage history (cascade delete with the tenant is allowed) |
| `external_lead_references_immutable` | `external_id`, `provider_id`, `lead_id` can never change |
| `deals_first_close_immutable` | `first_closed_won_at` cannot change once set; `reference` is immutable |
| `integration_events_payload_immutable` | Payload is frozen after the first delivery attempt; event identity is immutable |

These hold even if application code is wrong.

## Money, sizes and time

* Money: `numeric(14,2)` (returned as strings by the driver; never floats in storage).
* System size: integer DC **watts** (`contracts.system_size_watts`); UI enters/displays kW.
* Timestamps: `timestamptz`, stored in UTC; displayed in the viewer's timezone. Organization timezone
  is used for "today" and calendar-day calculations.
* ZIP: `varchar(10)` text.

## Custom fields

`custom_field_definitions` defines fields per entity type (contact, lead, deal, property). Values are
stored in each record's `custom_fields` **jsonb** column and validated/coerced against the active
definitions on every write (`CustomFieldsService.validate`: unknown keys rejected, types coerced,
select options enforced, required fields checked on create). The originally proposed
`custom_field_values` EAV table was intentionally replaced by validated jsonb: it keeps reads to a
single row, supports GIN indexing when needed, and avoids join fan-out in list views. Field `key`,
`entity_type` and `field_type` are immutable after creation.

## Lifecycle and retention

| Data | Policy |
| --- | --- |
| Audit log | Append-only, retained indefinitely (export/archive externally if required) |
| Deal / project stage history | Append-only, retained for the life of the deal |
| Contacts, leads, deals, properties | Soft delete (`deleted_at`); merged contacts keep `merged_into_id`. Deals that reached Closed Won cannot be deleted |
| External lead references | Never modified or deleted (RESTRICT FKs) |
| Integration events & delivery attempts | Retained (billing evidence); voided events stay with reason in `metadata` |
| Dead letters | Retained with resolution (`replayed` / `voided`) |
| Idempotency keys | `expires_at` = 24 h; safe to purge expired rows with a scheduled job |
| User sessions | Expire after `REFRESH_TOKEN_TTL_DAYS`; revoked rows may be purged after expiry |
| Consent ledger | Append-only by convention; current state = latest row per (channel, type) |
| Attachments | Object storage keyed by org; DB row holds checksum + metadata |

Data-subject deletion requests: soft-delete the contact, then (after legal review) redact PII
columns; keep partner billing records (`deals.reference`, lead IDs, amounts) as required by the
partner agreement.
