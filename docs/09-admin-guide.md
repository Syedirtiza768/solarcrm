# Administrator Guide

For Company Administrators, Integration Administrators and Finance Managers. Every change described
here is recorded in **Administration → Audit Logs**.

## 1. Users, roles, teams and territories

* **Users** (`users.manage`): create a user with email, name, initial password (≥ 12 characters),
  roles, team and territory. Tick **Receives leads** for representatives who should get automatic
  lead distribution. Disabling a user or resetting a password revokes all of their sessions.
* **Roles** (`roles.manage`): 12 system roles are provisioned (see `docs/03-rbac.md`). You can change
  the permission set of any role except Platform Administrator.
* **Teams** group users (a team can have a manager). A Sales Manager sees records owned by their
  team plus unassigned records.
* **Territories** are defined by US states and ZIP prefixes (longest prefix wins, then state). New
  properties are mapped to a territory automatically; territories may belong to a team.
* **MFA**: each user can enable TOTP MFA from their profile.

## 2. Organization settings (`settings.manage`)

| Setting | Options | Effect |
| --- | --- | --- |
| Lead assignment | Manual · Round-robin · Territory · Team | Applied to every new lead without an explicit owner. Territory/team strategies fall back to organization-wide round-robin when no eligible rep matches. |
| Attribution policy | First touch (default) · Last touch · Manual | Decides which provider's lead is **billable** when several providers supplied the same customer. All provider records are kept. |
| Timezone | IANA zone | "Today" metrics and calendar-day calculations |
| Deal reference prefix | 2–6 capitals | Prefix of new deal IDs (e.g. `CRM-10042`); existing references never change |
| Contact window | start/end | Stored for the Phase 2 communications module (not enforced yet) |

## 3. Pipelines (`pipelines.manage`)

The default *Residential Solar Sales* pipeline has 14 progression stages and 6 outcomes. You may
rename stages, change colors, probabilities and order, add custom open stages (inserted before
Closed Won), deactivate unused open stages (only when empty) and add requirements
(`requiresProperty`, `requiresAppointment`, `requiredFields`). Stage **keys** and **semantics**
(closed_won, closed_lost, cancelled, …) are fixed — reports and integrations rely on them. Closed
Won always requires a signed primary contract with DC watts and contract value.

## 4. Solcertain integration

**Settings → Integrations → Solcertain** (`integrations.read` to view; `integrations.manage` /
`integrations.credentials` / `integrations.events.retry` to act).

| Area | What you can do |
| --- | --- |
| Status | Enable (deliver) / disable (pause). Paused connections still **record** events, so no billable close is lost; they are sent when re-enabled. |
| Environment | Mock (development receiver) · Sandbox (URL supplied by Solcertain, https only) · Production (locked unless the server sets `SOLCERTAIN_ALLOW_PRODUCTION=true`). |
| Credentials | Store or rotate the API key per environment. Keys are encrypted at rest, shown only as `••••1234`, never returned to the browser or logs. |
| Test connection | Checks configuration, key presence and TLS/HTTP reachability. **No event is sent** — the specification has no test endpoint and a synthetic event could be billable. |
| Settings | Cancellation window (days, default 90) and mode: `elapsed` (≤ 90×24 h) or `calendar_days` (organization timezone). Confirm with Solcertain before go-live. |
| Events | Every event with status, attempts, external `event_id`, sanitized request/response per attempt. Export as CSV. |
| Delivery method | Push (default). Pull or push+pull only with Solcertain's approval (push+pull requires recording the approval note). |

### Event statuses and actions

| Status | Meaning | Action |
| --- | --- | --- |
| `blocked` | Required data missing (e.g. Solcertain lead ID, ZIP). A remediation task was created for the deal owner. | Fix the record, then **Revalidate** (deal page or event). Adding the missing lead ID to the originating lead revalidates automatically. |
| `pending` / `retry_scheduled` | Waiting to send / retrying with backoff | **Retry now** if needed |
| `in_flight` | Being delivered (60 s lease; reclaimed automatically after a worker crash) | — |
| `delivered` | Partner acknowledged; `event_id` stored. Mock deliveries are labelled *mock* and never count as partner confirmations. | — |
| `dead_letter` | Attempts exhausted (12) | **Replay** (same event, same payload, no new billable event) |
| `voided` | Administratively cancelled before delivery (requires a reason; irreversible) | — |

Later events for a deal (installed, cancelled) never overtake its closed_won event. Authentication,
validation and configuration failures (HTTP 400/401/403/404/422, missing key, production locked)
raise admin notifications and an urgent remediation task, while retries continue.

**Sync deal** creates any missing events for a deal (for example after its attribution was corrected
to Solcertain after it closed).

## 5. Reconciliation (`reconciliation.read` / `reconciliation.write`)

**Intelligence → Reconciliation** lists every Solcertain-attributed deal that reached Closed Won:
lead ID, deal ID, customer, closing date, DC watts, contract value, installation and cancellation
status, cancellation eligibility, event status per stage (with environment), expected liability,
invoiced amount, clawback amount and reconciliation status. Record invoice number/amount/date and
clawbacks per row; mark rows matched / discrepancy / disputed / resolved. Export CSV for finance.

Flags highlight cases needing manual review: `reopened_after_close`, `reinstated_after_cancellation`,
`contract_amended_after_close` (the payload already sent is immutable).

**Partner agreement pricing** is **unconfigured** by default because the RevShare formula is not part
of the integration specification. Until configured, liability shows "pricing not configured". When
Solcertain confirms terms, set the model (per watt, % of contract, flat fee), rate and effective
dates; open (not yet invoiced) records are recalculated.

## 6. Consent and Do-Not-Contact

* Each contact has a consent ledger (type, channel, source, timestamp, disclosure text/version,
  company, evidence). Revocations are new rows; the latest row per channel/type is current.
* Purchased leads never imply consent for channels without evidence.
* **Do Not Contact** blocks logging contact attempts and scheduling appointments for that contact.
* Phase 2 communication modules must check the ledger, DNC and contact window before any outreach.
  Obtain legal review (TCPA, DNC, state telemarketing laws) before enabling automated outreach.

## 7. Importing leads (CSV) (`contacts.import`)

Upload on **Leads → Import** (or `POST /api/v1/leads/import`, multipart `file`, `?dryRun=true` to
validate only, `?providerKey=` default provider). Header row required; up to 5,000 rows, 5 MB.

| Column | Notes |
| --- | --- |
| `first_name` | required |
| `last_name`, `email`, `phone` | exact email match links to an existing contact; phone-only matches are flagged as possible duplicates |
| `street`, `city`, `state`, `zip` | ZIP: 5 digits or ZIP+4 (leading zeros restored) |
| `provider_key` | e.g. `solcertain`, `meta`, `google`, `purchased` |
| `external_lead_id` | Original provider lead ID — **required for Solcertain billing**; needs `provider_key` |
| `campaign`, `lead_cost`, `acquired_at` | |
| `utility_provider`, `avg_monthly_bill` | |
| `owner_email` | Assigns to that active user; otherwise the distribution strategy applies |
| `notes` | Added to the timeline |

Re-importing the same provider + external ID never creates a duplicate lead (reported as duplicate).
Each row is processed independently; errors are listed by row number.

## 8. Inbound lead webhook (provisional)

`POST /api/v1/inbound/:connectionId/leads` with `Authorization: Bearer <inbound secret>` (generate the
secret on the integration page; it is shown once). Solcertain has not yet supplied its inbound lead
specification, so a **provisional default mapping** is used until you configure field mappings:

| Inbound field | CRM field | Transform |
| --- | --- | --- |
| `lead_id` (required) | external lead ID | trim |
| `first_name` (required) | contact first name | trim |
| `last_name`, `email`, `phone` | contact | trim / lower / E.164 |
| `address`, `city`, `state`, `zip` | property | trim / upper / ZIP5 |
| `utility`, `avg_monthly_bill` | property | trim / number |
| `campaign`, `created_at` | lead | trim / ISO date |

The endpoint is idempotent per lead ID (`{"received": true, "duplicate": true}` on repeats). Every
call is logged (accepted / duplicate / rejected / unauthorized) with a redacted payload.

## 9. Audit logs (`audit.read`)

Logins and failures, user/role changes, pipeline and settings changes, contact merges/exports, deal
stage changes, Closed Won, cancellations, contract signing/amendments, integration settings and
credential changes, event retries/voids, reconciliation edits. Entries are append-only.
