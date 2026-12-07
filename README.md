# SolarOS CRM

A solar-industry CRM — a **Solar Revenue & Operations Platform** — for US residential and commercial
installers. Phase 1 delivers the production core (contacts, properties, leads, opportunities,
contracts, post-sale projects, reporting, RBAC, multi-tenancy, audit) and the first partner
integration: the **Solcertain RevShare** outbound webhook, built on a reusable integration engine
(transactional outbox, durable delivery, retries, dead-letter, reconciliation).

## Stack

Next.js 15 (App Router, TypeScript, Tailwind v4, shadcn-style UI, TanStack Query, Zustand,
React Hook Form + Zod) · NestJS 11 modular monolith · PostgreSQL 16 + TypeORM migrations ·
Redis 7 + BullMQ · OpenAPI · Jest + Playwright · Docker · GitHub Actions.

## Quickstart (local)

Requires Node 24, pnpm 10 and Docker.

```powershell
pnpm install
docker compose up -d postgres redis
Copy-Item .env.example .env
pnpm db:migrate
pnpm db:seed
pnpm dev
```

* Web: http://localhost:3000 · API docs: http://localhost:4000/api/docs
* Mock Solcertain receiver (development only): http://localhost:4100
* Tests: `pnpm --filter api test` — 51 unit + integration tests, including acceptance scenarios A–J
* E2E (browser): with the stack running and seeded, `pnpm --filter web test:e2e`
  (set `PW_CHANNEL=msedge` or `chrome` to use an installed browser instead of `npx playwright install`)

## Demo accounts (synthetic data)

All seeded accounts use the local demo password **`SolarOS-demo-2026!`** (override with
`SEED_DEMO_PASSWORD`). It is a local development value — never use the seed in production.

| Email | Role |
| --- | --- |
| `admin@sunbelt.example` | Company Administrator |
| `manager.fl@sunbelt.example` | Sales Manager (Florida team) |
| `ana.rep@sunbelt.example`, `marcus.rep@sunbelt.example`, `tex.rep@sunbelt.example` | Sales Representative |
| `setter@sunbelt.example` | Appointment Setter |
| `marketing@sunbelt.example` | Marketing Manager |
| `ops@sunbelt.example` | Operations Manager |
| `coordinator@sunbelt.example` | Project Coordinator |
| `finance@sunbelt.example` | Finance Manager |
| `integrations@sunbelt.example` | Integration Administrator |
| `support@sunbelt.example` | Support Representative |
| `readonly@sunbelt.example` | Read-only User |
| `platform@solaros.example` | Platform Administrator |
| `admin@northwind.example` | Company Administrator of a second tenant (isolation demo) |

All people, addresses, phone numbers and lead IDs in the seed are fictitious.

## Solcertain: what is real and what is mock

| Real (implemented to the specification) | Mock / pending Solcertain |
| --- | --- |
| Exact 9-field payload, `Bearer` auth, JSON, HTTP 200 `{received, event_id}` handling | Sandbox URL and test key (configure in the UI when received) |
| closed_won on first close only; installed; cancelled within the 90-day window | Production credentials — locked behind `SOLCERTAIN_ALLOW_PRODUCTION` |
| Idempotency on (deal_id, stage), outbox, retries with backoff, ordering, dead-letter, replay | Exact 90-day boundary interpretation (configurable) |
| Remediation for missing data; reconciliation report & CSV | RevShare pricing (agreement is `unconfigured`; no rate is assumed) |
| Read-only pull API (disabled by default) | Inbound lead spec (provisional webhook + configurable mapping) |

The seeded tenant runs in **mock** mode against `apps/mock-solcertain`, which validates the payload
contract and deduplicates like the partner. Mock acknowledgements are labelled `mock` everywhere and
are **never** counted as partner confirmations.

## Repository layout

```
apps/api              NestJS API + worker (modules per bounded context, migrations, seed, tests)
apps/web              Next.js web app
apps/mock-solcertain  Development-only mock of the Solcertain RevShare endpoint
docs/                 Product, architecture, data model, API, operations, admin guide, roadmap
infra/                Postgres init scripts
```

## Documentation

* [Backlog & acceptance tests](docs/00-backlog-and-acceptance.md)
* [Product requirements](docs/01-product-requirements.md) · [Architecture](docs/02-architecture.md)
* [Roles & permissions](docs/03-rbac.md) · [Data model](docs/04-data-model.md)
* [Solcertain integration](docs/05-solcertain-integration.md) · [KPI definitions](docs/06-kpi-definitions.md)
* [API](docs/07-api.md) · [Operations, env vars, backup, go-live](docs/08-operations.md)
* [Administrator guide](docs/09-admin-guide.md) · [Roadmap](docs/10-roadmap.md)
