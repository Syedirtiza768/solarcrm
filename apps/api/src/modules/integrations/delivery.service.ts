import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { hostname } from 'os';
import { DataSource } from 'typeorm';
import { AppConfig, CONFIG } from '@/config';
import { SecretBox } from '@/common/crypto';
import { RealtimeService } from '@/modules/notifications/realtime.service';
import { IntegrationAlertsService } from './integration-alerts.service';
import { DeadLetterEvent, IntegrationConnection, IntegrationCredential, IntegrationDeliveryAttempt, IntegrationEvent } from './integration.entities';
import { PROVIDER_ADAPTERS, ProviderAdapter } from './provider-adapter';

export type DeliveryOutcome = 'delivered' | 'retry_scheduled' | 'dead_letter' | 'skipped';

/** Exponential backoff with jitter: delay ∈ [d/2, d], d = min(max, base·2^(n-1)). */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number, rnd = Math.random) {
  const d = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(d / 2 + rnd() * (d / 2));
}

/** Ordering gate: no earlier event for the same (connection, subject) may be undelivered. */
const ORDERING_GATE = `NOT EXISTS (
  SELECT 1 FROM integration_events p
   WHERE p.connection_id = e.connection_id AND p.subject_id = e.subject_id AND p.sequence < e.sequence
     AND p.status NOT IN ('delivered', 'voided'))`;

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);
  readonly workerId = `${hostname()}:${process.pid}`;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(PROVIDER_ADAPTERS) private readonly adapters: ProviderAdapter[],
    private readonly box: SecretBox,
    private readonly alerts: IntegrationAlertsService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Atomically claims a due event (lease) — concurrency-safe across workers: the UPDATE row lock
   * plus status predicate guarantees at most one worker holds an event at a time.
   */
  private async claim(eventId: string): Promise<IntegrationEvent | null> {
    const rows = await this.ds.query(
      `UPDATE integration_events e
          SET status = 'in_flight', locked_until = now() + ($2 || ' milliseconds')::interval, locked_by = $3,
              attempt_count = e.attempt_count + 1, last_attempt_at = now(), first_attempt_at = coalesce(e.first_attempt_at, now())
        WHERE e.id = $1
          AND e.status IN ('pending', 'retry_scheduled')
          AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= now())
          AND EXISTS (SELECT 1 FROM integration_connections c WHERE c.id = e.connection_id AND c.status = 'active' AND c.delivery_method <> 'pull')
          AND ${ORDERING_GATE}
      RETURNING e.id`,
      [eventId, String(this.cfg.delivery.leaseMs), this.workerId],
    );
    if (!rows[0]?.length && !rows.length) return null;
    const claimed = Array.isArray(rows[0]) ? rows[0] : rows;
    if (!claimed.length) return null;
    return this.ds.getRepository(IntegrationEvent).findOneBy({ id: eventId });
  }

  async credentialFor(conn: IntegrationConnection, kind: 'api_key' | 'inbound_secret' = 'api_key'): Promise<string | null> {
    const cred = await this.ds
      .getRepository(IntegrationCredential)
      .createQueryBuilder('c')
      .addSelect('c.ciphertext')
      .where('c.connection_id = :id AND c.kind = :kind AND c.environment = :env AND c.is_active = true', { id: conn.id, kind, env: conn.environment })
      .getOne();
    return cred ? this.box.decrypt(cred.ciphertext) : null;
  }

  async deliver(eventId: string): Promise<DeliveryOutcome> {
    const event = await this.claim(eventId);
    if (!event) return 'skipped';
    const conn = await this.ds.getRepository(IntegrationConnection).findOneByOrFail({ id: event.connectionId, organizationId: event.organizationId });
    const adapter = this.adapters.find((a) => a.key === conn.providerKey);
    const attemptBase = { organizationId: event.organizationId, eventId: event.id, attemptNumber: event.attemptCount, environment: conn.environment, workerId: this.workerId };
    const startedAt = new Date();

    if (!adapter) return this.fail(event, conn, attemptBase, startedAt, { error: `No adapter for ${conn.providerKey}`, configError: true });
    const credential = await this.credentialFor(conn);
    const target = adapter.resolveTarget(conn, credential);
    if (target.configError || !credential)
      return this.fail(event, conn, { ...attemptBase, requestUrl: target.url }, startedAt, { error: target.configError ?? 'Missing credential', configError: true });

    const r = await adapter.deliver(event, target, credential);
    await this.ds.getRepository(IntegrationDeliveryAttempt).insert({
      ...attemptBase,
      startedAt,
      finishedAt: new Date(),
      durationMs: r.durationMs,
      requestUrl: r.sanitizedRequest.url,
      requestHeaders: r.sanitizedRequest.headers,
      requestBody: r.sanitizedRequest.body as any,
      responseStatus: r.httpStatus,
      responseBody: r.responseBody,
      error: r.error,
      outcome: r.outcome,
    });

    if (r.outcome === 'success') {
      await this.ds.getRepository(IntegrationEvent).update(event.id, {
        status: 'delivered',
        deliveredAt: new Date(),
        externalEventId: r.externalEventId,
        lastHttpStatus: r.httpStatus,
        lastError: null,
        lockedUntil: null,
        lockedBy: null,
        nextAttemptAt: null,
        deliveredEnvironment: conn.environment,
      });
      await this.ds.getRepository(IntegrationConnection).update(conn.id, { lastSuccessAt: new Date(), health: 'healthy' });
      await this.alerts.resolve(null, event, ['delivery', 'configuration', 'dead_letter']);
      await this.alerts.refreshDealStatus(null, event.organizationId, event.dealId);
      this.realtime.publish(event.organizationId, { type: 'integration_event', eventId: event.id, status: 'delivered' });
      this.logger.log({ msg: 'integration event delivered', eventId: event.id, provider: conn.providerKey, stage: event.eventKey, env: conn.environment });
      return 'delivered';
    }
    return this.fail(event, conn, null, startedAt, { error: r.error ?? 'Delivery failed', httpStatus: r.httpStatus, attention: r.needsAdminAttention });
  }

  private async fail(
    event: IntegrationEvent,
    conn: IntegrationConnection,
    attempt: Record<string, unknown> | null,
    startedAt: Date,
    f: { error: string; httpStatus?: number | null; attention?: boolean; configError?: boolean },
  ): Promise<DeliveryOutcome> {
    if (attempt)
      await this.ds.getRepository(IntegrationDeliveryAttempt).insert({
        requestUrl: '',
        ...attempt,
        startedAt,
        finishedAt: new Date(),
        durationMs: 0,
        requestHeaders: {},
        requestBody: null,
        error: f.error,
        outcome: 'blocked_by_config',
      } as any);

    const exhausted = event.attemptCount >= this.cfg.delivery.maxAttempts;
    const delay = f.configError ? Math.max(this.cfg.delivery.baseDelayMs, 15 * 60_000) : backoffDelay(event.attemptCount, this.cfg.delivery.baseDelayMs, this.cfg.delivery.maxDelayMs);
    await this.ds.getRepository(IntegrationEvent).update(event.id, {
      status: exhausted ? 'dead_letter' : 'retry_scheduled',
      // computed with the database clock so due-time comparisons never depend on app/DB clock skew
      nextAttemptAt: exhausted ? null : () => `now() + interval '${Math.round(delay)} milliseconds'`,
      lastHttpStatus: f.httpStatus ?? null,
      lastError: f.error.slice(0, 2000),
      lockedUntil: null,
      lockedBy: null,
      deadLetteredAt: exhausted ? new Date() : null,
    });
    await this.ds.getRepository(IntegrationConnection).update(conn.id, {
      lastFailureAt: new Date(),
      lastFailureMessage: f.error.slice(0, 500),
      health: exhausted || f.attention || f.configError ? 'failing' : 'degraded',
    });

    if (exhausted) {
      await this.ds.getRepository(DeadLetterEvent).insert({
        organizationId: event.organizationId,
        integrationEventId: event.id,
        reason: 'Maximum delivery attempts exhausted',
        attemptCount: event.attemptCount,
        lastError: f.error,
      });
      await this.alerts.raise(null, event, 'dead_letter', `${conn.name}: ${event.eventKey} event moved to dead-letter`,
        `Delivery failed ${event.attemptCount} times. Last error: ${f.error}. Review the event and replay it from Settings → Integrations.`);
    } else if (f.configError || f.attention) {
      const kind = f.configError ? 'configuration' : 'delivery';
      if (!event.alertRaisedAt) {
        await this.alerts.raise(null, event, kind, `${conn.name}: ${event.eventKey} delivery needs attention`,
          `${f.error}. The event is kept and will be retried automatically; fix the ${f.configError ? 'integration configuration' : 'credentials or data'} and retry from Settings → Integrations.`);
        await this.ds.getRepository(IntegrationEvent).update(event.id, { alertRaisedAt: new Date() });
      }
    }
    await this.alerts.refreshDealStatus(null, event.organizationId, event.dealId);
    this.realtime.publish(event.organizationId, { type: 'integration_event', eventId: event.id, status: exhausted ? 'dead_letter' : 'retry_scheduled' });
    this.logger.warn({ msg: 'integration delivery failed', eventId: event.id, error: f.error, attempt: event.attemptCount, exhausted });
    return exhausted ? 'dead_letter' : 'retry_scheduled';
  }

  /** Worker crash recovery: re-queue events whose lease expired while in flight. */
  async reclaimExpiredLeases(): Promise<number> {
    const rows: Array<{ id: string; organization_id: string; attempt_count: number; locked_by: string }> = await this.ds.query(
      `UPDATE integration_events SET status = 'retry_scheduled', next_attempt_at = now(), locked_until = NULL, locked_by = NULL,
              last_error = 'Worker lease expired (worker crash or timeout); requeued'
        WHERE status = 'in_flight' AND locked_until < now()
      RETURNING id, organization_id, attempt_count, locked_by`,
    ).then((r) => (Array.isArray(r[0]) ? r[0] : r));
    for (const r of rows)
      await this.ds.getRepository(IntegrationDeliveryAttempt).insert({
        organizationId: r.organization_id,
        eventId: r.id,
        attemptNumber: r.attempt_count,
        environment: 'mock',
        startedAt: new Date(),
        finishedAt: new Date(),
        requestUrl: '',
        outcome: 'abandoned',
        error: 'Lease expired before the worker recorded a result',
        workerId: this.workerId,
      });
    return rows.length;
  }

  /** Due events that may be sent now (respecting per-subject ordering and connection status). */
  async dueEvents(limit = 200): Promise<Array<{ id: string; organization_id: string }>> {
    return this.ds.query(
      `SELECT e.id, e.organization_id FROM integration_events e
         JOIN integration_connections c ON c.id = e.connection_id AND c.status = 'active' AND c.delivery_method <> 'pull'
        WHERE e.status IN ('pending', 'retry_scheduled') AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= now())
          AND ${ORDERING_GATE}
        ORDER BY e.next_attempt_at NULLS FIRST, e.sequence
        LIMIT $1`,
      [limit],
    );
  }

  /** Successor events unblocked by a delivery (same subject, higher sequence). */
  async successors(eventId: string): Promise<string[]> {
    const rows = await this.ds.query(
      `SELECT n.id FROM integration_events e JOIN integration_events n
          ON n.connection_id = e.connection_id AND n.subject_id = e.subject_id AND n.sequence > e.sequence
       WHERE e.id = $1 AND n.status IN ('pending', 'retry_scheduled') ORDER BY n.sequence`,
      [eventId],
    );
    return rows.map((r: { id: string }) => r.id);
  }
}
