# Solcertain RevShare Integration

Implements the Solcertain RevShare Custom CRM Integration Specification as a provider adapter
(`apps/api/src/modules/integrations/providers/solcertain`). Primary method: **webhook push**.
A read-only pull API exists but is disabled unless an Integration Administrator selects it.

## Endpoint contract (unchanged from the specification)

| | |
| --- | --- |
| Production URL | `POST https://api.solcertain.com/v1/partner/revshare/events` |
| Auth | `Authorization: Bearer <partner_api_key>` |
| Content-Type | `application/json` |
| Success | HTTP 200 `{"received": true, "event_id": "evt_..."}` |
| Duplicate identity | (`deal_id`, `stage`) |
| Retries | non-2xx retried with exponential backoff |

Sandbox URL and test key are entered on **Settings → Integrations → Solcertain** when
Solcertain provides them. Until then the connection runs in **mock** mode against
`apps/mock-solcertain`, whose responses are labelled `environment: mock` everywhere and whose
event IDs start with `mock_evt_`. Mock acknowledgements never count as partner confirmations
in reconciliation.

### Request authentication options

Configured per connection (Settings → Integrations → Solcertain → Request authentication):

| `authMode` | What is sent |
| --- | --- |
| `bearer` (default) | `Authorization: Bearer <stored key>` |
| `hmac_sha256` | No bearer token. `signatureHeader` (default `X-Signature`) carries HMAC-SHA256 of the exact request body, keyed with the stored secret, as `sha256=<hex>`, `<hex>` or `<base64>` (`signatureFormat`). If `signatureTimestampHeader` is set, that header carries Unix milliseconds and the signed string is `<timestamp>.<body>`. |

`endpointUrl` overrides the server's production URL for partner-specific webhooks
(e.g. `https://api.verifiedsubmission.com/partner/webhooks/custom/green-brilliance`). Production delivery still
requires `SOLCERTAIN_ALLOW_PRODUCTION=true` on the server and an active production secret. Delivery logs store the
signature headers but never the secret.

### Payload format

`payloadFormat` selects the body shape (Settings → Integrations → Solcertain → Endpoint & environment).

* `revshare` (default): the nine fields under *Field-level mapping*.
* `vs_custom_crm`: Verified Submission's "Custom-CRM postback contract". Use it with a
  `/partner/webhooks/custom/<slug>` endpoint, `authMode: hmac_sha256`, `signatureHeader: X-VS-Signature`,
  `signatureTimestampHeader: X-VS-Timestamp` and `signatureFormat: sha256=hex`.

| CRM stage | `event_type` | `occurred_at` |
| --- | --- | --- |
| `closed_won` | `deal.created` (not billable) | closed_at |
| `installed` | `deal.closed_won` (billable) | installed_at |
| `cancelled` | not sent: held with an admin alert | |

Commission is per installed watt, but the contract creates and freezes the billable row on
`deal.closed_won`, so that event is sent only at installation. `deal` carries `partner_deal_id`,
`solcertain_lead_id`, `deal_name` and, on the billable event, `billable_quantity` (installed watts), `stage`
and `closed_won_at`. Only an HTTP 2xx with `received: true` counts as delivered. The mock receiver
understands only `revshare`.

For the same reason the pull feed leaves `solcertain_system_watts` null until installation is confirmed.

**Before switching a connection from pull to push:** unsent events queued while on pull are delivered on the
switch. Void the ones for test deals first.

## Field-level mapping

| Spec field | Type | Source in CRM | Rules |
| --- | --- | --- | --- |
| `deal_id` | string | `deals.reference` (e.g. `CRM-10042`) | Assigned at creation from a per-org sequence; immutable |
| `lead_id` | string | `external_lead_references.external_id` where provider = Solcertain and the reference is the deal's billable attribution | Never overwritten; required |
| `stage` | string | event kind | `closed_won` \| `installed` \| `cancelled` |
| `system_size_watts` | integer | `contracts.system_size_watts` of the signed primary contract (DC) | > 0, integer; UI enters kW, stored as W |
| `contract_value_usd` | number | `contracts.contract_value` (`numeric(14,2)`) | > 0, signed value before financing fees; serialized as a JSON number with ≤ 2 decimals |
| `closed_at` | ISO 8601 | `deals.first_closed_won_at` | Original first close; never updated |
| `installed_at` | ISO 8601 \| null | `solar_projects.installed_at` | `null` on closed_won; required on installed |
| `customer_name` | string | `contacts.first_name + ' ' + contacts.last_name` | Both parts required |
| `customer_zip` | string | `properties.zip` (first 5 digits) | `^\d{5}$`, stored and sent as string (leading zeros kept) |

No other customer data is transmitted. The payload builder uses an allow-list of exactly the
nine fields above; a unit test asserts the key set.

## Event triggers

| Domain event | Solcertain stage | Conditions |
| --- | --- | --- |
| `deal.closed_won` with `isFirstClose = true` | `closed_won` | Deal is Solcertain-attributed |
| `project.installed` | `installed` | Deal is Solcertain-attributed and has a closed_won event |
| `deal.cancelled` | `cancelled` | Deal was closed won and cancellation is inside the window |

`deal.closed_won` with `isFirstClose = false` (re-close after reopen) produces nothing.
Cancellation outside the window is recorded internally (`deals.cancelled_at`, reason,
`revenue_share_records.clawback_status = 'not_eligible'`) and produces no event.

### Cancellation window

* `cancellation_window_days` (default 90).
* `cancellation_window_mode`:
  * `elapsed` (default): eligible when `cancelled_at - closed_at <= window_days × 24h`.
  * `calendar_days`: eligible when the cancellation's calendar date (in the organization's
    timezone) is ≤ closing calendar date + `window_days`.
* Boundary tests: exactly 90×24h → eligible; 90×24h + 1s → not eligible (elapsed mode).
* **Confirm the contractual interpretation with Solcertain before production activation.**

## Validation (closed_won)

Performed when the event is created, inside the close-won transaction:

1. Deal has a Solcertain attribution with a non-empty external lead ID.
2. Primary contract `status = signed` with `signed_at`.
3. `system_size_watts` integer > 0.
4. `contract_value` > 0.
5. Contact first & last name; property ZIP matches `^\d{5}(-\d{4})?$`.

Contract requirements (2–4) are enforced for **every** Closed Won (business rule). Partner
requirements (1, 5) never block the sale: when they fail, the integration event is stored as
`blocked` with `validation_errors`, `deals.integration_status = 'needs_correction'`, and a
remediation task + admin notification are created. After correcting the record, a user clicks
**Revalidate** (deal page or integration page) which rebuilds the not-yet-sent payload and
moves the event to `pending`.

## Event state machine

```
                ┌──────────── revalidate (ok) ─────────────┐
   create ──► blocked ──── revalidate (still invalid) ──► blocked
     │                                                     │
     └──► pending ──claim──► in_flight ──2xx──► delivered  │
              ▲                 │                          │
              │                 ├─non-2xx / network──► retry_scheduled ──due──┘(pending)
              │                 │                               │
              │                 └─lease expired (crash)─► pending
              │                                                 │
              └──── manual retry ◄── dead_letter ◄── attempts exhausted
                                       cancelled_by_admin (never sent, admin void)
```

* `pending`/`retry_scheduled` events are only claimed when every earlier event for the same
  (connection, deal) is `delivered` — closed_won can never be overtaken.
* Uniqueness: `UNIQUE (organization_id, connection_id, deal_id, stage)`.
* Payload is snapshotted on creation (or on revalidation while never attempted) and is
  immutable after the first attempt. Retries send the identical body.
* Backoff: `min(6h, 30s × 2^(attempt-1))` with full jitter; 12 attempts before dead-letter.
* HTTP 400/401/403/404/422 additionally raise an admin alert and a remediation task.

## Pull API (alternative, disabled by default)

`GET /api/v1/integrations/solcertain/deals` with a scoped read-only service key
(`Authorization: Bearer sk_...`, scope `solcertain.deals.read`).

Query: `stage`, `closed_from`, `closed_to`, `installed` (true/false), `updated_since`,
`limit` (≤ 200), `cursor`. Ordered by `(updated_at, id)`; `next_cursor` supports incremental
sync. Returns only Solcertain-attributed deals that have reached Closed Won, with the same nine
fields plus `updated_at`. Returns 403 unless the connection's `delivery_method` is `pull` (or
`push_and_pull` with an explicit approval note).

## Onboarding test events

`pnpm --filter api solcertain:test-events` (against the configured sandbox) creates five
synthetic deals and drives: closed_won, installed, eligible cancellation, duplicate delivery
(re-POST of an already delivered event), and an additional closed_won. Results are listed on the
integration page for confirmation with Solcertain (stephen@solcertain.com).

Information the solar company sends Solcertain: responsible developer/admin name + email,
method **webhook push**, CRM name **SolarOS CRM** and version (see `/api/v1/health`).
