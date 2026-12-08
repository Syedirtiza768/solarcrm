# Solcertain RevShare — API pull onboarding (Green Brilliance)

Integration option: **Option 2 — API pull** (spec §4). Webhook push is not used while pull is active, so each
deal is reported through one channel only.

| Spec §8 item | Answer |
| --- | --- |
| Integration owner | Irtiza Hassan — irtiza@greenbrilliance.com |
| Option | API pull (REST) |
| CRM name / version | SolarOS CRM 1.0 (in-house) |

## Credential

* **Read-only API key**, scope `solcertain.deals.read`, valid until 2027-12-08, one key for Solcertain only.
* The key is stored on the production server, readable by root only:
  `sudo cat /opt/solaros/SOLCERTAIN_PULL_KEY_green-brilliance.txt`
  Send it to Solcertain through a secure channel (not plain email). Rotate/revoke anytime in
  **Settings → Integrations → Solcertain → Pull API**.
* Send as `Authorization: Bearer <key>`. HTTPS only (HTTP redirects to HTTPS).
* Requests come from Solcertain to us; our server's address is `100.49.97.31` if they need it for allow-lists.

## Endpoint

```
GET https://solarcrm.gbcenxi.com/api/v1/integrations/solcertain/deals
```

Returns only Green Brilliance deals that are attributed to Solcertain and have reached **Closed Won**
(closed-won filter is built in). Ordered by `updated_at`, then id.

| Query parameter | Meaning |
| --- | --- |
| `updated_since` | ISO 8601. Deals changed at/after this time — **use for the nightly incremental poll** |
| `stage` | `closed_won` (not installed, not cancelled) · `installed` · `cancelled` |
| `closed_from`, `closed_to` | ISO 8601 range on the original Closed Won timestamp |
| `installed` | `true` / `false` |
| `limit` | 1–200, default 100 |
| `cursor` | value of `next_cursor` from the previous page |

**Nightly poll:** request with `updated_since=<start time of your previous successful run>`, then follow
`next_cursor` until it is `null`. Re-reading a deal is safe — identity is `deal_id` + `stage`.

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

## Field mapping (spec §2 → our response)

Our field names are identical to the spec; no translation is needed.

| Spec field | Our field | Notes |
| --- | --- | --- |
| `deal_id` | `deal_id` | Stable, never changes (format `GB-<number>`) |
| `lead_id` | `lead_id` | The ID Solcertain delivered with the lead, preserved unchanged. `null` only if it was never recorded — such deals are flagged for correction in our CRM |
| `stage` | `stage` | Current state: `cancelled` if `cancelled_at` is set, else `installed` if `installed_at` is set, else `closed_won` |
| `system_size_watts` | `system_size_watts` | Integer DC watts from the signed contract |
| `contract_value_usd` | `contract_value_usd` | Signed contract value before financing fees |
| `closed_at` | `closed_at` | Original first Closed Won time; never changes, even if the deal is reopened |
| `installed_at` | `installed_at` | `null` until installation is confirmed |
| — | `cancelled_at` | Extra: cancellation time. Compare with `closed_at` to apply the 90-day clawback window |
| `customer_name` | `customer_name` | First + last |
| `customer_zip` | `customer_zip` | 5-digit string (leading zeros kept) |
| — | `updated_at` | Extra: for incremental sync |

No other personal data is returned (no SSN, DOB, financing details or utility account numbers).

## Testing (spec §7)

Once Solcertain confirms they can authenticate, close 3–5 clearly labelled test deals in Green Brilliance
(for example customer names prefixed "TEST") with test lead IDs Solcertain provides, let them poll, confirm
parsing and matching, then void/cancel the test deals per their instruction.

## Switching to webhook push later

When Solcertain's API (`api.solcertain.com`, which had no DNS record as of 2026-12-08) and a partner key exist:
enter the key and environment in **Settings → Integrations → Solcertain**, set the method to **Push**, enable
delivery, and revoke the pull key. Agree the cut-over date with Solcertain; they dedupe on `deal_id` + `stage`.
