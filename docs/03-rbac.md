# Roles, Permissions and Record Visibility

Source of truth: `apps/api/src/modules/identity/permissions.catalog.ts`. The tables below were
generated from that file; regenerate them when the catalog changes.

## How authorization works

1. **Tenant isolation** — every request carries a `RequestContext` (`orgId`, `userId`, permissions,
   data scope, team). Every query is filtered by `organization_id`; this is unconditional.
2. **Permissions** — controllers declare `@RequirePermissions(...)`. A user's effective permissions are
   the union of all roles assigned to them. Missing permissions → `403 permission_denied` with
   `details.missing`.
3. **Record scope** — list/detail queries for contacts, leads, opportunities (and derived views: tasks,
   appointments, reports, global search) are narrowed by the widest data scope among the user's roles:

| Scope | Visible records |
| --- | --- |
| `own` | Records whose `owner_id` is the user |
| `team` | Records owned by anyone on the user's team, plus **unassigned** records (so managers can distribute) |
| `organization` | All records in the tenant |

   Out-of-scope single-record access returns `403 out_of_scope`.
4. **Business actions** — some actions re-check permissions inside the service (defence in depth):
   `deals.close_won`, `deals.cancel`, `deals.reopen` (moving a Closed Won or Cancelled deal anywhere
   else), `projects.confirm_installation`.
5. **API keys** — service keys (`sk_…`) are accepted only on routes marked `@AllowApiKey(scope)`;
   today that is only the Solcertain pull endpoint (`solcertain.deals.read`).

Permission changes take effect within ~30 seconds (principal cache TTL); disabling a user or
changing their password revokes all their sessions immediately.

## System roles

| Abbr | Role key | Name | Data scope | Responsibility |
|---|---|---|---|---|
| PA | `platform_admin` | Platform Administrator | organization | Platform-level administration |
| CA | `company_admin` | Company Administrator | organization | Company configuration |
| SM | `sales_manager` | Sales Manager | team | Team and pipeline management |
| SR | `sales_rep` | Sales Representative | own | Lead conversion and sales |
| AS | `appointment_setter` | Appointment Setter | own | Lead qualification and scheduling |
| MM | `marketing_manager` | Marketing Manager | organization | Campaign and lead performance |
| OM | `operations_manager` | Operations Manager | organization | Solar project oversight |
| PC | `project_coordinator` | Project Coordinator | organization | Post-sale project management |
| FM | `finance_manager` | Finance Manager | organization | Revenue and partner reconciliation |
| IA | `integration_admin` | Integration Administrator | organization | APIs, webhooks and integrations |
| SU | `support_rep` | Support Representative | organization | Customer communications |
| RO | `read_only` | Read-only User | organization | Restricted reporting access |

## Permission matrix

| Permission | Description | PA | CA | SM | SR | AS | MM | OM | PC | FM | IA | SU | RO |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `contacts.read` | View contacts | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `contacts.write` | Create and edit contacts | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  | ✓ |  |
| `contacts.delete` | Delete contacts | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `contacts.import` | Import contacts and leads from CSV | ✓ | ✓ | ✓ |  |  | ✓ |  |  |  |  |  |  |
| `contacts.export` | Export contacts to CSV | ✓ | ✓ | ✓ |  |  | ✓ |  |  |  |  |  |  |
| `contacts.merge` | Merge duplicate contacts | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `contacts.assign` | Bulk-assign contact owners | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `consents.write` | Record or revoke communication consent | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  | ✓ |  |
| `properties.read` | View properties | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  | ✓ | ✓ |
| `properties.write` | Create and edit properties | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ |  |  |  |  |
| `leads.read` | View leads | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  | ✓ |  | ✓ |
| `leads.write` | Create and edit leads | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |
| `leads.assign` | Assign leads to representatives | ✓ | ✓ | ✓ |  |  | ✓ |  |  |  |  |  |  |
| `leads.convert` | Convert leads to opportunities | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |
| `deals.read` | View opportunities | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `deals.write` | Create and edit opportunities | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |
| `deals.transition` | Move opportunities between open stages | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |
| `deals.close_won` | Mark opportunities Closed Won | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |
| `deals.reopen` | Reopen closed or cancelled opportunities | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `deals.cancel` | Cancel closed opportunities | ✓ | ✓ | ✓ |  |  |  | ✓ |  |  |  |  |  |
| `deals.delete` | Delete opportunities | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `contracts.read` | View contracts | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ | ✓ |  |  | ✓ |
| `contracts.write` | Create, sign and amend contracts | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |
| `projects.read` | View solar projects | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ | ✓ |  | ✓ | ✓ |
| `projects.write` | Update solar projects | ✓ | ✓ |  |  |  |  | ✓ | ✓ |  |  |  |  |
| `projects.confirm_installation` | Confirm installation | ✓ | ✓ |  |  |  |  | ✓ | ✓ |  |  |  |  |
| `tasks.read` | View tasks | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ |  | ✓ | ✓ | ✓ |
| `tasks.write` | Create and update tasks | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ |  | ✓ | ✓ |  |
| `appointments.read` | View appointments | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ |  |  | ✓ | ✓ |
| `appointments.write` | Schedule and update appointments | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ |  |  | ✓ |  |
| `reports.read` | View dashboards and reports | ✓ | ✓ | ✓ |  |  | ✓ | ✓ |  | ✓ |  |  | ✓ |
| `reports.financial` | View financial reports (contract value, cost, ROI) | ✓ | ✓ | ✓ |  |  | ✓ |  |  | ✓ |  |  |  |
| `reconciliation.read` | View partner reconciliation | ✓ | ✓ |  |  |  |  |  |  | ✓ | ✓ |  |  |
| `reconciliation.write` | Record invoices, clawbacks and reconciliation status | ✓ | ✓ |  |  |  |  |  |  | ✓ |  |  |  |
| `integrations.read` | View integrations and delivery history | ✓ | ✓ |  |  |  |  |  |  | ✓ | ✓ |  |  |
| `integrations.manage` | Configure, enable and disable integrations | ✓ | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `integrations.credentials` | Set and rotate integration credentials | ✓ | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `integrations.events.retry` | Retry, replay, revalidate and void integration events | ✓ | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `pipelines.manage` | Configure pipelines and stages | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `custom_fields.manage` | Configure custom fields | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `users.read` | View users and teams | ✓ | ✓ | ✓ |  |  | ✓ | ✓ |  |  |  |  |  |
| `users.manage` | Invite, edit and disable users; manage teams and territories | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `roles.manage` | Assign roles and permissions | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `settings.manage` | Manage organization settings | ✓ | ✓ |  |  |  |  |  |  |  |  |  |  |
| `audit.read` | View audit logs | ✓ | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `platform.admin` | Platform administration across organizations | ✓ |  |  |  |  |  |  |  |  |  |  |  |

### Notable route-level rules

| Action | Required |
| --- | --- |
| Revalidate a blocked partner event (`POST /integrations/events/:id/revalidate`) | `deals.write` (the person who corrected the data) |
| Retry / replay an event | `integrations.events.retry` |
| Void an event | `integrations.events.retry` **and** `integrations.manage` |
| Sync a deal's missing partner events | `integrations.events.retry` |
| Change billable attribution (`PUT /deals/:id/attribution`) | `deals.write` **and** `leads.assign` |
| Convert lead → opportunity | `leads.convert` **and** `deals.write` |
| Change a user's roles | `users.manage` **and** `roles.manage` |
| Grant `platform_admin` | caller must hold `platform.admin` |

## Customizing roles

* List roles with their permissions: `GET /api/v1/roles` (`users.read`).
* Permission catalogue: `GET /api/v1/permissions`.
* Replace a role's permission set: `PUT /api/v1/roles/:id/permissions` with
  `{ "permissions": ["contacts.read", ...] }` (`roles.manage`). The Platform Administrator role is
  fixed and `platform.admin` cannot be granted this way. Every change is written to the audit log
  (`role.permissions_changed`) with before/after sets.
* Assign roles to a user: `PATCH /api/v1/users/:id` with `{ "roleKeys": [...] }`.
* Data scope is a property of the role (`own` / `team` / `organization`). Phase 1 does not expose an
  endpoint to edit a system role's scope; create a copy via SQL or wait for the custom-role editor
  (roadmap).
