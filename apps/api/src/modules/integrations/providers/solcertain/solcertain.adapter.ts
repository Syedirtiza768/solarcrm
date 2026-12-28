import { authHeaders, PUSH_AUTH_DEFAULTS, validatePushAuthSettings } from './solcertain.signing';
import { PAYLOAD_FORMATS, toCustomCrmBody } from './solcertain.custom-crm';
import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { EntityManager } from 'typeorm';
import { AppConfig, CONFIG } from '@/config';
import { RequestContext } from '@/common/request-context';
import { TimelineService } from '@/modules/activities/timeline.service';
import { recomputeRevenueRecord } from '@/modules/revenue/revenue-calc';
import { IntegrationAlertsService } from '../../integration-alerts.service';
import { IntegrationConnection, IntegrationEvent } from '../../integration.entities';
import { ConnectionTestResult, DeliveryResult, DeliveryTarget, DomainEvent, ProviderAdapter } from '../../provider-adapter';
import {
  SOLCERTAIN_FIELDS, SolcertainPayload, SolcertainStage, ValidationIssue, buildSolcertainPayload, cancellationEligibility, resolveSolcertainAttribution,
} from './solcertain.payload';

export const SOLCERTAIN = 'solcertain';

const hashPayload = (p: unknown) => createHash('sha256').update(JSON.stringify(p)).digest('hex');

@Injectable()
export class SolcertainAdapter implements ProviderAdapter {
  readonly key = SOLCERTAIN;

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly alerts: IntegrationAlertsService,
    private readonly timeline: TimelineService,
  ) {}

  defaultSettings() {
    return { cancellationWindowDays: 90, cancellationWindowMode: 'elapsed', cancellationWindowAnchor: 'closed_at', pullApprovalNote: null, endpointUrl: null, payloadFormat: 'revshare', ...PUSH_AUTH_DEFAULTS };
  }

  validateSettings(s: Record<string, any>) {
    const errors: string[] = [];
    if (s.cancellationWindowDays !== undefined && !(Number.isInteger(s.cancellationWindowDays) && s.cancellationWindowDays > 0 && s.cancellationWindowDays <= 365))
      errors.push('cancellationWindowDays must be an integer between 1 and 365');
    if (s.cancellationWindowMode !== undefined && !['elapsed', 'calendar_days'].includes(s.cancellationWindowMode))
      errors.push("cancellationWindowMode must be 'elapsed' or 'calendar_days'");
    if (s.cancellationWindowAnchor !== undefined && !['closed_at', 'installed_at'].includes(s.cancellationWindowAnchor))
      errors.push("cancellationWindowAnchor must be 'closed_at' or 'installed_at'");
    if (s.payloadFormat !== undefined && !PAYLOAD_FORMATS.includes(s.payloadFormat))
      errors.push("payloadFormat must be 'revshare' or 'vs_custom_crm'");
    errors.push(...validatePushAuthSettings(s));
    return errors;
  }

  // ------------------------------------------------------------------ event mapping (in-transaction)

  async onDomainEvent(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, event: DomainEvent & { outboxId: string }) {
    const dealId = (event.data.dealId as string) ?? null;
    if (!dealId) return [];
    switch (event.type) {
      case 'deal.closed_won': {
        // Re-closing a reopened deal is never billable again.
        if (event.data.isFirstClose !== true) return [];
        const id = await this.createEvent(m, ctx, conn, dealId, 'closed_won', event.outboxId);
        return id ? [id] : [];
      }
      case 'project.installed': {
        const id = await this.createEvent(m, ctx, conn, dealId, 'installed', event.outboxId);
        return id ? [id] : [];
      }
      case 'deal.cancelled':
        return this.onCancelled(m, ctx, conn, dealId, event);
      case 'deal.attribution_changed': {
        // corrected attribution: create missing events and re-check blocked, never-sent ones
        const created = await this.backfill(m, ctx, conn, dealId);
        const blocked = await m.find(IntegrationEvent, { where: { organizationId: ctx.orgId, connectionId: conn.id, subjectId: dealId, status: 'blocked' } });
        const ready: string[] = [];
        for (const e of blocked.filter((b) => !b.firstAttemptAt)) if ((await this.revalidate(m, ctx, conn, e)).status === 'pending') ready.push(e.id);
        return [...created, ...ready];
      }
      default:
        return [];
    }
  }

  private windowFor(conn: IntegrationConnection, timezone: string) {
    const s = { ...this.defaultSettings(), ...conn.settings };
    return {
      days: Number(s.cancellationWindowDays),
      mode: s.cancellationWindowMode as 'elapsed' | 'calendar_days',
      anchor: s.cancellationWindowAnchor as 'closed_at' | 'installed_at',
      timezone,
    };
  }

  private async onCancelled(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, dealId: string, event: DomainEvent & { outboxId: string }) {
    const attribution = await resolveSolcertainAttribution(m, ctx.orgId, dealId, conn.leadProviderId);
    if (!attribution.isSolcertain) return [];
    const [deal] = await m.query(
      `SELECT d.first_closed_won_at, d.cancelled_at, d.installed_at, o.timezone FROM deals d JOIN organizations o ON o.id = d.organization_id
        WHERE d.organization_id = $1 AND d.id = $2`,
      [ctx.orgId, dealId],
    );
    if (!deal?.first_closed_won_at || !deal.cancelled_at) return [];
    const window = this.windowFor(conn, deal.timezone);
    const { eligible } = cancellationEligibility(window, new Date(deal.first_closed_won_at), deal.installed_at ? new Date(deal.installed_at) : null, new Date(deal.cancelled_at));
    if (!eligible) {
      await m.query(
        `UPDATE revenue_share_records SET clawback_status = 'not_eligible', updated_at = now()
          WHERE organization_id = $1 AND deal_id = $2 AND connection_id = $3`,
        [ctx.orgId, dealId, conn.id],
      );
      await this.timeline.record(m, ctx, {
        type: 'integration',
        subject: `Cancellation outside the ${window.days}-day Solcertain window (from ${window.anchor === 'installed_at' ? 'installation' : 'close'}) — recorded internally, not sent`,
        dealId,
        metadata: { provider: SOLCERTAIN, eligible: false, window },
      });
      return [];
    }
    const id = await this.createEvent(m, ctx, conn, dealId, 'cancelled', event.outboxId);
    return id ? [id] : [];
  }

  /** Creates the events a Solcertain deal should already have (in lifecycle order). */
  async backfill(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, dealId: string) {
    const [deal] = await m.query(
      `SELECT d.first_closed_won_at, d.cancelled_at, d.installed_at, o.timezone FROM deals d JOIN organizations o ON o.id = d.organization_id
        WHERE d.organization_id = $1 AND d.id = $2`,
      [ctx.orgId, dealId],
    );
    if (!deal?.first_closed_won_at) return [];
    const ids: string[] = [];
    const push = (id: string | null) => id && ids.push(id);
    push(await this.createEvent(m, ctx, conn, dealId, 'closed_won', null));
    if (deal.installed_at) push(await this.createEvent(m, ctx, conn, dealId, 'installed', null));
    if (deal.cancelled_at && cancellationEligibility(this.windowFor(conn, deal.timezone), new Date(deal.first_closed_won_at), deal.installed_at ? new Date(deal.installed_at) : null, new Date(deal.cancelled_at)).eligible)
      push(await this.createEvent(m, ctx, conn, dealId, 'cancelled', null));
    return ids;
  }

  /**
   * Idempotently creates the (deal, stage) event. Returns null when the deal is not
   * Solcertain-attributed or the event already exists (unique identity constraint).
   */
  private async createEvent(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, dealId: string, stage: SolcertainStage, outboxId: string | null) {
    const attribution = await resolveSolcertainAttribution(m, ctx.orgId, dealId, conn.leadProviderId);
    if (!attribution.isSolcertain) return null;

    const exists = await m.findOne(IntegrationEvent, {
      where: { organizationId: ctx.orgId, connectionId: conn.id, subjectType: 'deal', subjectId: dealId, eventKey: stage },
    });
    if (exists) return null;
    // installed/cancelled must follow a closed_won event; create it first if it is missing
    if (stage !== 'closed_won') {
      const cw = await m.findOne(IntegrationEvent, {
        where: { organizationId: ctx.orgId, connectionId: conn.id, subjectType: 'deal', subjectId: dealId, eventKey: 'closed_won' },
      });
      if (!cw) await this.createEvent(m, ctx, conn, dealId, 'closed_won', null);
    }

    const { payload, errors } = await buildSolcertainPayload(m, ctx.orgId, dealId, stage, attribution.leadId);
    const [{ next }] = await m.query(
      `SELECT coalesce(max(sequence), 0) + 1 AS next FROM integration_events WHERE connection_id = $1 AND subject_id = $2`,
      [conn.id, dealId],
    );
    const status = errors.length ? 'blocked' : 'pending';
    const inserted = await m
      .createQueryBuilder()
      .insert()
      .into(IntegrationEvent)
      .values({
        organizationId: ctx.orgId,
        connectionId: conn.id,
        providerKey: SOLCERTAIN,
        subjectType: 'deal',
        subjectId: dealId,
        eventKey: stage,
        dealId,
        sequence: Number(next),
        status,
        payload: (payload as any) ?? null,
        payloadHash: payload ? hashPayload(payload) : null,
        validationErrors: errors,
        sourceOutboxId: outboxId,
        nextAttemptAt: null, // NULL = due now (DB clock decides; avoids app/DB clock skew)
        metadata: { attributionVia: attribution.via ?? '', attributionRecordId: attribution.attributionRecordId ?? '', createdBy: ctx.userId ?? '' } as any,
      })
      .orIgnore()
      .returning(['id'])
      .execute();
    const id: string | undefined = inserted.raw?.[0]?.id;
    if (!id) return null; // concurrent creator won the unique constraint

    await this.updateRevenueRecord(m, ctx, conn, dealId, stage, id);
    await this.timeline.record(m, ctx, {
      type: 'integration',
      subject: errors.length ? `Solcertain ${stage} event blocked: ${errors.map((e) => e.field).join(', ')}` : `Solcertain ${stage} event queued`,
      dealId,
      metadata: { provider: SOLCERTAIN, eventId: id, stage, status, errors },
    });
    if (errors.length) await this.raiseValidation(m, ctx.orgId, id, dealId, stage, errors);
    await this.alerts.refreshDealStatus(m, ctx.orgId, dealId);
    return id;
  }

  private async raiseValidation(m: EntityManager, orgId: string, eventId: string, dealId: string, stage: string, errors: ValidationIssue[]) {
    const [deal] = await m.query(`SELECT reference, name FROM deals WHERE id = $1`, [dealId]);
    await this.alerts.raise(
      m,
      { id: eventId, organizationId: orgId, dealId, eventKey: stage, providerKey: SOLCERTAIN },
      'validation',
      `Fix ${deal?.reference ?? 'deal'} for Solcertain ${stage} submission`,
      `The Solcertain ${stage} event for ${deal?.name ?? 'this deal'} was not submitted because required data is missing:\n` +
        errors.map((e) => `• ${e.field}: ${e.message}`).join('\n') +
        `\n\nCorrect the record, then click "Revalidate" on the deal's Partner submissions panel.`,
    );
  }

  private async updateRevenueRecord(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, dealId: string, stage: SolcertainStage, eventId: string) {
    if (stage === 'closed_won') {
      const [row] = await m.query(
        `SELECT d.first_closed_won_at, k.system_size_watts, k.contract_value::text AS contract_value, lp.id AS provider_id
           FROM deals d
           LEFT JOIN LATERAL (SELECT system_size_watts, contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL
                               ORDER BY signed_at DESC LIMIT 1) k ON true
           LEFT JOIN lead_providers lp ON lp.organization_id = d.organization_id AND (lp.id = $3 OR lp.key = 'solcertain')
          WHERE d.organization_id = $1 AND d.id = $2 LIMIT 1`,
        [ctx.orgId, dealId, conn.leadProviderId],
      );
      if (!row?.provider_id) return;
      await m.query(
        `INSERT INTO revenue_share_records (organization_id, deal_id, provider_id, connection_id, closed_at, system_size_watts, contract_value, closed_won_event_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (organization_id, deal_id, provider_id) DO UPDATE SET closed_won_event_id = EXCLUDED.closed_won_event_id, updated_at = now()`,
        [ctx.orgId, dealId, row.provider_id, conn.id, row.first_closed_won_at, row.system_size_watts, row.contract_value, eventId],
      );
      await recomputeRevenueRecord(m, ctx.orgId, dealId);
    } else if (stage === 'installed') {
      await m.query(`UPDATE revenue_share_records SET installed_event_id = $3, updated_at = now() WHERE organization_id = $1 AND deal_id = $2`, [ctx.orgId, dealId, eventId]);
      await recomputeRevenueRecord(m, ctx.orgId, dealId);
    } else {
      await m.query(
        `UPDATE revenue_share_records SET cancelled_event_id = $3, clawback_status = 'expected', updated_at = now()
          WHERE organization_id = $1 AND deal_id = $2`,
        [ctx.orgId, dealId, eventId],
      );
      await recomputeRevenueRecord(m, ctx.orgId, dealId); // sets the clawback amount, or 'none' if never billable
    }
  }

  async revalidate(m: EntityManager, ctx: RequestContext, conn: IntegrationConnection, event: IntegrationEvent) {
    const attribution = await resolveSolcertainAttribution(m, ctx.orgId, event.subjectId, conn.leadProviderId);
    const { payload, errors } = await buildSolcertainPayload(m, ctx.orgId, event.subjectId, event.eventKey as SolcertainStage, attribution.isSolcertain ? attribution.leadId : null);
    event.validationErrors = errors;
    if (errors.length) {
      event.status = 'blocked';
      await m.save(event);
      await this.raiseValidation(m, ctx.orgId, event.id, event.subjectId, event.eventKey, errors);
    } else {
      event.payload = payload as unknown as Record<string, unknown>;
      event.payloadHash = hashPayload(payload);
      event.status = 'pending';
      event.nextAttemptAt = null;
      await m.save(event);
      await this.alerts.resolve(m, event, ['validation']);
    }
    await this.alerts.refreshDealStatus(m, ctx.orgId, event.dealId);
    return event;
  }

  // ------------------------------------------------------------------ delivery (worker)

  resolveTarget(conn: IntegrationConnection, credential: string | null): DeliveryTarget {
    let url: string;
    if (conn.environment === 'mock') url = this.cfg.solcertain.mockUrl;
    else if (conn.environment === 'sandbox') url = conn.sandboxEndpointUrl ?? '';
    // a partner-specific endpoint (e.g. /partner/webhooks/custom/<installer>) overrides the server default
    else url = (conn.settings as any)?.endpointUrl || this.cfg.solcertain.productionUrl;
    if (!url) return { url: '', configError: 'Sandbox endpoint URL is not configured' };
    if (conn.environment === 'production' && !this.cfg.solcertain.allowProduction)
      return { url, configError: 'Production delivery is locked (SOLCERTAIN_ALLOW_PRODUCTION is not enabled on the server)' };
    if (conn.environment !== 'mock' && !url.startsWith('https://')) return { url, configError: 'Partner endpoint must use HTTPS' };
    const hmac = (conn.settings as any)?.authMode === 'hmac_sha256';
    if (!credential) return { url, configError: `No active ${hmac ? 'signing secret' : 'API key'} configured for the ${conn.environment} environment` };
    return { url, auth: { ...PUSH_AUTH_DEFAULTS, ...(conn.settings as any) }, payloadFormat: (conn.settings as any)?.payloadFormat ?? 'revshare' };
  }

  async deliver(event: IntegrationEvent, target: DeliveryTarget, credential: string): Promise<DeliveryResult> {
    // allow-list: exactly the specification fields
    const fields: Record<string, unknown> = {};
    for (const f of SOLCERTAIN_FIELDS) fields[f] = (event.payload as any)[f];
    const customCrm = target.payloadFormat === 'vs_custom_crm';
    const body = customCrm ? toCustomCrmBody(fields as unknown as SolcertainPayload, event.id) : fields;
    if (!body)
      return {
        httpStatus: null, responseBody: null, externalEventId: null, durationMs: 0,
        error: 'Not sent: the partner webhook contract has no cancellation event. If this deal was installed, email client-success@solcertain.com with proof of cancellation within the 90-day window; nothing is owed on a deal cancelled before installation.',
        sanitizedRequest: { url: target.url, headers: {}, body: null }, outcome: 'permanent_failure', needsAdminAttention: true,
      };
    // sign exactly the bytes that are sent
    const rawBody = JSON.stringify(body);
    const auth = authHeaders(target.auth ?? {}, credential, rawBody);
    const base = { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'SolarOS-CRM/1.0' };
    const headers = { ...base, ...auth.headers };
    const sanitizedRequest = { url: target.url, headers: { ...base, ...auth.sanitized }, body };
    const started = Date.now();
    try {
      const res = await fetch(target.url, {
        method: 'POST',
        headers,
        body: rawBody,
        signal: AbortSignal.timeout(this.cfg.delivery.timeoutMs),
        redirect: 'error',
      });
      const text = (await res.text()).slice(0, 4000);
      const durationMs = Date.now() - started;
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* non-JSON body */
      }
      if (res.status >= 200 && res.status < 300) {
        // the custom-CRM contract always acknowledges with received=true; anything else is not an acknowledgement
        if (customCrm ? json?.received !== true : json && json.received === false)
          return { httpStatus: res.status, responseBody: text, externalEventId: null, error: 'Partner did not acknowledge the event (received=true)', durationMs, sanitizedRequest, outcome: 'retryable_failure', needsAdminAttention: true };
        return { httpStatus: res.status, responseBody: text, externalEventId: json?.event_id ?? null, error: null, durationMs, sanitizedRequest, outcome: 'success', needsAdminAttention: false };
      }
      // Spec: retry non-2xx with exponential backoff. Auth/validation/config failures also alert an admin.
      const attention = [400, 401, 403, 404, 405, 409, 413, 415, 422].includes(res.status);
      return {
        httpStatus: res.status, responseBody: text, externalEventId: null, error: `HTTP ${res.status}`, durationMs, sanitizedRequest,
        outcome: attention ? 'permanent_failure' : 'retryable_failure', needsAdminAttention: attention,
      };
    } catch (e) {
      return {
        httpStatus: null, responseBody: null, externalEventId: null, error: (e as Error).name === 'TimeoutError' ? 'Request timed out' : (e as Error).message,
        durationMs: Date.now() - started, sanitizedRequest, outcome: 'network_error', needsAdminAttention: false,
      };
    }
  }

  /**
   * The specification defines no test or ping endpoint, and posting a synthetic event could be
   * treated as billable. The test therefore validates configuration and TLS/HTTP reachability only.
   */
  async testConnection(conn: IntegrationConnection, credential: string | null): Promise<ConnectionTestResult> {
    const target = this.resolveTarget(conn, credential);
    const checks: ConnectionTestResult['checks'] = [];
    checks.push({ name: 'Endpoint configured', ok: !!target.url, detail: target.url || 'missing' });
    const hmac = (conn.settings as any)?.authMode === 'hmac_sha256';
    checks.push({ name: hmac ? 'Signing secret configured' : 'API key configured', ok: !!credential, detail: credential ? `ends in ${credential.slice(-4)}` : 'missing' });
    if (hmac) checks.push({ name: 'Request signing', ok: true, detail: `HMAC-SHA256 in ${(conn.settings as any).signatureHeader ?? 'X-Signature'}` });
    if (conn.environment === 'production') checks.push({ name: 'Production unlocked on server', ok: this.cfg.solcertain.allowProduction, detail: this.cfg.solcertain.allowProduction ? 'yes' : 'SOLCERTAIN_ALLOW_PRODUCTION=false' });
    if (target.url) {
      try {
        const u = new URL(target.url);
        const probe = conn.environment === 'mock' ? `${u.origin}/health` : u.origin;
        const res = await fetch(probe, { method: 'GET', signal: AbortSignal.timeout(8000) });
        checks.push({ name: 'Endpoint reachable', ok: res.status < 500, detail: `HTTP ${res.status} from ${probe} (no event was sent)` });
      } catch (e) {
        checks.push({ name: 'Endpoint reachable', ok: false, detail: (e as Error).message });
      }
    }
    return { ok: checks.every((c) => c.ok), checks };
  }
}
