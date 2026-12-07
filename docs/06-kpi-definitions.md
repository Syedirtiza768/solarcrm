# KPI Definitions

Implemented in `apps/api/src/modules/reporting/reporting.service.ts`; definitions are also returned by
`GET /api/v1/reports/dashboard` (`definitions`) so the UI shows exactly what each number means.

## Conventions

* **Period**: `[from, to)` in UTC; default = last 30 days. The comparison period is the immediately
  preceding window of equal length.
* **Cohort KPIs** use leads *acquired* in the period (rates are computed within that cohort).
* **Event KPIs** count events *occurring* in the period (e.g. first Closed Won time).
* **Snapshot KPIs** describe "now" and ignore the date range.
* Filters: team, owner, lead provider, lead source, territory. Results are always limited to the
  caller's record scope (own / team / organization).
* Users without `reports.financial` receive `null` for every money figure.

## Dashboard KPIs

| KPI | Type | Numerator | Denominator / population |
| --- | --- | --- | --- |
| Total leads | Cohort | Leads with `acquired_at` in period | — |
| New leads today | Snapshot | Leads acquired since local midnight (org timezone) | — |
| Unassigned leads | Snapshot | Open leads (not converted / not qualified / duplicate) with no owner | — |
| Awaiting contact | Snapshot | Leads in New/Assigned with 0 contact attempts | — |
| Contact rate | Cohort | Cohort leads with `first_contacted_at` set | Cohort leads |
| Qualified leads | Cohort | Cohort leads with `qualified_at` set | — |
| Appointments scheduled | Event | Consultation appointments (in-home or virtual) *created* in period | — |
| Appointments completed | Event | Consultations *starting* in period with status Completed | — |
| Show rate | Event | Completed | Completed + No-show (consultations starting in period) |
| Proposals issued | Event | Distinct deals entering stage `proposal_presented` in period | — |
| Contracts signed | Event | Contracts with `signed_at` in period, excluding void | — |
| Closed won | Event | Deals whose **first** Closed Won (`first_closed_won_at`) is in period; re-closes never count again | — |
| Closed lost | Event | Distinct deals entering a `closed_lost` stage in period | — |
| Contracted capacity | Event | Σ signed DC watts of the primary contract of deals first closed in period (gross of later cancellations) | — |
| Signed contract value | Event | Σ signed contract value (before financing fees), same deal set | — |
| Average system size | Event | Contracted capacity | Closed won |
| Average contract value | Event | Signed contract value | Closed won |
| Open pipeline value | Snapshot | Σ `estimated_value` of open deals; weighted = Σ value × stage probability (or override) | — |
| Cancellation rate | Cohort (closes) | Deals first closed in period that have since been cancelled | Closed won in period |
| Installed contract value | Event | Σ signed contract value of deals whose installation was confirmed in period | — |
| Integration issues | Snapshot | Partner events blocked, dead-lettered, or retried ≥ 3 times | — |

## Lead-source financial intelligence

`GET /api/v1/reports/lead-sources?groupBy=provider|source|campaign` — cohort = leads acquired in the
period, followed through to their converted deal.

| Metric | Formula |
| --- | --- |
| Contact / qualification / appointment rate | contacted, qualified, leads with a consultation ÷ leads |
| Show rate | leads with a completed consultation ÷ leads with a consultation |
| Close rate | deals first closed ÷ leads |
| Cancellation rate | cancelled ÷ closed won |
| Lead cost | Σ `leads.lead_cost` (provider default applied at intake when not supplied) |
| Cost per lead / qualified lead / appointment / closed deal / installed customer | lead cost ÷ the respective count |
| Acquisition cost per installed watt | lead cost ÷ Σ installed DC watts (installed and not cancelled) |
| Contracted revenue | Σ signed contract value of closed deals from the cohort |
| Installed revenue | Σ signed contract value of installed, non-cancelled deals from the cohort |
| Return on marketing spend | contracted revenue ÷ lead cost |

Revenue-share providers (Solcertain) have no per-lead cost; their cost appears in partner
reconciliation once pricing is configured (`partner_agreements`). Fixed monthly fees and referral
commissions are not yet allocated into lead cost (roadmap).

`GET /api/v1/reports/rep-performance` — per active user: leads assigned/contacted, completed
appointments, closes, contracted value (financial permission) and capacity, open deals.

## Revenue terminology

| Term | Meaning | Phase 1 |
| --- | --- | --- |
| **Signed contract value** ("contracted revenue") | Value of the signed primary contract, before financing fees | Tracked |
| **Installed revenue** | Signed value of deals with confirmed installation | Tracked |
| **Cash collected** | Money actually received from customers / financiers | **Not tracked** (needs payments/financing integration) |
| **Recognized revenue** | Revenue recognized under the company's accounting policy | **Not tracked** (belongs in the accounting system) |
| **Expected RevShare liability** | Partner pricing × contract (per agreement) | Tracked once pricing is configured; otherwise shown as "pricing not configured" |

Dashboards always label contract value as *signed contract value* — never as revenue collected or
recognized.
