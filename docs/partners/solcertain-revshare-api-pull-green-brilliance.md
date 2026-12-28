# Green Brilliance × Solcertain — integration specification

December 2026 · v4 · CRM: SolarOS CRM 1.0 (in-house) · Technical contact: Irtiza Hassan — irtiza@greenbrilliance.com

## Where things stand

| Part | Status | What happens next |
| --- | --- | --- |
| Lead delivery (Solcertain → us) | Live | Keep posting leads (see Inbound leads) |
| Deal reporting by API pull (you read from us) | Live | Poll nightly from now (see Endpoint) |
| Deal reporting by webhook push (we post to you) | Built to your Custom-CRM postback contract, not yet switched on | Send the signing secret by one-time Yopass link; we then configure and switch over |

## Billing rules

* **$0.10 per installed watt** (Agreement §3.1).
* A deal becomes billable when installation is confirmed. Until then it carries no billable watts.
* Systems of 2,000–30,000 W installed bill automatically; anything outside that range needs manual confirmation first.
* Clawback: 90 calendar days from `closed_at` (US Eastern).
* To report a cancellation on an installed deal, email client-success@solcertain.com with the lead ID and proof
  (Agreement §8.2). A deal cancelled before installation is never billable.

## Webhook push

```
POST https://api.verifiedsubmission.com/partner/webhooks/custom/greenbrillance
Content-Type: application/json
X-VS-Timestamp: <Unix time in milliseconds>
X-VS-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw request body>">
```

| When | `event_type` | Billable |
| --- | --- | --- |
| Deal reaches Closed Won | `deal.created` | No — no quantity is sent |
| Installation confirmed | `deal.closed_won` | Yes — `billable_quantity` is the installed watts |

At Closed Won:

```json
{
  "event_type": "deal.created",
  "event_id": "8b1f0c5e-1d2a-4f7b-9c3e-2a6d5e8f9a10",
  "occurred_at": "2026-12-03T14:22:00Z",
  "deal": {
    "partner_deal_id": "GB-10002",
    "solcertain_lead_id": "<your lead id>",
    "deal_name": "Jane Doe"
  }
}
```

At installation:

```json
{
  "event_type": "deal.closed_won",
  "event_id": "c2d94a7b-6e31-4b0a-8f52-7d19b3a4e6c8",
  "occurred_at": "2027-01-20T16:00:00Z",
  "deal": {
    "partner_deal_id": "GB-10002",
    "solcertain_lead_id": "<your lead id>",
    "deal_name": "Jane Doe",
    "billable_quantity": 8000,
    "stage": "Closed Won",
    "closed_won_at": "2026-12-03T14:22:00Z"
  }
}
```

* We treat an event as delivered only on HTTP 2xx with `"received": true`. Otherwise we retry with backoff,
  sending the same `event_id` and body.
* Your contract defines no cancellation event, so we do not send one; we report cancellations by email as above.
* We will not use the unsigned fallback URL.

## Test records — exclude from billing

| Lead ID | Note |
| --- | --- |
| `708fbf4b-58ff-4160-8a44-67da03673776` | Test lead |
| `fbe82f95-342f-4cca-be4e-65cfd019ffaf` | Test deal `GB-10001`; it appears in the pull feed as installed |
| `761e2834-f4d1-4242-b311-9c3a5f3fc2ef` | Test lead |

Nothing has been invoiced or paid on these on our side. The same applies to any `TEST-GB-` lead.

# API pull reference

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
      "deal_name": "Doe residence 8.4 kW",
      "lead_id": "lp_9f3e21",
      "solcertain_lead_id": "lp_9f3e21",
      "stage": "installed",
      "system_size_watts": 8400,
      "installed_watts": 8000,
      "solcertain_system_watts": 8000,
      "contract_value_usd": 28500.00,
      "closed_at": "2026-12-03T14:22:00Z",
      "installed_at": "2027-01-20T16:00:00Z",
      "installation_confirmed_at": "2027-01-20T16:00:00Z",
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
| — | `deal_name` | Additional: our deal name, for your records |
| `lead_id` | `lead_id` | The lead ID Solcertain delivered, preserved unchanged |
| — | `solcertain_lead_id` | Same value as `lead_id`, under the name used for invoice reconciliation |
| `stage` | `stage` | Current state: `cancelled` if `cancelled_at` is set, otherwise `installed` if `installed_at` is set, otherwise `closed_won` |
| `system_size_watts` | `system_size_watts` | Integer DC watts from the signed contract |
| — | `installed_watts` | Integer DC watts actually installed; `null` until installation is confirmed. If corrected later, the deal reappears in `updated_since` results |
| — | `solcertain_system_watts` | The billable watts: `null` until installation is confirmed, then equal to `installed_watts` |
| `contract_value_usd` | `contract_value_usd` | Signed contract value before financing fees |
| `closed_at` | `closed_at` | Time the deal first entered Closed Won; never changes, even if the deal is later reopened |
| `installed_at` | `installed_at` | `null` until installation is confirmed |
| — | `installation_confirmed_at` | Same as `installed_at`; the billable date under the per-installed-watt terms |
| — | `cancelled_at` | Additional: cancellation time. `null` again if a cancelled deal is reinstated |
| `customer_name` | `customer_name` | First + last name |
| `customer_zip` | `customer_zip` | 5-digit US ZIP as a string (leading zeros kept) |
| — | `updated_at` | Additional: last change time, for incremental sync |

Only the fields above are returned. No SSN, date of birth, financing application details, financial data
beyond contract value, or utility account numbers are ever included.

## Inbound leads (Solcertain → Green Brilliance)

Deliver each lead as its own JSON POST:

```
POST https://solarcrm.gbcenxi.com/api/v1/inbound/{CONNECTION_ID}/leads
Authorization: Bearer <inbound secret>
Content-Type: application/json
```

The connection ID and inbound secret are shared with you separately through a secure channel.

| Your field | Required | Notes |
| --- | --- | --- |
| `lead_id` (or `lp_lead_id`) | Yes | Stored unchanged and returned to you as `lead_id` / `solcertain_lead_id` |
| `first_name`, `last_name` | `first_name` yes | Send the body flat (top-level fields as named here) |
| `email`, `phone` | | Phone in any common US format |
| `address` (or `street`), `city`, `state`, `zip` | | |
| `homeowner` | | `true`/`false`/`yes`/`no` |
| `roof_shade` | | e.g. `none`, `partial`, `heavy` |
| `monthly_electric_bill`, `utility` | | |
| `trustedform_cert_url` | | Kept as consent evidence |
| `consent_timestamp`, `consent_text` | | Recorded in our consent ledger |
| `created_at` | | When the lead was generated |

Responses:

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{"received": true, "accepted": true, "duplicate": false, "status": "accepted", "lead_id": "..."}` | New lead created |
| 200 | `{"received": true, "accepted": false, "duplicate": true, "status": "duplicate", "lead_id": "..."}` | That `lead_id` was already received; nothing changed (safe to retry) |
| 401 | error JSON | Missing or wrong secret |
| 422 | error JSON listing the missing fields | Rejected — please fix and resend |

## Errors

Errors return JSON in the form `{"error": {"code": "...", "message": "..."}, "requestId": "..."}`.

| Status | Meaning |
| --- | --- |
| 400 | Invalid parameter or cursor |
| 401 | Missing, invalid, revoked or expired API key |
| 403 | The key is not permitted for this request |
| 429 | Too many requests — please retry after a short pause (a nightly poll is far below the limit) |
| 5xx | Temporary problem on our side — please retry with backoff |
