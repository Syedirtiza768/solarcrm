# Technical Architecture

## Stack

| Layer | Choice | Version line |
| --- | --- | --- |
| Web | Next.js App Router, React, TypeScript | Next 15.5, React 19 |
| UI | Tailwind CSS v4, shadcn-style components on Radix primitives, cmdk, dnd-kit | |
| Client state | TanStack Query (server state), Zustand (UI state), React Hook Form + Zod | |
| API | NestJS (Express), TypeScript | Nest 11 |
| ORM | TypeORM with explicit migrations | 0.3.x |
| DB | PostgreSQL | 16 |
| Cache / queues | Redis + BullMQ | Redis 7, BullMQ 5 |
| Docs | OpenAPI via @nestjs/swagger at `/api/docs` | |
| Tests | Jest (unit + DB integration), Playwright (E2E) | |
| Deploy | Docker images, docker compose for local/single host | |

> Version choice: the newest majors at the time of writing (Nest 12, TypeORM 1.x, TS 7) were
> released very recently. Phase 1 pins the previous, widely deployed and still-supported
> majors. Upgrading is a tracked roadmap item.

## Repository layout

```
apps/
  api/                 NestJS modular monolith
    src/
      common/          context, guards, decorators, errors, crypto, pagination
      database/        data source, migrations, seed
      modules/
        identity/      auth, users, roles, permissions, teams, territories, sessions
        organizations/
        contacts/      contacts, consents, contact methods, merge, CSV
        properties/
        leads/         leads, sources, providers, external refs, attribution, assignment
        pipelines/
        deals/         deals, stage history, contracts, close-won/cancel/reopen
        projects/      solar projects, stage history, installation
        activities/    activities timeline, notes, tasks, appointments, attachments
        integrations/  framework: providers, connections, credentials, outbox, delivery
          providers/solcertain/   adapter, payload builder, pull API
        revenue/       partner agreements, revenue share, reconciliation
        reporting/     dashboard KPIs, source & rep performance
        audit/         audit log
        notifications/
  web/                 Next.js app
  mock-solcertain/     development-only mock receiver (clearly labelled mock)
docs/
```

## Bounded contexts and dependencies

```
identity ─┐
          ├─> contacts ─> properties
          ├─> leads ────> contacts, properties, integrations(attribution)
          ├─> deals ────> pipelines, leads, contracts, events(outbox)
          ├─> projects ─> deals, events(outbox)
          └─> reporting (read-only SQL over all)
events (domain event bus, outbox) ─> integrations (adapter routing) ─> BullMQ delivery
```

Modules communicate through services and **domain events**. Business services never call a
partner adapter directly: they publish a domain event *inside their transaction* via
`DomainEventsService.publish(manager, event)`. The publisher writes the event to `event_outbox`
and synchronously asks every enabled integration connection's adapter to map the event to zero
or more `integration_events`, also inside the same transaction. If any write fails, the whole
business change rolls back.

## Request pipeline

1. `helmet`, `cookie-parser`, JSON body limit, request id, pino-style structured logger with
   redaction of `authorization`, `cookie`, `apiKey`, `password`, `secret`.
2. `ThrottlerGuard` (global) — 300 req/min/IP; auth routes 10 req/min.
3. `AuthGuard` — reads `sc_access` HTTP-only cookie (or `Authorization: Bearer` for API keys),
   loads user + permissions into `RequestContext`.
4. `CsrfGuard` — mutating requests from cookie sessions must send `x-csrf-token` equal to the
   `sc_csrf` cookie (double-submit).
5. `PermissionsGuard` — `@RequirePermissions('deals.close_won')`.
6. Controllers receive `@Ctx() ctx: RequestContext` (orgId, userId, permissions, dataScope,
   teamId). Every repository call is filtered by `ctx.orgId`.

## Outbound integration delivery

```
Business TX ──► event_outbox (domain event)
            └─► integration_events (status pending | blocked)  [unique org+conn+deal+stage]
COMMIT
  └─► afterCommit: enqueue BullMQ job deliver(eventId)  (best effort)
Sweeper (BullMQ repeatable, every 10s):
  - claims due events (FOR UPDATE SKIP LOCKED), enqueues deliver(eventId) with jobId=eventId
  - reclaims in_flight events whose lease expired (worker crash recovery)
Worker deliver(eventId):
  - lease row (status in_flight, locked_until = now+60s)
  - ordering gate: earlier events for same (connection, deal) must be delivered
  - POST snapshot payload with original idempotency identity
  - record integration_delivery_attempts (sanitized request/response)
  - 2xx → delivered + external_event_id
  - non-2xx/network → retry_scheduled with exponential backoff + full jitter
  - 400/401/403/404/422 → also raise admin alert + remediation task (once)
  - attempts exhausted → dead_letter + dead_letter_events row + alert
Manual retry/replay → same event row, same payload, attempt counter continues.
```

See `docs/05-solcertain-integration.md` for the state machine and field mapping.

## Tenancy

* Every table except `permissions` and `integration_providers` has `organization_id`
  (FK, indexed, part of composite unique indexes).
* Services require a `RequestContext`; there are no tenant-less repository helpers.
* BullMQ job data carries `organizationId`; the worker re-loads the event filtered by it.
* Credentials are per connection, per organization, encrypted with AES-256-GCM using
  `CREDENTIALS_ENCRYPTION_KEY`; the ciphertext includes the key version for rotation.
* Reports use the same context filter. Tests cover cross-tenant access (Scenario J).

## Security

* Passwords: `scrypt` (N=16384, r=8, p=1, 64-byte key, per-user salt) via Node crypto.
* Access token: JWT HS256, 15 min, HTTP-only, `SameSite=Lax`, `Secure` in production.
* Refresh token: opaque random 256-bit, stored hashed (SHA-256) in `user_sessions`, rotated on
  use, reuse detection revokes the session family.
* Service API keys (pull API): `sk_` prefix + random, stored as SHA-256 hash, scoped.
* Optional TOTP MFA (RFC 6238) per user.
* Audit log for logins, permission changes, deal stage changes, contract changes, integration
  settings and credential changes, revenue edits, merges.

## Scaling path

* API and worker are the same image with different entry points (`main.js`, `worker.js`).
* Stateless API; scale horizontally behind a load balancer.
* Reporting queries can move to a read replica.
* Modules can be extracted along the boundaries above; the outbox already decouples
  integrations from business transactions.
