import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { stringify } from 'csv-stringify/sync';
import { DataSource, In } from 'typeorm';
import { AppConfig, CONFIG } from '@/config';
import { randomToken, SecretBox } from '@/common/crypto';
import { RequestContext } from '@/common/request-context';
import { runInTransaction } from '@/common/transaction';
import { AuditService } from '@/modules/audit/audit.service';
import { LeadProvider } from '@/modules/leads/lead.entities';
import { DeliveryQueue } from './delivery.queue';
import { DeliveryService } from './delivery.service';
import { DomainEventsService } from './domain-events.service';
import { IntegrationAlertsService } from './integration-alerts.service';
import {
  ConnectionEnvironment, DeadLetterEvent, IntegrationConnection, IntegrationCredential, IntegrationDeliveryAttempt, IntegrationEvent,
  IntegrationFieldMapping, IntegrationInboundLog, IntegrationProvider,
} from './integration.entities';

export interface UpdateConnectionInput {
  environment?: ConnectionEnvironment;
  deliveryMethod?: 'push' | 'pull' | 'push_and_pull';
  sandboxEndpointUrl?: string | null;
  settings?: Record<string, unknown>;
  name?: string;
}

@Injectable()
export class IntegrationsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly box: SecretBox,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly delivery: DeliveryService,
    private readonly queue: DeliveryQueue,
    private readonly alerts: IntegrationAlertsService,
  ) {}

  providers() {
    return this.ds.getRepository(IntegrationProvider).find({ order: { name: 'ASC' } });
  }

  async connections(ctx: RequestContext) {
    const conns = await this.ds.getRepository(IntegrationConnection).find({ where: { organizationId: ctx.orgId }, order: { createdAt: 'ASC' } });
    const stats = await this.ds.query(
      `SELECT connection_id, status, count(*)::int AS n FROM integration_events WHERE organization_id = $1 GROUP BY 1, 2`,
      [ctx.orgId],
    );
    return conns.map((c) => ({
      ...c,
      eventCounts: Object.fromEntries(stats.filter((s: any) => s.connection_id === c.id).map((s: any) => [s.status, s.n])),
    }));
  }

  async connection(ctx: RequestContext, idOrKey: string) {
    const where = /^[0-9a-f-]{36}$/i.test(idOrKey)
      ? { id: idOrKey, organizationId: ctx.orgId }
      : { providerKey: idOrKey, organizationId: ctx.orgId, status: In(['active', 'paused']) as any };
    const c = await this.ds.getRepository(IntegrationConnection).findOne({ where });
    if (!c) throw new NotFoundException({ code: 'connection_not_found', message: 'Integration is not configured' });
    return c;
  }

  /** Overview for Settings → Integrations → <provider> */
  async overview(ctx: RequestContext, idOrKey: string) {
    const c = await this.connection(ctx, idOrKey);
    const creds = await this.ds.getRepository(IntegrationCredential).find({
      where: { connectionId: c.id, organizationId: ctx.orgId },
      order: { createdAt: 'DESC' },
    });
    const [stats] = await this.ds.query(
      `SELECT
         count(*) FILTER (WHERE event_key = 'closed_won')::int AS closed_won,
         count(*) FILTER (WHERE event_key = 'installed')::int AS installed,
         count(*) FILTER (WHERE event_key = 'cancelled')::int AS cancelled,
         count(*) FILTER (WHERE status IN ('pending','retry_scheduled','in_flight'))::int AS pending,
         count(*) FILTER (WHERE status = 'blocked')::int AS blocked,
         count(*) FILTER (WHERE status = 'dead_letter')::int AS failed,
         count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
         coalesce(sum(greatest(attempt_count - 1, 0)), 0)::int AS retry_attempts,
         max(delivered_at) AS last_success_at
       FROM integration_events WHERE organization_id = $1 AND connection_id = $2`,
      [ctx.orgId, c.id],
    );
    const [lastFailure] = await this.ds.query(
      `SELECT a.started_at, a.response_status, a.error, e.event_key FROM integration_delivery_attempts a
         JOIN integration_events e ON e.id = a.event_id
        WHERE a.organization_id = $1 AND e.connection_id = $2 AND a.outcome <> 'success'
        ORDER BY a.started_at DESC LIMIT 1`,
      [ctx.orgId, c.id],
    );
    const adapter = this.events.adapter(c.providerKey);
    const target = adapter?.resolveTarget(c, 'x');
    return {
      connection: c,
      endpoint: { environment: c.environment, url: target?.url ?? null, productionLocked: c.environment === 'production' && !this.cfg.solcertain.allowProduction },
      productionAllowedOnServer: this.cfg.solcertain.allowProduction,
      credentials: creds.map((k) => ({
        id: k.id, kind: k.kind, environment: k.environment, masked: `••••••••${k.last4}`, isActive: k.isActive, createdAt: k.createdAt, revokedAt: k.revokedAt,
      })),
      stats: { ...stats, last_failure: lastFailure ?? null },
      settings: { ...(adapter?.defaultSettings() ?? {}), ...c.settings },
    };
  }

  async ensureConnection(ctx: RequestContext, providerKey: string) {
    const existing = await this.ds.getRepository(IntegrationConnection).findOne({
      where: { organizationId: ctx.orgId, providerKey, status: In(['active', 'paused']) as any },
    });
    if (existing) return existing;
    const provider = await this.ds.getRepository(IntegrationProvider).findOneBy({ key: providerKey });
    if (!provider) throw new NotFoundException({ code: 'provider_not_found', message: 'Unknown integration provider' });
    const leadProvider = await this.ds.getRepository(LeadProvider).findOne({ where: { organizationId: ctx.orgId, key: providerKey } });
    const adapter = this.events.adapter(providerKey);
    const c = await this.ds.getRepository(IntegrationConnection).save({
      organizationId: ctx.orgId,
      providerKey,
      name: provider.name,
      status: 'paused',
      environment: 'mock',
      deliveryMethod: 'push',
      settings: adapter?.defaultSettings() ?? {},
      leadProviderId: leadProvider?.id ?? null,
    });
    await this.audit.log(null, ctx, 'integration.connection_created', 'integration_connection', c.id, null, { providerKey });
    return c;
  }

  async update(ctx: RequestContext, idOrKey: string, input: UpdateConnectionInput) {
    const c = await this.connection(ctx, idOrKey);
    const before = { ...c };
    const adapter = this.events.adapter(c.providerKey);
    if (input.settings) {
      const errors = adapter?.validateSettings(input.settings) ?? [];
      if (errors.length) throw new BadRequestException({ code: 'invalid_settings', message: errors.join('; ') });
      c.settings = { ...c.settings, ...input.settings };
    }
    if (input.environment && input.environment !== c.environment) {
      if (input.environment === 'production' && !this.cfg.solcertain.allowProduction)
        throw new BadRequestException({ code: 'production_locked', message: 'Production is locked on this server. Set SOLCERTAIN_ALLOW_PRODUCTION=true after receiving and authorizing production credentials.' });
      c.environment = input.environment;
    }
    if (input.sandboxEndpointUrl !== undefined) {
      if (input.sandboxEndpointUrl && !/^https:\/\//.test(input.sandboxEndpointUrl))
        throw new BadRequestException({ code: 'invalid_url', message: 'Sandbox endpoint must be an https:// URL' });
      c.sandboxEndpointUrl = input.sandboxEndpointUrl;
    }
    if (input.deliveryMethod) {
      if (input.deliveryMethod === 'push_and_pull' && !(c.settings.pullApprovalNote || (input.settings as any)?.pullApprovalNote))
        throw new BadRequestException({ code: 'approval_required', message: 'Using push and pull together requires recording Solcertain’s explicit approval (pullApprovalNote).' });
      c.deliveryMethod = input.deliveryMethod;
    }
    if (input.name) c.name = input.name;
    await this.ds.getRepository(IntegrationConnection).save(c);
    await this.audit.log(null, ctx, 'integration.settings_changed', 'integration_connection', c.id, strip(before), strip(c));
    return this.overview(ctx, c.id);
  }

  async setEnabled(ctx: RequestContext, idOrKey: string, enabled: boolean) {
    const c = await this.connection(ctx, idOrKey);
    c.status = enabled ? 'active' : 'paused';
    await this.ds.getRepository(IntegrationConnection).save(c);
    await this.audit.log(null, ctx, enabled ? 'integration.enabled' : 'integration.disabled', 'integration_connection', c.id);
    if (enabled) {
      const due = await this.delivery.dueEvents(500);
      await this.queue.enqueue(ctx.orgId, due.filter((d) => d.organization_id === ctx.orgId).map((d) => d.id));
    }
    return this.overview(ctx, c.id);
  }

  /** Sets or rotates the API key for an environment. The previous key is deactivated (kept for audit). */
  async setCredential(ctx: RequestContext, idOrKey: string, input: { environment: ConnectionEnvironment; kind?: 'api_key' | 'inbound_secret'; secret?: string }) {
    const c = await this.connection(ctx, idOrKey);
    const kind = input.kind ?? 'api_key';
    const secret = kind === 'inbound_secret' ? input.secret || `whsec_${randomToken(32)}` : input.secret;
    if (!secret || secret.length < 8) throw new BadRequestException({ code: 'invalid_secret', message: 'API key is required' });
    if (input.environment === 'production' && !this.cfg.solcertain.allowProduction && kind === 'api_key')
      throw new BadRequestException({ code: 'production_locked', message: 'Production credentials cannot be stored until production is unlocked on the server.' });
    const rotated = await runInTransaction(this.ds, async (m) => {
      const prev = await m.update(
        IntegrationCredential,
        { connectionId: c.id, kind, environment: input.environment, isActive: true },
        { isActive: false, revokedAt: new Date() },
      );
      await m.insert(IntegrationCredential, {
        organizationId: ctx.orgId,
        connectionId: c.id,
        kind,
        environment: input.environment,
        ciphertext: this.box.encrypt(secret),
        keyVersion: this.box.version,
        last4: secret.slice(-4),
        createdById: ctx.userId,
      });
      return (prev.affected ?? 0) > 0;
    });
    await this.audit.log(null, ctx, rotated ? 'integration.credential_rotated' : 'integration.credential_set', 'integration_connection', c.id, null, {
      kind, environment: input.environment, last4: secret.slice(-4),
    });
    // inbound secrets are generated server-side and shown exactly once
    return { ok: true, rotated, ...(kind === 'inbound_secret' ? { secret } : {}) };
  }

  async test(ctx: RequestContext, idOrKey: string) {
    const c = await this.connection(ctx, idOrKey);
    const adapter = this.events.adapter(c.providerKey)!;
    const result = await adapter.testConnection(c, await this.delivery.credentialFor(c));
    await this.ds.getRepository(IntegrationConnection).update(c.id, { lastTestedAt: new Date(), lastTestResult: result as any });
    await this.audit.log(null, ctx, 'integration.tested', 'integration_connection', c.id, null, { ok: result.ok });
    return result;
  }

  async listEvents(ctx: RequestContext, idOrKey: string, q: { status?: string; stage?: string; dealId?: string; page: number; pageSize: number }) {
    const c = await this.connection(ctx, idOrKey);
    const qb = this.ds
      .getRepository(IntegrationEvent)
      .createQueryBuilder('e')
      .leftJoin('deals', 'd', 'd.id = e.deal_id')
      .addSelect(['d.reference AS deal_reference', 'd.name AS deal_name'])
      .where('e.organization_id = :org AND e.connection_id = :c', { org: ctx.orgId, c: c.id });
    if (q.status) qb.andWhere('e.status IN (:...st)', { st: q.status.split(',') });
    if (q.stage) qb.andWhere('e.event_key = :k', { k: q.stage });
    if (q.dealId) qb.andWhere('e.deal_id = :d', { d: q.dealId });
    const total = await qb.getCount();
    const { entities, raw } = await qb.orderBy('e.created_at', 'DESC').offset((q.page - 1) * q.pageSize).limit(q.pageSize).getRawAndEntities();
    return {
      data: entities.map((e, i) => ({ ...e, dealReference: raw[i]?.deal_reference, dealName: raw[i]?.deal_name })),
      meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) },
    };
  }

  async eventDetail(ctx: RequestContext, eventId: string) {
    const e = await this.ds.getRepository(IntegrationEvent).findOne({ where: { id: eventId, organizationId: ctx.orgId } });
    if (!e) throw new NotFoundException();
    const attempts = await this.ds.getRepository(IntegrationDeliveryAttempt).find({ where: { eventId, organizationId: ctx.orgId }, order: { attemptNumber: 'ASC', startedAt: 'ASC' } });
    const deadLetters = await this.ds.getRepository(DeadLetterEvent).find({ where: { integrationEventId: eventId, organizationId: ctx.orgId } });
    return { event: e, attempts, deadLetters };
  }

  /** Events for one deal (deal page "Partner submissions" panel). */
  dealEvents(ctx: RequestContext, dealId: string) {
    return this.ds.getRepository(IntegrationEvent).find({ where: { organizationId: ctx.orgId, dealId }, order: { sequence: 'ASC' } });
  }

  /**
   * Manual retry / replay: same row, same identity, same payload. Never creates a new billable event.
   * Allowed for retry_scheduled (retry now) and dead_letter (replay).
   */
  async retry(ctx: RequestContext, eventId: string) {
    const e = await this.ds.getRepository(IntegrationEvent).findOne({ where: { id: eventId, organizationId: ctx.orgId } });
    if (!e) throw new NotFoundException();
    if (!['retry_scheduled', 'dead_letter', 'pending'].includes(e.status))
      throw new ConflictException({ code: 'not_retryable', message: `Event is ${e.status}; only pending, scheduled or dead-letter events can be retried` });
    await this.ds.getRepository(IntegrationEvent).update(e.id, { status: 'pending', nextAttemptAt: null, alertRaisedAt: null, deadLetteredAt: null });
    if (e.status === 'dead_letter')
      await this.ds.getRepository(DeadLetterEvent).update({ integrationEventId: e.id, resolvedAt: null as any }, { resolvedAt: new Date(), resolvedById: ctx.userId, resolution: 'replayed' });
    await this.audit.log(null, ctx, e.status === 'dead_letter' ? 'integration.event_replayed' : 'integration.event_retried', 'integration_event', e.id, { status: e.status }, { status: 'pending' });
    await this.alerts.refreshDealStatus(null, ctx.orgId, e.dealId);
    await this.queue.enqueue(ctx.orgId, [e.id]);
    return { ok: true };
  }

  /** Rebuild the payload of a blocked (never attempted) event after the CRM record was corrected. */
  async revalidate(ctx: RequestContext, eventId: string) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const e = await m.findOne(IntegrationEvent, { where: { id: eventId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!e) throw new NotFoundException();
      if (e.status !== 'blocked' || e.firstAttemptAt)
        throw new ConflictException({ code: 'not_revalidatable', message: 'Only blocked events that were never sent can be revalidated' });
      const conn = await m.findOneByOrFail(IntegrationConnection, { id: e.connectionId });
      const updated = await this.events.adapter(conn.providerKey)!.revalidate(m, ctx, conn, e);
      await this.audit.log(m, ctx, 'integration.event_revalidated', 'integration_event', e.id, null, { status: updated.status, errors: updated.validationErrors });
      if (updated.status === 'pending') afterCommit(() => this.queue.enqueue(ctx.orgId, [e.id]));
      return updated;
    });
  }

  /** Create any missing partner events for a deal (e.g. attribution corrected after close). */
  async syncDeal(ctx: RequestContext, idOrKey: string, dealId: string) {
    const conn = await this.connection(ctx, idOrKey);
    return runInTransaction(this.ds, async (m, afterCommit) => {
      await m.query(`SELECT id FROM deals WHERE id = $1 AND organization_id = $2 FOR UPDATE`, [dealId, ctx.orgId]);
      const ids = await this.events.adapter(conn.providerKey)!.backfill(m, ctx, conn, dealId);
      await this.audit.log(m, ctx, 'integration.deal_synced', 'deal', dealId, null, { created: ids });
      afterCommit(() => this.queue.enqueue(ctx.orgId, ids));
      return { created: ids.length };
    });
  }

  /** Administrative void of a never-delivered event (e.g. created in error). Audited; cannot be undone. */
  async voidEvent(ctx: RequestContext, eventId: string, reason: string) {
    const e = await this.ds.getRepository(IntegrationEvent).findOne({ where: { id: eventId, organizationId: ctx.orgId } });
    if (!e) throw new NotFoundException();
    if (['delivered', 'in_flight', 'voided'].includes(e.status)) throw new ConflictException({ code: 'not_voidable', message: `A ${e.status} event cannot be voided` });
    await this.ds.getRepository(IntegrationEvent).update(e.id, { status: 'voided', nextAttemptAt: null, metadata: { ...e.metadata, voidReason: reason, voidedBy: ctx.userId ?? '' } as any });
    await this.alerts.resolve(null, e, ['validation', 'delivery', 'configuration', 'dead_letter']);
    await this.alerts.refreshDealStatus(null, ctx.orgId, e.dealId);
    await this.audit.log(null, ctx, 'integration.event_voided', 'integration_event', e.id, { status: e.status }, { status: 'voided', reason });
    return { ok: true };
  }

  async exportEventsCsv(ctx: RequestContext, idOrKey: string) {
    const c = await this.connection(ctx, idOrKey);
    const rows = await this.ds.query(
      `SELECT d.reference AS deal_id, e.payload->>'lead_id' AS lead_id, e.event_key AS stage, e.status, e.sequence, e.attempt_count,
              e.external_event_id, e.delivered_environment, e.delivered_at, e.last_http_status, e.last_error, e.created_at,
              e.payload->>'system_size_watts' AS system_size_watts, e.payload->>'contract_value_usd' AS contract_value_usd,
              e.payload->>'closed_at' AS closed_at, e.payload->>'installed_at' AS installed_at
         FROM integration_events e LEFT JOIN deals d ON d.id = e.deal_id
        WHERE e.organization_id = $1 AND e.connection_id = $2 ORDER BY e.created_at`,
      [ctx.orgId, c.id],
    );
    await this.audit.log(null, ctx, 'integration.events_exported', 'integration_connection', c.id, null, { rows: rows.length });
    return stringify(rows, { header: true });
  }

  // ---- field mappings & inbound logs ----
  mappings(ctx: RequestContext, connectionId: string) {
    return this.ds.getRepository(IntegrationFieldMapping).find({ where: { organizationId: ctx.orgId, connectionId }, order: { direction: 'ASC', targetField: 'ASC' } });
  }

  async replaceMappings(ctx: RequestContext, idOrKey: string, direction: 'inbound' | 'outbound', rows: Array<Pick<IntegrationFieldMapping, 'sourcePath' | 'targetField' | 'transform' | 'isRequired'>>) {
    const c = await this.connection(ctx, idOrKey);
    if (direction === 'outbound') throw new BadRequestException({ code: 'contract_fixed', message: 'Outbound Solcertain fields are fixed by the partner specification' });
    await runInTransaction(this.ds, async (m) => {
      await m.delete(IntegrationFieldMapping, { organizationId: ctx.orgId, connectionId: c.id, direction });
      if (rows.length) await m.insert(IntegrationFieldMapping, rows.map((r) => ({ ...r, organizationId: ctx.orgId, connectionId: c.id, direction })));
    });
    await this.audit.log(null, ctx, 'integration.mappings_changed', 'integration_connection', c.id, null, { direction, rows });
    return this.mappings(ctx, c.id);
  }

  inboundLogs(ctx: RequestContext, idOrKey: string) {
    return this.connection(ctx, idOrKey).then((c) =>
      this.ds.getRepository(IntegrationInboundLog).find({ where: { organizationId: ctx.orgId, connectionId: c.id }, order: { createdAt: 'DESC' }, take: 100 }),
    );
  }
}

function strip(c: IntegrationConnection) {
  const { lastTestResult: _t, ...rest } = c as any;
  return rest;
}
