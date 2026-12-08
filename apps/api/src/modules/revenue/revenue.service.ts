import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { stringify } from 'csv-stringify/sync';
import { DataSource } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { cancellationEligibility } from '@/modules/integrations/providers/solcertain/solcertain.payload';
import { recomputeRevenueRecord } from './revenue-calc';
import { PartnerAgreement, ReconciliationRecord, RevenueShareRecord } from './revenue.entities';

export type ReconciliationRow = Record<string, any> & { closedWonEvent: { status: string; externalEventId: string | null }; installedEvent: { status: string }; cancelledEvent: { status: string }; flags: string[] };

export interface ReconciliationQuery {
  providerKey?: string;
  from?: string;
  to?: string;
  status?: string;
}

@Injectable()
export class RevenueService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService) {}

  /**
   * Partner reconciliation (section 7.11). One row per partner-attributed deal that reached Closed Won.
   * Mock deliveries are reported as such and never count as partner confirmations.
   */
  async report(ctx: RequestContext, q: ReconciliationQuery): Promise<ReconciliationRow[]> {
    const params: unknown[] = [ctx.orgId, q.providerKey ?? 'solcertain'];
    let where = '';
    if (q.from) where += ` AND d.first_closed_won_at >= $${params.push(q.from)}`;
    if (q.to) where += ` AND d.first_closed_won_at < $${params.push(q.to)}`;
    if (q.status) where += ` AND coalesce(rc.status, 'unreconciled') = ANY($${params.push(q.status.split(','))})`;
    const rows = await this.ds.query(
      `SELECT rs.id AS revenue_share_record_id, d.id AS deal_uuid, d.reference AS deal_id, elr.external_id AS lead_id,
              concat(c.first_name, ' ', c.last_name) AS customer_name, d.name AS deal_name, d.first_closed_won_at AS closed_at,
              rs.installed_watts, rs.rate_applied::text AS rate_applied, rs.billable_at,
              coalesce(rs.system_size_watts, k.system_size_watts) AS system_size_watts, coalesce(rs.contract_value, k.contract_value)::text AS contract_value,
              d.installed_at, d.cancelled_at, d.cancellation_reason, o.timezone,
              rs.clawback_status, rs.expected_liability::text AS expected_liability, rs.liability_status, rs.expected_clawback_amount::text AS expected_clawback_amount,
              rs.reconciliation_flags,
              cw.status AS closed_won_status, cw.external_event_id AS closed_won_event_id, cw.delivered_environment AS closed_won_env, cw.delivered_at AS closed_won_delivered_at,
              ins.status AS installed_status, ins.external_event_id AS installed_event_id, ins.delivered_environment AS installed_env,
              can.status AS cancelled_status, can.external_event_id AS cancelled_event_id, can.delivered_environment AS cancelled_env,
              conn.settings AS conn_settings,
              rc.id AS reconciliation_id, coalesce(rc.status, 'unreconciled') AS reconciliation_status, rc.invoice_number, rc.invoiced_amount::text AS invoiced_amount,
              rc.invoiced_on, rc.clawback_amount::text AS clawback_amount, rc.clawback_on, rc.notes AS reconciliation_notes
         FROM deals d
         JOIN organizations o ON o.id = d.organization_id
         JOIN attribution_records ar ON ar.deal_id = d.id AND ar.is_billable AND ar.superseded_at IS NULL
         JOIN lead_providers lp ON lp.id = ar.provider_id AND lp.key = $2
         LEFT JOIN external_lead_references elr ON elr.id = ar.external_lead_reference_id
         JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN LATERAL (SELECT system_size_watts, contract_value FROM contracts WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
         LEFT JOIN revenue_share_records rs ON rs.deal_id = d.id AND rs.provider_id = lp.id
         LEFT JOIN integration_connections conn ON conn.id = rs.connection_id
         LEFT JOIN integration_events cw ON cw.deal_id = d.id AND cw.event_key = 'closed_won' AND cw.provider_key = $2
         LEFT JOIN integration_events ins ON ins.deal_id = d.id AND ins.event_key = 'installed' AND ins.provider_key = $2
         LEFT JOIN integration_events can ON can.deal_id = d.id AND can.event_key = 'cancelled' AND can.provider_key = $2
         LEFT JOIN reconciliation_records rc ON rc.revenue_share_record_id = rs.id
        WHERE d.organization_id = $1 AND d.first_closed_won_at IS NOT NULL AND d.deleted_at IS NULL ${where}
        ORDER BY d.first_closed_won_at DESC`,
      params,
    );
    return rows.map((r: any) => {
      const settings = { cancellationWindowDays: 90, cancellationWindowMode: 'elapsed', cancellationWindowAnchor: 'closed_at', ...(r.conn_settings ?? {}) };
      const eligible = r.cancelled_at
        ? cancellationEligibility(
            { days: settings.cancellationWindowDays, mode: settings.cancellationWindowMode, anchor: settings.cancellationWindowAnchor, timezone: r.timezone },
            new Date(r.closed_at), r.installed_at ? new Date(r.installed_at) : null, new Date(r.cancelled_at),
          ).eligible
        : null;
      const confirmed = (status: string | null, env: string | null) => (status === 'delivered' ? (env === 'mock' ? 'delivered_mock' : `delivered_${env}`) : status ?? 'not_created');
      return {
        revenueShareRecordId: r.revenue_share_record_id,
        reconciliationId: r.reconciliation_id,
        dealUuid: r.deal_uuid,
        dealId: r.deal_id,
        leadId: r.lead_id,
        customerName: r.customer_name,
        dealName: r.deal_name,
        closedAt: r.closed_at,
        installedWatts: r.installed_watts,
        rateApplied: r.rate_applied,
        rateCentsPerWatt: r.rate_applied == null ? null : (Number(r.rate_applied) * 100).toFixed(2),
        billableAt: r.billable_at,
        systemSizeWatts: r.system_size_watts,
        contractValue: r.contract_value,
        installationStatus: r.installed_at ? 'installed' : r.cancelled_at ? 'cancelled_before_install' : 'pending',
        installedAt: r.installed_at,
        cancellationStatus: r.cancelled_at ? 'cancelled' : 'active',
        cancelledAt: r.cancelled_at,
        cancellationReason: r.cancellation_reason,
        cancellationEligible: eligible,
        closedWonEvent: { status: confirmed(r.closed_won_status, r.closed_won_env), externalEventId: r.closed_won_event_id, deliveredAt: r.closed_won_delivered_at },
        installedEvent: { status: confirmed(r.installed_status, r.installed_env), externalEventId: r.installed_event_id },
        cancelledEvent: { status: confirmed(r.cancelled_status, r.cancelled_env), externalEventId: r.cancelled_event_id },
        expectedLiability: r.expected_liability,
        liabilityStatus: r.liability_status ?? 'pricing_unconfigured',
        clawbackStatus: r.clawback_status ?? (r.cancelled_at ? (eligible ? 'expected' : 'not_eligible') : 'none'),
        expectedClawbackAmount: r.expected_clawback_amount,
        invoiceNumber: r.invoice_number,
        invoicedAmount: r.invoiced_amount,
        invoicedOn: r.invoiced_on,
        clawbackAmount: r.clawback_amount,
        clawbackOn: r.clawback_on,
        reconciliationStatus: r.reconciliation_status,
        reconciliationNotes: r.reconciliation_notes,
        flags: r.reconciliation_flags ?? [],
      };
    });
  }

  summarize(rows: ReconciliationRow[]) {
    const sum = (k: 'contractValue' | 'expectedLiability' | 'invoicedAmount' | 'clawbackAmount' | 'expectedClawbackAmount') => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0).toFixed(2);
    return {
      deals: rows.length,
      contractValue: sum('contractValue'),
      expectedLiability: rows.some((r) => r.liabilityStatus === 'pricing_unconfigured') ? null : sum('expectedLiability'),
      awaitingInstallation: rows.filter((r) => r.liabilityStatus === 'awaiting_installation').length,
      installedWatts: rows.reduce((a, r) => a + Number(r.installedWatts ?? 0), 0),
      pricingConfigured: !rows.some((r) => r.liabilityStatus === 'pricing_unconfigured'),
      invoiced: sum('invoicedAmount'),
      clawbacks: sum('clawbackAmount'),
      expectedClawbacks: sum('expectedClawbackAmount'),
      deliveredToPartner: rows.filter((r) => /^delivered_(sandbox|production)$/.test(r.closedWonEvent.status)).length,
      deliveredToMockOnly: rows.filter((r) => r.closedWonEvent.status === 'delivered_mock').length,
      blockedOrFailed: rows.filter((r) => ['blocked', 'dead_letter', 'retry_scheduled'].includes(r.closedWonEvent.status)).length,
      unreconciled: rows.filter((r) => r.reconciliationStatus === 'unreconciled').length,
    };
  }

  async exportCsv(ctx: RequestContext, q: ReconciliationQuery) {
    const rows = await this.report(ctx, q);
    await this.audit.log(null, ctx, 'reconciliation.exported', 'reconciliation', null, null, { rows: rows.length, providerKey: q.providerKey ?? 'solcertain' });
    return stringify(
      rows.map((r) => ({
        crm_deal_id: r.dealId, deal_name: r.dealName, solcertain_lead_id: r.leadId, installed_watts: r.installedWatts ?? '',
        rate_cents_per_watt: r.rateCentsPerWatt ?? '', billable_amount: r.expectedLiability ?? '',
        installation_confirmed_date: r.billableAt ? new Date(r.billableAt).toISOString().slice(0, 10) : '', liability_status: r.liabilityStatus,
        customer_name: r.customerName, closing_date: r.closedAt?.toISOString?.() ?? r.closedAt,
        contracted_system_size_watts: r.systemSizeWatts, contract_value_usd: r.contractValue, installation_status: r.installationStatus,
        installed_at: r.installedAt?.toISOString?.() ?? r.installedAt ?? '', cancellation_status: r.cancellationStatus, cancelled_at: r.cancelledAt?.toISOString?.() ?? r.cancelledAt ?? '',
        cancellation_eligible: r.cancellationEligible ?? '', closed_won_event_status: r.closedWonEvent.status, closed_won_external_event_id: r.closedWonEvent.externalEventId ?? '',
        installed_event_status: r.installedEvent.status, cancelled_event_status: r.cancelledEvent.status,
        invoiced_amount: r.invoicedAmount ?? '', clawback_amount: r.clawbackAmount ?? '', expected_clawback: r.expectedClawbackAmount ?? '',
        clawback_status: r.clawbackStatus, reconciliation_status: r.reconciliationStatus, flags: r.flags.join('|'),
      })),
      { header: true },
    );
  }

  async upsertReconciliation(
    ctx: RequestContext,
    revenueShareRecordId: string,
    input: Partial<Pick<ReconciliationRecord, 'invoiceNumber' | 'invoicedAmount' | 'invoicedOn' | 'clawbackAmount' | 'clawbackOn' | 'status' | 'notes'>>,
  ) {
    const rs = await this.ds.getRepository(RevenueShareRecord).findOne({ where: { id: revenueShareRecordId, organizationId: ctx.orgId } });
    if (!rs) throw new NotFoundException();
    const repo = this.ds.getRepository(ReconciliationRecord);
    const existing = await repo.findOne({ where: { revenueShareRecordId, organizationId: ctx.orgId } });
    const before = existing ? { ...existing } : null;
    const rec = existing ?? repo.create({ organizationId: ctx.orgId, revenueShareRecordId, dealId: rs.dealId });
    Object.assign(rec, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
    if (input.status && input.status !== 'unreconciled') {
      rec.reconciledById = ctx.userId;
      rec.reconciledAt = new Date();
    }
    await repo.save(rec);
    if (input.clawbackAmount && rs.clawbackStatus === 'expected') await this.ds.getRepository(RevenueShareRecord).update(rs.id, { clawbackStatus: 'confirmed' });
    await this.audit.log(null, ctx, 'reconciliation.updated', 'revenue_share_record', rs.id, before, rec);
    return rec;
  }

  agreements(ctx: RequestContext) {
    return this.ds.getRepository(PartnerAgreement).find({ where: { organizationId: ctx.orgId }, relations: { provider: true }, order: { createdAt: 'DESC' } });
  }

  /** Pricing must come from the signed agreement — nothing is assumed. Recalculates open liabilities. */
  async upsertAgreement(ctx: RequestContext, id: string | null, input: Partial<PartnerAgreement>) {
    const repo = this.ds.getRepository(PartnerAgreement);
    const a = id ? await repo.findOne({ where: { id, organizationId: ctx.orgId } }) : repo.create({ organizationId: ctx.orgId });
    if (!a) throw new NotFoundException();
    const before = id ? { ...a } : null;
    for (const k of ['providerId', 'connectionId', 'name', 'pricingModel', 'rate', 'flatFee', 'minRate', 'eligibleMinWatts', 'eligibleMaxWatts', 'clawbackWindowDays', 'effectiveFrom', 'effectiveTo', 'notes'] as const)
      if (input[k] !== undefined) (a as any)[k] = input[k];
    if (!a.providerId || !a.name) throw new BadRequestException('providerId and name are required');
    if (a.pricingModel === 'per_watt' || a.pricingModel === 'percent_of_contract') {
      if (!a.rate || !(Number(a.rate) > 0)) throw new BadRequestException({ code: 'rate_required', message: 'A positive rate is required for this pricing model' });
    }
    if (a.pricingModel === 'flat_fee' && !(Number(a.flatFee) > 0)) throw new BadRequestException({ code: 'fee_required', message: 'A positive flat fee is required' });
    if (a.pricingModel === 'per_installed_watt' && !(Number(a.rate) > 0) && !(Number(a.minRate) > 0))
      throw new BadRequestException({ code: 'rate_required', message: 'Enter the delivery rate and/or the minimum (floor) rate per watt' });
    if (a.eligibleMinWatts != null && a.eligibleMaxWatts != null && a.eligibleMinWatts > a.eligibleMaxWatts)
      throw new BadRequestException({ code: 'invalid_range', message: 'Eligible minimum watts must not exceed the maximum' });
    await repo.save(a);
    // recompute every record for this provider; post-invoice changes are flagged rather than silently changed
    const records: Array<{ deal_id: string }> = await this.ds.query(
      `SELECT deal_id FROM revenue_share_records WHERE organization_id = $1 AND provider_id = $2`,
      [ctx.orgId, a.providerId],
    );
    await this.ds.transaction(async (m) => {
      for (const r of records) await recomputeRevenueRecord(m, ctx.orgId, r.deal_id);
    });
    await this.audit.log(null, ctx, id ? 'partner_agreement.updated' : 'partner_agreement.created', 'partner_agreement', a.id, before, a);
    return { ...a, recalculated: records.length };
  }
}
