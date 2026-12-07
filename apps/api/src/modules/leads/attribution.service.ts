import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { AfterCommit, runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { OrganizationSettings } from '@/modules/organizations/organization.entity';
import { AttributionRecord } from './lead.entities';

/**
 * Attribution never overwrites history: every provider lead for the customer is kept as a record;
 * exactly one current record per deal is billable. Changing attribution supersedes, not edits.
 */
@Injectable()
export class AttributionService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly timeline: TimelineService,
  ) {}

  /** Candidate provider leads for a contact, oldest first, with their external references. */
  private async candidates(m: EntityManager, orgId: string, contactId: string) {
    return m.query(
      `SELECT l.id AS lead_id, l.provider_id, l.acquired_at,
              (SELECT r.id FROM external_lead_references r WHERE r.lead_id = l.id AND r.provider_id = l.provider_id ORDER BY r.created_at LIMIT 1) AS ref_id
         FROM leads l
        WHERE l.organization_id = $1 AND l.contact_id = $2 AND l.provider_id IS NOT NULL AND l.deleted_at IS NULL
        ORDER BY l.acquired_at ASC, l.created_at ASC`,
      [orgId, contactId],
    ) as Promise<Array<{ lead_id: string; provider_id: string; acquired_at: Date; ref_id: string | null }>>;
  }

  /** Applies the organization's attribution policy when a deal is created from a lead. */
  async attributeDeal(m: EntityManager, ctx: RequestContext, dealId: string, contactId: string, originLeadId: string | null) {
    const settings = await m.findOne(OrganizationSettings, { where: { organizationId: ctx.orgId } });
    const policy = settings?.attributionPolicy ?? 'first_touch';
    const cands = await this.candidates(m, ctx.orgId, contactId);
    if (!cands.length) return null;
    const chosen =
      policy === 'last_touch'
        ? cands[cands.length - 1]
        : policy === 'manual'
          ? cands.find((c) => c.lead_id === originLeadId) ?? cands[0]
          : cands[0];
    await m.update(AttributionRecord, { organizationId: ctx.orgId, dealId, supersededAt: IsNull() }, { supersededAt: new Date() });
    for (const c of cands)
      await m.insert(AttributionRecord, {
        organizationId: ctx.orgId,
        dealId,
        leadId: c.lead_id,
        contactId,
        providerId: c.provider_id,
        externalLeadReferenceId: c.ref_id,
        model: policy,
        isBillable: c.lead_id === chosen.lead_id,
        decidedById: ctx.userId,
        note: c.lead_id === chosen.lead_id ? `Billable under ${policy} policy` : 'Additional source (not billable under current policy)',
      });
    return chosen;
  }

  async forDeal(ctx: RequestContext, dealId: string) {
    return this.ds.query(
      `SELECT ar.id, ar.lead_id, ar.model, ar.is_billable, ar.note, ar.created_at, ar.superseded_at, lp.name AS provider_name, lp.key AS provider_key,
              elr.external_id, l.acquired_at, concat(u.first_name, ' ', u.last_name) AS decided_by
         FROM attribution_records ar
         LEFT JOIN lead_providers lp ON lp.id = ar.provider_id
         LEFT JOIN external_lead_references elr ON elr.id = ar.external_lead_reference_id
         LEFT JOIN leads l ON l.id = ar.lead_id
         LEFT JOIN users u ON u.id = ar.decided_by_id
        WHERE ar.organization_id = $1 AND ar.deal_id = $2
        ORDER BY ar.superseded_at NULLS FIRST, ar.is_billable DESC, l.acquired_at`,
      [ctx.orgId, dealId],
    );
  }

  /** Manual override (e.g. dispute resolution). Publishes deal.attribution_changed so adapters can backfill. */
  async setManual(ctx: RequestContext, dealId: string, leadId: string, note: string) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const [deal] = await m.query(`SELECT id, contact_id FROM deals WHERE id = $1 AND organization_id = $2 FOR UPDATE`, [dealId, ctx.orgId]);
      if (!deal) throw new NotFoundException();
      const cands = await this.candidates(m, ctx.orgId, deal.contact_id);
      const chosen = cands.find((c) => c.lead_id === leadId);
      if (!chosen) throw new BadRequestException({ code: 'invalid_lead', message: 'Lead must belong to the deal’s contact and have a provider' });
      const before = await this.forDeal(ctx, dealId);
      await m.update(AttributionRecord, { organizationId: ctx.orgId, dealId, supersededAt: IsNull() }, { supersededAt: new Date() });
      for (const c of cands)
        await m.insert(AttributionRecord, {
          organizationId: ctx.orgId, dealId, leadId: c.lead_id, contactId: deal.contact_id, providerId: c.provider_id, externalLeadReferenceId: c.ref_id,
          model: 'manual', isBillable: c.lead_id === leadId, decidedById: ctx.userId, note: c.lead_id === leadId ? note : 'Not billable (manual attribution)',
        });
      await this.timeline.record(m, ctx, { type: 'system', subject: 'Lead attribution changed manually', body: note, dealId, contactId: deal.contact_id });
      await this.audit.log(m, ctx, 'deal.attribution_changed', 'deal', dealId, { records: before }, { billableLeadId: leadId, note });
      await this.events.publish(m, ctx, { type: 'deal.attribution_changed', aggregateType: 'deal', aggregateId: dealId, data: { dealId } }, afterCommit);
      return { ok: true };
    });
  }

  /** After an external reference is added to a lead, link it to that lead's attribution records. */
  async linkReference(m: EntityManager, ctx: RequestContext, leadId: string, providerId: string, refId: string, afterCommit: AfterCommit) {
    const rows: Array<{ deal_id: string }> = await m.query(
      `UPDATE attribution_records SET external_lead_reference_id = $4, updated_at = now()
        WHERE organization_id = $1 AND lead_id = $2 AND provider_id = $3 AND external_lead_reference_id IS NULL
      RETURNING deal_id`,
      [ctx.orgId, leadId, providerId, refId],
    ).then((r) => (Array.isArray(r[0]) ? r[0] : r));
    const dealIds = new Set(rows.map((r) => r.deal_id).filter(Boolean));
    const [lead] = await m.query(`SELECT deal_id FROM leads WHERE id = $1`, [leadId]);
    if (lead?.deal_id) dealIds.add(lead.deal_id);
    for (const dealId of dealIds)
      await this.events.publish(m, ctx, { type: 'deal.attribution_changed', aggregateType: 'deal', aggregateId: dealId, data: { dealId } }, afterCommit);
  }
}
