# RevShare Integration — Green Brilliance (API pull)

Prepared for Solcertain · December 2026

Green Brilliance will report RevShare deals using **Option 2 — API pull** from your Custom CRM Integration
Spec (§4). We expose a read-only REST endpoint that returns our Solcertain-attributed Closed Won deals using
the field names from your spec. We are happy to move to webhook push (Option 1) once your partner endpoint
and key are available.

## Getting started (spec §8)

| Item | Detail |
| --- | --- |
| Integration owner | Irtiza Hassan — irtiza@greenbrilliance.com |
| Option | API pull (REST, JSON over HTTPS) |
| CRM name / version | SolarOS CRM 1.0 (in-house) |

## Authentication

* A **read-only API key** dedicated to Solcertain will be shared with you separately through a secure channel.
  It can only read Solcertain deal data and cannot be used for any other part of our system.
* Send it on every request as `Authorization: Bearer <api_key>`.
* HTTPS only; plain HTTP requests are redirected and should not be used.
* We will rotate the key on request. Please tell us if it is ever exposed.
* If you allow-list outbound connections, our endpoint is served from `100.49.97.31`.

## Endpoint

```
GET https://solarcrm.gbcenxi.com/api/v1/integrations/solcertain/deals
```

Returns Green Brilliance deals that are attributed to Solcertain and have reached **Closed Won**
(the closed-won filter is built in). Results are ordered by `updated_at`, then by an internal id, so paging is
stable.

| Query parameter | Meaning |
| --- | --- |
| `updated_since` | ISO 8601. Deals changed at or after this time — use for the nightly incremental poll |
| `stage` | `closed_won` (not installed, not cancelled) · `installed` · `cancelled` |
| `closed_from`, `closed_to` | ISO 8601 range on the original Closed Won timestamp |
| `installed` | `true` / `false` |
| `limit` | 1–200 (default 100) |
| `cursor` | Value of `next_cursor` from the previous page |

### Recommended nightly poll

1. Request `?updated_since=<start time of your previous successful run>&limit=200`.
2. While `next_cursor` is not `null`, repeat the request with `&cursor=<next_cursor>` (keep the other parameters).
3. Store the start time of this run for the next night.

Each deal's identity is `deal_id` + `stage`, so reading the same deal again is safe. A deal reappears in the
results whenever it changes — for example when installation is confirmed or it is cancelled — with its
`stage` updated accordingly. For the first sync, omit `updated_since` to read all history.

## Response

```json
{
  "data": [
    {
      "deal_id": "GB-10001",
      "lead_id": "lp_9f3e21",
      "stage": "closed_won",
      "system_size_watts": 8400,
      "contract_value_usd": 28500.00,
      "closed_at": "2026-12-03T14:22:00Z",
      "installed_at": null,
      "cancelled_at": null,
      "customer_name": "Jane Doe",
      "customer_zip": "32607",
      "updated_at": "2026-12-03T14:22:05.120Z"
    }
  ],
  "next_cursor": null
}
```

## Field mapping (your spec §2 → our response)

Our field names match your spec exactly; no translation is needed.

| Spec field | Our field | Notes |
| --- | --- | --- |
| `deal_id` | `deal_id` | Stable internal deal ID that never changes (format `GB-<number>`) |
| `lead_id` | `lead_id` | The lead ID Solcertain delivered, preserved unchanged |
| `stage` | `stage` | Current state: `cancelled` if `cancelled_at` is set, otherwise `installed` if `installed_at` is set, otherwise `closed_won` |
| `system_size_watts` | `system_size_watts` | Integer DC watts from the signed contract |
| `contract_value_usd` | `contract_value_usd` | Signed contract value before financing fees |
| `closed_at` | `closed_at` | Time the deal first entered Closed Won; never changes, even if the deal is later reopened |
| `installed_at` | `installed_at` | `null` until installation is confirmed |
| — | `cancelled_at` | Additional: cancellation time, so you can apply the 90-day clawback window against `closed_at` |
| `customer_name` | `customer_name` | First + last name |
| `customer_zip` | `customer_zip` | 5-digit US ZIP as a string (leading zeros kept) |
| — | `updated_at` | Additional: last change time, for incremental sync |

Only the fields above are returned. No SSN, date of birth, financing application details, financial data
beyond contract value, or utility account numbers are ever included.

## Errors

Errors return JSON in the form `{"error": {"code": "...", "message": "..."}, "requestId": "..."}`.

| Status | Meaning |
| --- | --- |
| 400 | Invalid parameter or cursor |
| 401 | Missing, invalid, revoked or expired API key |
| 403 | The key is not permitted for this request |
| 429 | Too many requests — please retry after a short pause (a nightly poll is far below the limit) |
| 5xx | Temporary problem on our side — please retry with backoff |

## Testing (spec §7)

1. Confirm you can authenticate: the endpoint returns HTTP 200 with `{"data": [], "next_cursor": null}` until
   test deals exist.
2. Send us 3–5 test lead IDs. We will close clearly labelled test deals against them (customer names prefixed
   "TEST").
3. Poll the endpoint and confirm receipt, parsing and matching on your side.
4. Tell us how you would like the test deals handled afterwards, and we will treat the integration as live.

## Questions we would like to confirm

* **Inbound leads:** how you will deliver leads to us (webhook format, fields, authentication), so your
  `lead_id` is captured automatically.
* **RevShare pricing:** the formula (per watt, percentage of contract value, or flat fee), so our reconciliation
  matches your invoices.
* **90-day window:** whether it means 90 × 24 hours from `closed_at` or 90 calendar days.
* **Duplicate leads:** your attribution rule when another provider supplied the same homeowner.
* **Changes after close:** how contract amendments (system size or value) and reinstated cancellations should be
  handled.
* **Invoices:** format and timing, for reconciliation.
* **Webhook push:** when your partner endpoint and key will be available, if you would prefer push.

**Contact:** Irtiza Hassan — irtiza@greenbrilliance.com
