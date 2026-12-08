# Operations Guide

## Processes

| Process | Command | Role |
| --- | --- | --- |
| `api` | `node dist/main.js` | REST API, SSE, Swagger. With `RUN_WORKER_IN_API=true` it also runs the delivery worker (convenient for single-host/dev). |
| `worker` | `node dist/worker.js` | BullMQ consumer + outbox sweeper for partner deliveries. Scale independently of the API. |
| `web` | Next.js standalone server | UI; proxies `/api/v1/*` and `/api/docs` to the API (same-origin cookies). |
| `postgres` | PostgreSQL 16 | **Source of truth**, including all integration events. |
| `redis` | Redis 7 | BullMQ wake-up signals + SSE fan-out. Non-authoritative: losing Redis loses no events (the sweeper re-enqueues due events from Postgres). |
| `mock-solcertain` | `node apps/mock-solcertain/server.js` | **Development only.** Mock RevShare receiver on :4100; responses are labelled `environment: mock`. |

## Local development quickstart

```powershell
pnpm install
docker compose up -d postgres redis
Copy-Item .env.example .env        # first time only; dev defaults work as-is
pnpm db:migrate
pnpm db:seed                       # synthetic demo tenant; `pnpm --filter api seed --reset` to recreate
pnpm dev                           # api :4000, web :3000, mock Solcertain :4100
```

Open http://localhost:3000 (demo accounts in the README) and http://localhost:4000/api/docs.
Tests: `pnpm --filter api test` (uses `TEST_DATABASE_URL`; the schema is dropped and re-migrated).
The `solaros_test` database is created by `infra/postgres/init/01-test-db.sql` on first container start.

## Environment variables

| Variable | Default (dev) | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enables secure cookies and strict secret checks; `test` disables Redis/queues |
| `API_PORT` | `4000` | |
| `WEB_ORIGIN` | `http://localhost:3000` | CORS origin for the API |
| `DATABASE_URL` | `postgres://solaros:solaros@localhost:5432/solaros` | |
| `TEST_DATABASE_URL` | `…/solaros_test` | Jest integration suite (dropped & recreated) |
| `DB_POOL_MAX` | `20` | Optional, pg pool size per process |
| `TYPEORM_LOGGING` | unset | `true` logs SQL |
| `REDIS_URL` | `redis://localhost:6379` | `rediss://` for TLS |
| `JWT_SECRET` | dev placeholder | **Required.** In production ≥ 48 chars and must not contain `change-me` (startup fails otherwise) |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access cookie lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | `7` | Refresh session lifetime |
| `CREDENTIALS_ENCRYPTION_KEY` | dev placeholder | **Required.** 32 random bytes, base64. Encrypts partner API keys, inbound secrets, MFA secrets |
| `CREDENTIALS_ENCRYPTION_KEY_VERSION` | `1` | Stamped into every ciphertext |
| `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` | empty | Previous key (decrypt-only) during rotation; treated as version − 1 |
| `SOLCERTAIN_PRODUCTION_URL` | `https://api.solcertain.com/v1/partner/revshare/events` | From the specification |
| `SOLCERTAIN_MOCK_URL` | `http://localhost:4100/v1/partner/revshare/events` | Mock receiver |
| `SOLCERTAIN_ALLOW_PRODUCTION` | `false` | Server-level lock. Production environment, production credentials and production delivery are refused unless `true` |
| `RUN_WORKER_IN_API` | `true` | Set `false` when running a separate worker |
| `OUTBOX_SWEEP_INTERVAL_MS` | `10000` | Sweeper cadence (also reclaims expired leases) |
| `DELIVERY_MAX_ATTEMPTS` | `12` | Attempts before dead-letter |
| `DELIVERY_BASE_DELAY_MS` | `30000` | Backoff base: delay ∈ [d/2, d], d = min(max, base·2^(n−1)) |
| `DELIVERY_MAX_DELAY_MS` | `21600000` | 6 h cap |
| `DELIVERY_TIMEOUT_MS` | `15000` | Per-request timeout |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | empty bucket | When `S3_BUCKET` is set, attachments go to S3-compatible storage (SSE-AES256) with presigned downloads |
| `LOCAL_STORAGE_DIR` | `./storage` | Local attachment driver (dev) |
| `LOG_LEVEL` | `info` | `error` / `warn` / `info` / `debug` / `verbose` |
| `API_INTERNAL_URL` | `http://localhost:4000` | Web → API proxy target. **Baked in at web build time** for standalone images (Docker build arg) |
| `MIGRATE_ON_START` | `false` | API image only: run pending migrations before start |
| `SEED_DEMO_PASSWORD` | `SolarOS-demo-2026!` | Seed only (local demo accounts) |
| `MOCK_API_KEY`, `PORT` | `mock_test_key_0001`, `4100` | Mock receiver only |

Generate secrets:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # CREDENTIALS_ENCRYPTION_KEY
```

## Production deployment (single host, Docker Compose)

```powershell
docker compose --profile app build
docker compose --profile app up -d postgres redis
docker compose --profile app run --rm -e MIGRATE_ON_START=true api node node_modules/typeorm/cli.js -d dist/database/data-source.js migration:run
docker compose --profile app up -d api worker web
```

The `mock-solcertain` service is in its own `mock` profile and never starts with `--profile app`;
for a local full stack use `docker compose --profile app --profile mock up -d`. Put a TLS-terminating reverse proxy in front of `web` (HTTPS is required for secure
cookies). For multi-host/cloud: run `api` (N replicas, stateless), `worker` (≥ 1 replica), managed
PostgreSQL and Redis; run migrations once per release as a job, not on every replica.

Scaling notes: deliveries are claimed with an atomic `UPDATE … RETURNING` lease, so any number of
workers is safe; per-deal ordering is enforced in SQL. Reporting queries can be pointed at a read
replica later.

## Backup and recovery

* **PostgreSQL holds everything that matters** (CRM data, outbox, integration events, audit).
  Use managed backups with point-in-time recovery (WAL archiving, ≥ 14-day retention) in production.
* Logical backup:

  ```powershell
  docker compose exec -T postgres pg_dump -U solaros -Fc solaros > solaros-$(Get-Date -Format yyyyMMdd).dump
  ```

* Restore into an empty database:

  ```powershell
  docker compose exec -T postgres createdb -U solaros solaros_restore
  Get-Content -AsByteStream solaros-20261207.dump | docker compose exec -T postgres pg_restore -U solaros -d solaros_restore --no-owner
  ```

* After a restore, start the worker: events that were pending/retrying resume automatically; events
  recorded as `delivered` are not re-sent. If you restored to a point *before* a delivery that the
  partner did receive, the re-send is safe because Solcertain deduplicates on (`deal_id`, `stage`).
* Redis needs no backup (AOF is enabled only to smooth restarts).
* Attachments: back up the S3 bucket (versioning recommended) or `LOCAL_STORAGE_DIR`.
* Test restores quarterly.

## Key and secret rotation

| Secret | Procedure |
| --- | --- |
| `JWT_SECRET` | Replace and restart API. Access tokens become invalid; browsers transparently refresh (refresh tokens are opaque DB records), pending MFA challenges must restart. |
| `CREDENTIALS_ENCRYPTION_KEY` | 1) Set the old key as `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`, the new key as `CREDENTIALS_ENCRYPTION_KEY`, increment `CREDENTIALS_ENCRYPTION_KEY_VERSION`. 2) Restart API and worker (old ciphertexts still decrypt). 3) Re-enter each integration credential on the integration page (re-encrypts with the new key) and ask MFA users to re-enroll. 4) When no ciphertext with the old version remains (`SELECT key_version, count(*) FROM integration_credentials WHERE is_active GROUP BY 1`), remove `_PREVIOUS`. A bulk re-encryption script is a roadmap item. |
| Solcertain API key | Settings → Integrations → Solcertain → *Rotate key* for the environment. The previous key is deactivated (kept for audit). Delivery uses the new key immediately. |
| Inbound webhook secret | Same page → *Generate inbound secret* (shown once). Update the sender, then the old secret stops working. |
| Service API keys (pull) | Create a new key, switch the client, revoke the old one (`DELETE /api-keys/:id`). |

## Solcertain go-live checklist

1. Send Solcertain (stephen@solcertain.com) the responsible developer/admin name and email, the
   method **webhook push**, and CRM name/version (**SolarOS CRM 1.0.0**, see `/api/v1/health`).
2. Receive the sandbox URL and test API key. Integration page → environment **Sandbox**, set the
   sandbox endpoint (https only), store the sandbox key, *Test connection* (reachability only — no
   event is sent), enable.
3. Run `pnpm --filter api solcertain:test-events` (refuses production) and review the printed table
   with Solcertain: receipt, parsing, matching, duplicate handling (`deal_id` + `stage`).
4. **Confirm the 90-day cancellation boundary** (elapsed 90×24 h vs calendar days) and set
   `cancellationWindowMode` accordingly. Confirm treatment of reinstatements and contract amendments.
5. Get written approval to activate production; receive production credentials.
6. Set `SOLCERTAIN_ALLOW_PRODUCTION=true`, restart API/worker.
7. Store the production key, switch environment to **Production**, keep the integration paused until
   the first production close is ready, then enable.
8. Watch the integration page for the first deliveries; reconcile the first invoice.
9. Never run push and pull simultaneously for billing without Solcertain's explicit approval (the
   UI requires recording that approval).

Optional fixed egress IP: if Solcertain requires IP allow-listing, route worker egress through a NAT
gateway / static-IP proxy and give them that address. Only the worker calls Solcertain.

## Observability

* Structured JSON logs on stdout/stderr with automatic redaction of `authorization`, cookies,
  passwords, secrets, tokens and API keys (`apps/api/src/common/logger.ts`).
* Every response carries `requestId` (from `X-Request-Id` or generated) for correlation.
* Health: `GET /api/v1/health` (DB check, version) — used by the Docker healthcheck.
* Integration health is visible in-app (connection health, last success/failure, counts, dead letters)
  and raises admin notifications + remediation tasks for auth/validation/config failures and
  dead-letters.
* Recommended alerts: any `dead_letter` event; `retry_scheduled` events older than 1 h; connection
  health `failing`; API 5xx rate; Postgres replication/backup failures.

## Single-host deployment (small VM, existing nginx)

`deploy/` contains the setup used for `solarcrm.gbcenxi.com`:

* `deploy/docker-compose.prod.yml` — postgres, redis, api (worker in-process, migrations on start),
  web (published on `127.0.0.1:3100` only) and the internal-only mock Solcertain receiver, all memory-capped.
* `deploy/nginx-solarcrm.conf` — reverse proxy (SSE-aware, overwrites `X-Forwarded-For`); TLS is added by
  `sudo certbot --nginx -d solarcrm.gbcenxi.com --redirect`.
* Images are cross-built locally (`docker buildx build --platform linux/arm64 …`) and loaded on the host with
  `docker save | ssh … docker load`, so builds never compete for memory with apps already on the server.
* Secrets live only in `/opt/solaros/.env` (root, 0600) and were generated on the host; initial seeded
  credentials are in `/opt/solaros/INITIAL_CREDENTIALS.txt`.

Update: rebuild images, load them, then `cd /opt/solaros && sudo docker compose up -d` (migrations run on start).
Backup: `sudo docker compose -f /opt/solaros/docker-compose.yml exec -T postgres pg_dump -U solaros -Fc solaros > solaros-$(date +%F).dump`.
