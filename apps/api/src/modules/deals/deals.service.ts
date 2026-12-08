import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, In, IsNull, Not } from 'typeorm';
import { BusinessRuleError } from '@/common/errors';
import { paginated } from '@/common/pagination';
import { can, RequestContext } from '@/common/request-context';
import { applyScope, assertInScope } from '@/common/scope';
import { AfterCommit, runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { CustomFieldsService } from '@/modules/activities/custom-fields.service';
import { AuditService } from '@/modules/audit/audit.service';
import { Contact } from '@/modules/contacts/contact.entities';
import { User } from '@/modules/identity/identity.entities';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { AttributionService } from '@/modules/leads/attribution.service';
import { Lead } from '@/modules/leads/lead.entities';
import { NotificationsService } from '@/modules/notifications/notifications.service';
import { FREELY_REACHABLE } from '@/modules/pipelines/defaults';
import { Pipeline, PipelineStage } from '@/modules/pipelines/pipeline.entities';
import { PipelinesService } from '@/modules/pipelines/pipelines.service';
import { ProjectStage, ProjectStageHistory, SolarProject } from '@/modules/projects/project.entities';
import { Contract, Deal, DealOwner, DealStageHistory, FinancingType } from './deal.entities';

export interface DealInput {
  name?: string;
  contactId?: string;
  propertyId?: string | null;
  ownerId?: string | null;
  pipelineId?: string;
  stageKey?: string;
  estimatedSystemSizeWatts?: number | null;
  estimatedValue?: string | null;
  financingType?: FinancingType | null;
  financingPartner?: string | null;
  includesBattery?: boolean;
  expectedCloseDate?: string | null;
  probabilityOverride?: number | null;
  lossReason?: string | null;
  customFields?: Record<string, unknown>;
}

export interface ContractInput {
  systemSizeWatts?: number | null;
  contractValue?: string | null;
  financingType?: FinancingType | null;
  financingPartner?: string | null;
  includesBattery?: boolean;
  batteryCount?: number | null;
  panelCount?: number | null;
  moduleModel?: string | null;
  inverterModel?: string | null;
  notes?: string | null;
}

const STATUS_FOR: Record<string, Deal['status']> = { closed_won: 'won', closed_lost: 'lost', cancelled: 'cancelled' };
const SORTS: Record<string, string> = {
  name: 'd.name', createdAt: 'd.createdAt', updatedAt: 'd.updatedAt', value: 'd.estimatedValue', closeDate: 'd.expectedCloseDate',
  closedAt: 'd.firstClosedWonAt', stage: 's.position', reference: 'd.reference',
};
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

@Injectable()
export class DealsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly pipelines: PipelinesService,
    private readonly events: DomainEventsService,
    private readonly attribution: AttributionService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly customFields: CustomFieldsService,
  ) {}

  private teamOf = async (userId: string) => (await this.ds.getRepository(User).findOne({ where: { id: userId }, select: { id: true, teamId: true } }))?.teamId ?? null;

  // ------------------------------------------------------------------ queries

  private listQuery(ctx: RequestContext, q: Record<string, any>) {
    const qb = this.ds
      .getRepository(Deal)
      .createQueryBuilder('d')
      .innerJoinAndSelect('d.stage', 's')
      .innerJoinAndSelect('d.contact', 'c')
      .leftJoinAndSelect('d.property', 'p')
      .leftJoinAndSelect('d.owner', 'o')
      .where('d.organization_id = :org', { org: ctx.orgId });
    applyScope(qb, ctx, 'd.owner_id');
    if (q.q) {
      const term = `%${q.q.trim()}%`;
      qb.andWhere(
        new Brackets((b) =>
          b
            .where('d.name ILIKE :term', { term })
            .orWhere('d.reference ILIKE :term', { term })
            .orWhere(`(c.first_name || ' ' || c.last_name) ILIKE :term`, { term })
            .orWhere('p.zip LIKE :term', { term }),
        ),
      );
    }
    if (q.pipelineId) qb.andWhere('d.pipeline_id = :pl', { pl: q.pipelineId });
    if (q.stageId) qb.andWhere('d.stage_id = :st', { st: q.stageId });
    if (q.status) qb.andWhere('d.status IN (:...status)', { status: q.status.split(',') });
    if (q.ownerId) qb.andWhere('d.owner_id = :owner', { owner: q.ownerId });
    if (q.integrationStatus) qb.andWhere('d.integration_status IN (:...is)', { is: q.integrationStatus.split(',') });
    if (q.providerId)
      qb.andWhere('EXISTS (SELECT 1 FROM attribution_records ar WHERE ar.deal_id = d.id AND ar.is_billable AND ar.superseded_at IS NULL AND ar.provider_id = :prov)', { prov: q.providerId });
    if (q.closedFrom) qb.andWhere('d.first_closed_won_at >= :cf', { cf: q.closedFrom });
    if (q.closedTo) qb.andWhere('d.first_closed_won_at < :ct', { ct: q.closedTo });
    return qb;
  }

  async list(ctx: RequestContext, q: Record<string, any> & { page: number; pageSize: number }) {
    const qb = this.listQuery(ctx, q);
    qb.orderBy(SORTS[q.sort ?? ''] ?? 'd.createdAt', (q.dir ?? 'desc').toUpperCase() as 'ASC' | 'DESC').addOrderBy('d.id');
    const [rows, total] = await qb.skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    const providers = await this.billableProviders(rows.map((r) => r.id));
    return paginated(rows.map((d) => this.present(d, providers.get(d.id))), total, q);
  }

  private async billableProviders(dealIds: string[]) {
    if (!dealIds.length) return new Map<string, { key: string; name: string; externalId: string | null }>();
    const rows = await this.ds.query(
      `SELECT ar.deal_id, lp.key, lp.name, elr.external_id FROM attribution_records ar JOIN lead_providers lp ON lp.id = ar.provider_id
         LEFT JOIN external_lead_references elr ON elr.id = ar.external_lead_reference_id
        WHERE ar.deal_id = ANY($1) AND ar.is_billable AND ar.superseded_at IS NULL`,
      [dealIds],
    );
    return new Map<string, { key: string; name: string; externalId: string | null }>(rows.map((r: any) => [r.deal_id, { key: r.key, name: r.name, externalId: r.external_id }]));
  }

  present(d: Deal, provider?: { key: string; name: string; externalId: string | null }) {
    return {
      ...d,
      stage: d.stage ? { id: d.stage.id, key: d.stage.key, name: d.stage.name, color: d.stage.color, semantic: d.stage.semantic, probability: d.stage.probability } : undefined,
      contact: d.contact ? { id: d.contact.id, fullName: `${d.contact.firstName} ${d.contact.lastName}`.trim(), email: d.contact.email, phone: d.contact.primaryPhone } : undefined,
      property: d.property ? { id: d.property.id, street: d.property.street, city: d.property.city, state: d.property.state, zip: d.property.zip } : null,
      owner: d.owner ? { id: d.owner.id, fullName: `${d.owner.firstName} ${d.owner.lastName}` } : null,
      probability: d.probabilityOverride ?? d.stage?.probability ?? 0,
      leadProvider: provider ?? null,
    };
  }

  async board(ctx: RequestContext, q: Record<string, any>) {
    const pipelineId = q.pipelineId ?? (await this.pipelines.defaultPipeline(this.ds.manager, ctx.orgId)).id;
    const stages = await this.ds.getRepository(PipelineStage).find({ where: { pipelineId, organizationId: ctx.orgId, isActive: true }, order: { position: 'ASC' } });
    const qb = this.listQuery(ctx, { ...q, pipelineId });
    // closed/cancelled columns only show the last 90 days to keep the board fast
    qb.andWhere(`(d.status = 'open' OR d.stage_entered_at > now() - interval '90 days')`).orderBy('d.stageEnteredAt', 'DESC').take(1500);
    const deals = await qb.getMany();
    const providers = await this.billableProviders(deals.map((d) => d.id));
    return {
      pipelineId,
      columns: stages.map((s) => {
        const items = deals.filter((d) => d.stageId === s.id);
        return {
          stage: s,
          count: items.length,
          totalValue: items.reduce((sum, d) => sum + Number(d.estimatedValue ?? 0), 0).toFixed(2),
          deals: items.map((d) => this.present(d, providers.get(d.id))),
        };
      }),
    };
  }

  async getEntity(ctx: RequestContext, id: string, m: EntityManager = this.ds.manager, lock = false) {
    const d = await m.findOne(Deal, { where: { id, organizationId: ctx.orgId }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
    if (!d) throw new NotFoundException({ code: 'deal_not_found', message: 'Opportunity not found' });
    await assertInScope(ctx, d.ownerId, this.teamOf);
    return d;
  }

  async get(ctx: RequestContext, id: string) {
    await this.getEntity(ctx, id);
    const d = await this.ds.getRepository(Deal).findOneOrFail({ where: { id }, relations: { stage: true, contact: true, property: true, owner: true, pipeline: true } });
    const [history, contracts, project, owners, provider, lead] = await Promise.all([
      this.ds.query(
        `SELECT h.*, concat(u.first_name, ' ', u.last_name) AS changed_by_name FROM deal_stage_history h LEFT JOIN users u ON u.id = h.changed_by_id
          WHERE h.deal_id = $1 AND h.organization_id = $2 ORDER BY h.changed_at DESC`,
        [id, ctx.orgId],
      ),
      this.ds.getRepository(Contract).find({ where: { dealId: id, organizationId: ctx.orgId }, order: { createdAt: 'DESC' } }),
      this.ds.getRepository(SolarProject).findOne({ where: { dealId: id, organizationId: ctx.orgId }, relations: { stage: true, coordinator: true } }),
      this.ds.query(
        `SELECT o.id, o.role, o.split_percent, o.created_at, o.removed_at, concat(u.first_name, ' ', u.last_name) AS user_name, u.id AS user_id
           FROM deal_owners o JOIN users u ON u.id = o.user_id WHERE o.deal_id = $1 ORDER BY o.created_at DESC`,
        [id],
      ),
      this.billableProviders([id]).then((m) => m.get(id)),
      d.leadId ? this.ds.getRepository(Lead).findOne({ where: { id: d.leadId }, relations: { provider: true, source: true } }) : null,
    ]);
    return {
      ...this.present(d, provider),
      pipeline: d.pipeline ? { id: d.pipeline.id, name: d.pipeline.name } : null,
      history,
      contracts,
      project: project ? { ...project, coordinator: project.coordinator ? { id: project.coordinator.id, fullName: `${project.coordinator.firstName} ${project.coordinator.lastName}` } : null } : null,
      owners,
      lead: lead ? { id: lead.id, status: lead.status, acquiredAt: lead.acquiredAt, provider: lead.provider ? { key: lead.provider.key, name: lead.provider.name } : null, source: lead.source?.name ?? null, campaign: lead.campaign } : null,
    };
  }

  // ------------------------------------------------------------------ create / update

  private async nextReference(m: EntityManager, orgId: string) {
    const [row] = await m.query(
      `UPDATE organizations SET deal_sequence = deal_sequence + 1 WHERE id = $1 RETURNING deal_sequence, deal_reference_prefix`,
      [orgId],
    ).then((r) => (Array.isArray(r[0]) ? r[0] : r));
    return `${row.deal_reference_prefix}-${row.deal_sequence}`;
  }

  private async assertUser(ctx: RequestContext, userId: string | null | undefined) {
    if (!userId) return;
    if (!(await this.ds.getRepository(User).exists({ where: { id: userId, organizationId: ctx.orgId, status: 'active' } })))
      throw new BadRequestException({ code: 'invalid_owner', message: 'Owner must be an active user in your organization' });
  }

  async createInTx(m: EntityManager, ctx: RequestContext, input: DealInput & { leadId?: string | null }, afterCommit: AfterCommit) {
    if (!input.contactId) throw new BadRequestException({ code: 'contact_required', message: 'contactId is required' });
    const contact = await m.findOne(Contact, { where: { id: input.contactId, organizationId: ctx.orgId } });
    if (!contact) throw new BadRequestException({ code: 'invalid_contact', message: 'Unknown contact' });
    if (input.propertyId) {
      const linked = await m.query(`SELECT 1 FROM properties WHERE id = $1 AND organization_id = $2`, [input.propertyId, ctx.orgId]);
      if (!linked.length) throw new BadRequestException({ code: 'invalid_property', message: 'Unknown property' });
    }
    await this.assertUser(ctx, input.ownerId);
    const pipeline = input.pipelineId
      ? await m.findOne(Pipeline, { where: { id: input.pipelineId, organizationId: ctx.orgId, isActive: true } })
      : await this.pipelines.defaultPipeline(m, ctx.orgId);
    if (!pipeline) throw new BadRequestException({ code: 'invalid_pipeline', message: 'Unknown pipeline' });
    const stage = (input.stageKey && (await this.pipelines.stageByKey(m, ctx.orgId, pipeline.id, input.stageKey))) || (await this.pipelines.stageByKey(m, ctx.orgId, pipeline.id, 'new_lead'));
    if (!stage || stage.semantic !== 'open') throw new BadRequestException({ code: 'invalid_stage', message: 'New opportunities must start in an open stage' });
    const now = new Date();
    const ownerId = input.ownerId ?? (ctx.dataScope === 'own' ? ctx.userId : null);
    const deal = await m.save(Deal, {
      organizationId: ctx.orgId,
      reference: await this.nextReference(m, ctx.orgId),
      name: input.name?.trim() || `${contact.firstName} ${contact.lastName} – Solar`.trim(),
      contactId: contact.id,
      propertyId: input.propertyId ?? null,
      leadId: input.leadId ?? null,
      pipelineId: pipeline.id,
      stageId: stage.id,
      stageEnteredAt: now,
      status: 'open',
      ownerId,
      estimatedSystemSizeWatts: input.estimatedSystemSizeWatts ?? null,
      estimatedValue: input.estimatedValue ?? null,
      financingType: input.financingType ?? null,
      financingPartner: input.financingPartner ?? null,
      includesBattery: input.includesBattery ?? false,
      expectedCloseDate: input.expectedCloseDate ?? null,
      probabilityOverride: input.probabilityOverride ?? null,
      customFields: await this.customFields.validate(ctx, 'deal', input.customFields ?? {}, true),
    });
    await m.insert(DealStageHistory, {
      organizationId: ctx.orgId, dealId: deal.id, fromStageId: null, toStageId: stage.id, fromSemantic: null, toSemantic: stage.semantic,
      fromStageName: null, toStageName: stage.name, changedById: ctx.userId, changedAt: now, reason: 'Created',
    });
    if (ownerId) await m.insert(DealOwner, { organizationId: ctx.orgId, dealId: deal.id, userId: ownerId, role: 'primary' });
    await this.attribution.attributeDeal(m, ctx, deal.id, contact.id, input.leadId ?? null);
    await this.timeline.record(m, ctx, { type: 'system', subject: `Opportunity ${deal.reference} created`, contactId: contact.id, dealId: deal.id, leadId: input.leadId ?? null, propertyId: deal.propertyId });
    await this.events.publish(m, ctx, { type: 'deal.created', aggregateType: 'deal', aggregateId: deal.id, data: { dealId: deal.id, leadId: input.leadId ?? null } }, afterCommit);
    await this.audit.log(m, ctx, 'deal.created', 'deal', deal.id, null, deal);
    return deal;
  }

  async create(ctx: RequestContext, input: DealInput) {
    const d = await runInTransaction(this.ds, (m, ac) => this.createInTx(m, ctx, input, ac));
    return this.get(ctx, d.id);
  }

  /** Lead → opportunity. Idempotent: a converted lead returns its existing deal. */
  async convertLead(ctx: RequestContext, leadId: string, input: DealInput) {
    const dealId = await runInTransaction(this.ds, async (m, afterCommit) => {
      const lead = await m.findOne(Lead, { where: { id: leadId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!lead) throw new NotFoundException({ code: 'lead_not_found', message: 'Lead not found' });
      await assertInScope(ctx, lead.ownerId, this.teamOf);
      if (lead.dealId) return lead.dealId;
      if (['not_qualified', 'duplicate'].includes(lead.status))
        throw new BusinessRuleError('lead_not_convertible', `A ${lead.status.replace('_', ' ')} lead cannot be converted`);
      const stageKey = input.stageKey ?? (lead.status === 'qualified' ? 'qualified' : lead.status === 'contacted' ? 'contacted' : lead.ownerId ? 'assigned' : 'new_lead');
      const deal = await this.createInTx(m, ctx, { ...input, contactId: lead.contactId, propertyId: input.propertyId ?? lead.propertyId, ownerId: input.ownerId ?? lead.ownerId, stageKey, leadId: lead.id }, afterCommit);
      await m.update(Lead, lead.id, { dealId: deal.id, status: 'converted', convertedAt: new Date() });
      await m.update(Contact, { id: lead.contactId, organizationId: ctx.orgId }, { status: 'active' });
      return deal.id;
    });
    return this.get(ctx, dealId);
  }

  async update(ctx: RequestContext, id: string, input: DealInput) {
    await runInTransaction(this.ds, async (m) => {
      const d = await this.getEntity(ctx, id, m, true);
      const before = { ...d };
      await this.assertUser(ctx, input.ownerId);
      for (const k of ['name', 'propertyId', 'estimatedSystemSizeWatts', 'estimatedValue', 'financingType', 'financingPartner', 'includesBattery', 'expectedCloseDate', 'probabilityOverride', 'lossReason'] as const)
        if (input[k] !== undefined) (d as any)[k] = input[k];
      if (input.customFields) d.customFields = await this.customFields.validate(ctx, 'deal', { ...d.customFields, ...input.customFields }, false);
      if (input.ownerId !== undefined && input.ownerId !== d.ownerId) {
        await m.update(DealOwner, { dealId: d.id, role: 'primary', removedAt: IsNull() }, { removedAt: new Date() });
        if (input.ownerId) await m.insert(DealOwner, { organizationId: ctx.orgId, dealId: d.id, userId: input.ownerId, role: 'primary' });
        d.ownerId = input.ownerId;
        await this.timeline.record(m, ctx, { type: 'assignment', subject: 'Opportunity owner changed', dealId: d.id, contactId: d.contactId, metadata: { from: before.ownerId, to: input.ownerId } });
        if (input.ownerId && input.ownerId !== ctx.userId)
          await this.notifications.notifyUsers(m, ctx.orgId, [input.ownerId], { type: 'deal.assigned', title: `${d.reference} assigned to you`, link: `/opportunities/${d.id}` });
      }
      await m.save(Deal, d);
      await this.audit.log(m, ctx, 'deal.updated', 'deal', id, before, d);
    });
    return this.get(ctx, id);
  }

  // ------------------------------------------------------------------ stage transitions

  private async primarySignedContract(m: EntityManager, orgId: string, dealId: string) {
    return m.findOne(Contract, { where: { organizationId: orgId, dealId, isPrimary: true, status: 'signed', signedAt: Not(IsNull()) }, order: { signedAt: 'DESC' } });
  }

  private async checkRequirements(m: EntityManager, ctx: RequestContext, d: Deal, stage: PipelineStage) {
    const errors: Array<{ field: string; message: string }> = [];
    const r = stage.requirements ?? {};
    if (r.requiresProperty && !d.propertyId) errors.push({ field: 'propertyId', message: 'A property must be linked' });
    if (r.requiresSignedContract || stage.semantic === 'closed_won') {
      const c = await this.primarySignedContract(m, ctx.orgId, d.id);
      if (!c) errors.push({ field: 'contract', message: 'A signed primary contract is required' });
      else {
        if (!c.systemSizeWatts || c.systemSizeWatts <= 0) errors.push({ field: 'contract.systemSizeWatts', message: 'Contracted DC system size is required' });
        if (!c.contractValue || Number(c.contractValue) <= 0) errors.push({ field: 'contract.contractValue', message: 'Signed contract value is required' });
      }
    }
    if (r.requiresAppointment) {
      const [{ n }] = await m.query(`SELECT count(*)::int AS n FROM appointments WHERE deal_id = $1 AND status <> 'cancelled'`, [d.id]);
      if (!n) errors.push({ field: 'appointment', message: 'An appointment is required' });
    }
    for (const f of r.requiredFields ?? []) if ((d as any)[f] == null || (d as any)[f] === '') errors.push({ field: f, message: `${f} is required` });
    if (errors.length) throw new BusinessRuleError('stage_requirements_not_met', `Cannot move to ${stage.name}`, errors);
  }

  private async recordTransition(
    m: EntityManager, ctx: RequestContext, d: Deal, from: PipelineStage, to: PipelineStage, at: Date, reason: string | null, extra: Partial<DealStageHistory> = {},
  ) {
    d.stageId = to.id;
    d.stageEnteredAt = at;
    d.status = STATUS_FOR[to.semantic] ?? 'open';
    await m.save(Deal, d);
    await m.insert(DealStageHistory, {
      organizationId: ctx.orgId, dealId: d.id, fromStageId: from.id, toStageId: to.id, fromSemantic: from.semantic, toSemantic: to.semantic,
      fromStageName: from.name, toStageName: to.name, changedById: ctx.userId, changedAt: at, reason, ...extra,
    });
    await this.timeline.record(m, ctx, { type: 'stage_change', subject: `${from.name} → ${to.name}`, body: reason, dealId: d.id, contactId: d.contactId, occurredAt: at });
  }

  /** Generic stage move. Closed Won and Cancelled are routed to their dedicated business actions. */
  async transition(ctx: RequestContext, id: string, input: { stageId?: string; stageKey?: string; reason?: string; closedAt?: string; cancelledAt?: string }) {
    const target = await this.resolveTarget(ctx, id, input);
    if (target.semantic === 'closed_won') return this.closeWon(ctx, id, { closedAt: input.closedAt });
    if (target.semantic === 'cancelled') return this.cancel(ctx, id, { reason: input.reason ?? '', cancelledAt: input.cancelledAt });
    await runInTransaction(this.ds, async (m, afterCommit) => {
      const d = await this.getEntity(ctx, id, m, true);
      if (d.stageId === target.id) return;
      const from = await m.findOneByOrFail(PipelineStage, { id: d.stageId });
      if (!FREELY_REACHABLE.includes(target.semantic)) throw new BadRequestException({ code: 'invalid_stage', message: 'Unsupported stage' });
      const reopening = from.semantic === 'closed_won' || from.semantic === 'cancelled';
      if (reopening && !can(ctx, 'deals.reopen'))
        throw new ForbiddenException({ code: 'permission_denied', message: 'Reopening a closed or cancelled opportunity requires deals.reopen' });
      if (target.semantic === 'closed_lost' && !input.reason && !d.lossReason)
        throw new BusinessRuleError('loss_reason_required', 'A loss reason is required to mark an opportunity Closed Lost');
      await this.checkRequirements(m, ctx, d, target);
      const now = new Date();
      if (target.semantic === 'closed_lost') {
        d.closedLostAt = now;
        d.lossReason = input.reason ?? d.lossReason;
      }
      if (from.semantic === 'cancelled') {
        // reinstatement: history keeps the cancellation; partner treatment needs manual reconciliation
        d.cancelledAt = null;
        d.cancellationReason = null;
        await m.query(
          `UPDATE revenue_share_records SET reconciliation_flags = array_append(reconciliation_flags, 'reinstated_after_cancellation'),
                    clawback_status = 'none', expected_clawback_amount = NULL, updated_at = now()
            WHERE organization_id = $1 AND deal_id = $2`,
          [ctx.orgId, d.id],
        );
      }
      if (from.semantic === 'closed_won')
        await m.query(
          `UPDATE revenue_share_records SET reconciliation_flags = array_append(reconciliation_flags, 'reopened_after_close'), updated_at = now()
            WHERE organization_id = $1 AND deal_id = $2`,
          [ctx.orgId, d.id],
        );
      await this.recordTransition(m, ctx, d, from, target, now, input.reason ?? null, { metadata: reopening ? { reopened: true } : {} });
      await this.events.publish(m, ctx, { type: 'deal.stage_changed', aggregateType: 'deal', aggregateId: d.id, data: { dealId: d.id, from: from.key, to: target.key } }, afterCommit);
      if (reopening) await this.events.publish(m, ctx, { type: 'deal.reopened', aggregateType: 'deal', aggregateId: d.id, data: { dealId: d.id, from: from.key } }, afterCommit);
      if (target.semantic === 'closed_lost')
        await this.events.publish(m, ctx, { type: 'deal.closed_lost', aggregateType: 'deal', aggregateId: d.id, data: { dealId: d.id, reason: d.lossReason } }, afterCommit);
      await this.audit.log(m, ctx, reopening ? 'deal.reopened' : 'deal.stage_changed', 'deal', d.id, { stage: from.key }, { stage: target.key, reason: input.reason });
    });
    return this.get(ctx, id);
  }

  private async resolveTarget(ctx: RequestContext, id: string, input: { stageId?: string; stageKey?: string }) {
    const d = await this.getEntity(ctx, id);
    const target = input.stageId
      ? await this.ds.getRepository(PipelineStage).findOne({ where: { id: input.stageId, organizationId: ctx.orgId, pipelineId: d.pipelineId } })
      : input.stageKey
        ? await this.pipelines.stageByKey(this.ds.manager, ctx.orgId, d.pipelineId, input.stageKey)
        : null;
    if (!target || !target.isActive) throw new BadRequestException({ code: 'invalid_stage', message: 'Unknown or inactive stage for this pipeline' });
    return target;
  }

  /**
   * Closed Won — a formal business event.
   *  - row lock on the deal serializes concurrent requests (Scenario I)
   *  - first_closed_won_at is set exactly once (DB trigger + partial unique index on history)
   *  - the domain event + partner integration event are written in the same transaction (outbox)
   *  - re-closing after reopen is recorded but is never billable again (Scenario F)
   */
  async closeWon(ctx: RequestContext, id: string, input: { closedAt?: string } = {}) {
    if (!can(ctx, 'deals.close_won')) throw new ForbiddenException({ code: 'permission_denied', message: 'deals.close_won required' });
    const result = await runInTransaction(this.ds, async (m, afterCommit) => {
      const d = await this.getEntity(ctx, id, m, true);
      const from = await m.findOneByOrFail(PipelineStage, { id: d.stageId });
      if (from.semantic === 'closed_won') return { alreadyClosed: true };
      if (from.semantic === 'cancelled' && !can(ctx, 'deals.reopen'))
        throw new ForbiddenException({ code: 'permission_denied', message: 'Reinstating a cancelled opportunity requires deals.reopen' });
      if (from.semantic === 'cancelled')
        await m.query(
          `UPDATE revenue_share_records SET reconciliation_flags = array_append(reconciliation_flags, 'reinstated_after_cancellation'),
                    clawback_status = 'none', expected_clawback_amount = NULL, updated_at = now()
            WHERE organization_id = $1 AND deal_id = $2`,
          [ctx.orgId, d.id],
        );
      const target = await this.pipelines.stageBySemantic(m, ctx.orgId, d.pipelineId, 'closed_won');
      await this.checkRequirements(m, ctx, d, target);
      const contract = (await this.primarySignedContract(m, ctx.orgId, d.id))!;

      const now = new Date();
      const closedAt = input.closedAt ? new Date(input.closedAt) : now;
      if (Number.isNaN(closedAt.getTime()) || closedAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS)
        throw new BusinessRuleError('invalid_closed_at', 'Closing time cannot be in the future');
      if (contract.signedAt && closedAt < contract.signedAt)
        throw new BusinessRuleError('invalid_closed_at', 'Closing time cannot be before the contract was signed');

      const isFirstClose = d.firstClosedWonAt == null;
      if (isFirstClose) d.firstClosedWonAt = closedAt;
      d.lastClosedWonAt = closedAt;
      d.closedWonCount += 1;
      d.cancelledAt = null;
      d.cancellationReason = null;
      d.closedLostAt = null;
      await this.recordTransition(m, ctx, d, from, target, closedAt, isFirstClose ? 'Contract signed' : 'Re-closed after reopen', {
        isFirstClosedWon: isFirstClose,
        metadata: { contractId: contract.id, systemSizeWatts: contract.systemSizeWatts, contractValue: contract.contractValue, isFirstClose },
      });
      await m.update(Contact, { id: d.contactId, organizationId: ctx.orgId }, { status: 'customer' });

      const projectId = await this.ensureProject(m, ctx, d, closedAt, afterCommit);
      await this.events.publish(
        m, ctx,
        {
          type: 'deal.closed_won', aggregateType: 'deal', aggregateId: d.id, occurredAt: closedAt,
          data: { dealId: d.id, isFirstClose, closedAt: (d.firstClosedWonAt ?? closedAt).toISOString(), contractId: contract.id, systemSizeWatts: contract.systemSizeWatts, contractValue: contract.contractValue, projectId },
        },
        afterCommit,
      );
      await this.audit.log(m, ctx, 'deal.closed_won', 'deal', d.id, { stage: from.key }, { stage: target.key, isFirstClose, closedAt, contractId: contract.id });
      return { alreadyClosed: false };
    });
    return { ...(await this.get(ctx, id)), alreadyClosed: result.alreadyClosed };
  }

  private async ensureProject(m: EntityManager, ctx: RequestContext, d: Deal, at: Date, afterCommit: AfterCommit) {
    const existing = await m.findOne(SolarProject, { where: { dealId: d.id, organizationId: ctx.orgId } });
    const cancelledStage = await m.findOne(ProjectStage, { where: { organizationId: ctx.orgId, semantic: 'cancelled' } });
    if (existing) {
      if (existing.stageId === cancelledStage?.id) {
        // reinstated deal: project resumes at contract review
        const review = await m.findOneOrFail(ProjectStage, { where: { organizationId: ctx.orgId, key: 'contract_review' } });
        await m.update(SolarProject, existing.id, { stageId: review.id, stageEnteredAt: at, cancelledAt: null, cancellationReason: null });
        await m.insert(ProjectStageHistory, { organizationId: ctx.orgId, projectId: existing.id, fromStageId: existing.stageId, toStageId: review.id, fromStageName: cancelledStage!.name, toStageName: review.name, changedById: ctx.userId, changedAt: at, note: 'Deal reinstated' });
      }
      return existing.id;
    }
    const first = await m.findOne(ProjectStage, { where: { organizationId: ctx.orgId, isActive: true }, order: { position: 'ASC' } });
    if (!first) throw new BadRequestException({ code: 'no_project_stages', message: 'Project stages are not configured' });
    const project = await m.save(SolarProject, {
      organizationId: ctx.orgId, reference: d.reference.replace(/^[A-Z]+-/, 'PRJ-'), dealId: d.id, contactId: d.contactId, propertyId: d.propertyId,
      stageId: first.id, stageEnteredAt: at,
    });
    await m.insert(ProjectStageHistory, { organizationId: ctx.orgId, projectId: project.id, fromStageId: null, toStageId: first.id, fromStageName: null, toStageName: first.name, changedById: ctx.userId, changedAt: at, note: 'Created from Closed Won' });
    await this.timeline.record(m, ctx, { type: 'project', subject: `Project ${project.reference} created`, dealId: d.id, contactId: d.contactId, projectId: project.id });
    await this.events.publish(m, ctx, { type: 'project.created', aggregateType: 'project', aggregateId: project.id, data: { projectId: project.id, dealId: d.id } }, afterCommit);
    return project.id;
  }

  /**
   * Cancellation of a closed deal. The original closing timestamp is preserved; the partner adapter
   * decides window eligibility (Scenario C / D).
   */
  async cancel(ctx: RequestContext, id: string, input: { reason: string; cancelledAt?: string }) {
    if (!can(ctx, 'deals.cancel')) throw new ForbiddenException({ code: 'permission_denied', message: 'deals.cancel required' });
    if (!input.reason?.trim()) throw new BusinessRuleError('reason_required', 'A cancellation reason is required');
    const result = await runInTransaction(this.ds, async (m, afterCommit) => {
      const d = await this.getEntity(ctx, id, m, true);
      const from = await m.findOneByOrFail(PipelineStage, { id: d.stageId });
      if (from.semantic === 'cancelled') return { alreadyCancelled: true };
      if (!d.firstClosedWonAt) throw new BusinessRuleError('not_closed', 'Only opportunities that reached Closed Won can be cancelled; use Closed Lost instead');
      const now = new Date();
      const cancelledAt = input.cancelledAt ? new Date(input.cancelledAt) : now;
      if (Number.isNaN(cancelledAt.getTime()) || cancelledAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS)
        throw new BusinessRuleError('invalid_cancelled_at', 'Cancellation time cannot be in the future');
      if (cancelledAt < d.firstClosedWonAt) throw new BusinessRuleError('invalid_cancelled_at', 'Cancellation cannot be before the original close');
      const target = await this.pipelines.stageBySemantic(m, ctx.orgId, d.pipelineId, 'cancelled');
      d.cancelledAt = cancelledAt;
      d.cancellationReason = input.reason.trim();
      await this.recordTransition(m, ctx, d, from, target, cancelledAt, d.cancellationReason, { metadata: { originalClosedAt: d.firstClosedWonAt } });
      const project = await m.findOne(SolarProject, { where: { dealId: d.id, organizationId: ctx.orgId } });
      const cancelledStage = await m.findOne(ProjectStage, { where: { organizationId: ctx.orgId, semantic: 'cancelled' } });
      if (project && cancelledStage && project.stageId !== cancelledStage.id) {
        const fromStage = await m.findOneByOrFail(ProjectStage, { id: project.stageId });
        await m.update(SolarProject, project.id, { stageId: cancelledStage.id, stageEnteredAt: cancelledAt, cancelledAt, cancellationReason: d.cancellationReason });
        await m.insert(ProjectStageHistory, { organizationId: ctx.orgId, projectId: project.id, fromStageId: fromStage.id, toStageId: cancelledStage.id, fromStageName: fromStage.name, toStageName: cancelledStage.name, changedById: ctx.userId, changedAt: cancelledAt, note: d.cancellationReason });
      }
      await this.events.publish(
        m, ctx,
        { type: 'deal.cancelled', aggregateType: 'deal', aggregateId: d.id, occurredAt: cancelledAt, data: { dealId: d.id, closedAt: d.firstClosedWonAt.toISOString(), cancelledAt: cancelledAt.toISOString(), reason: d.cancellationReason } },
        afterCommit,
      );
      await this.audit.log(m, ctx, 'deal.cancelled', 'deal', d.id, { stage: from.key }, { stage: target.key, cancelledAt, reason: d.cancellationReason });
      return { alreadyCancelled: false };
    });
    return { ...(await this.get(ctx, id)), alreadyCancelled: result.alreadyCancelled };
  }

  // ------------------------------------------------------------------ contracts

  async contracts(ctx: RequestContext, q: { page: number; pageSize: number; status?: string }) {
    const qb = this.ds
      .getRepository(Contract)
      .createQueryBuilder('k')
      .innerJoinAndSelect('k.deal', 'd')
      .leftJoinAndSelect('d.contact', 'c')
      .where('k.organization_id = :org', { org: ctx.orgId });
    applyScope(qb as any, ctx, 'd.owner_id');
    if (q.status) qb.andWhere('k.status IN (:...st)', { st: q.status.split(',') });
    const [rows, total] = await qb.orderBy('k.createdAt', 'DESC').skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    return paginated(
      rows.map((k) => ({ ...k, deal: { id: k.deal!.id, reference: k.deal!.reference, name: k.deal!.name, contactName: k.deal!.contact ? `${k.deal!.contact.firstName} ${k.deal!.contact.lastName}` : null } })),
      total,
      q,
    );
  }

  private validateContract(input: ContractInput) {
    if (input.systemSizeWatts != null && (!Number.isInteger(input.systemSizeWatts) || input.systemSizeWatts <= 0 || input.systemSizeWatts > 10_000_000))
      throw new BusinessRuleError('invalid_system_size', 'System size must be a positive whole number of DC watts');
    if (input.contractValue != null && !(Number(input.contractValue) > 0)) throw new BusinessRuleError('invalid_contract_value', 'Contract value must be greater than zero');
  }

  async createContract(ctx: RequestContext, dealId: string, input: ContractInput) {
    this.validateContract(input);
    const k = await runInTransaction(this.ds, async (m) => {
      const d = await this.getEntity(ctx, dealId, m, true);
      const contract = await m.save(Contract, {
        organizationId: ctx.orgId, dealId: d.id, contactId: d.contactId, status: 'draft', isPrimary: false,
        systemSizeWatts: input.systemSizeWatts ?? null, contractValue: input.contractValue ?? null, financingType: input.financingType ?? d.financingType,
        financingPartner: input.financingPartner ?? d.financingPartner, includesBattery: input.includesBattery ?? d.includesBattery,
        batteryCount: input.batteryCount ?? null, panelCount: input.panelCount ?? null, moduleModel: input.moduleModel ?? null, inverterModel: input.inverterModel ?? null, notes: input.notes ?? null,
      });
      await this.timeline.record(m, ctx, { type: 'contract', subject: 'Contract drafted', dealId: d.id, contactId: d.contactId, metadata: { contractId: contract.id } });
      await this.audit.log(m, ctx, 'contract.created', 'contract', contract.id, null, contract);
      return contract;
    });
    return k;
  }

  async updateContract(ctx: RequestContext, contractId: string, input: ContractInput) {
    this.validateContract(input);
    return runInTransaction(this.ds, async (m) => {
      const k = await m.findOne(Contract, { where: { id: contractId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!k) throw new NotFoundException();
      await this.getEntity(ctx, k.dealId, m);
      if (!['draft', 'sent'].includes(k.status))
        throw new ConflictException({ code: 'contract_locked', message: 'Signed contracts cannot be edited. Create an amendment instead.' });
      const before = { ...k };
      for (const f of ['systemSizeWatts', 'contractValue', 'financingType', 'financingPartner', 'includesBattery', 'batteryCount', 'panelCount', 'moduleModel', 'inverterModel', 'notes'] as const)
        if (input[f] !== undefined) (k as any)[f] = input[f];
      await m.save(Contract, k);
      await this.audit.log(m, ctx, 'contract.updated', 'contract', k.id, before, k);
      return k;
    });
  }

  /** Mark signed. Becomes the deal's primary contract; values sync to the deal's financing fields. */
  async signContract(ctx: RequestContext, contractId: string, input: { signedAt?: string }) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const k = await m.findOne(Contract, { where: { id: contractId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!k) throw new NotFoundException();
      const d = await this.getEntity(ctx, k.dealId, m, true);
      if (k.status === 'signed') return k;
      if (!['draft', 'sent'].includes(k.status)) throw new ConflictException({ code: 'contract_not_signable', message: `A ${k.status} contract cannot be signed` });
      if (!k.systemSizeWatts || !k.contractValue)
        throw new BusinessRuleError('contract_incomplete', 'System size (DC watts) and contract value are required before signing', [
          ...(!k.systemSizeWatts ? [{ field: 'systemSizeWatts', message: 'required' }] : []),
          ...(!k.contractValue ? [{ field: 'contractValue', message: 'required' }] : []),
        ]);
      const signedAt = input.signedAt ? new Date(input.signedAt) : new Date();
      if (signedAt.getTime() > Date.now() + MAX_CLOCK_SKEW_MS) throw new BusinessRuleError('invalid_signed_at', 'Signing time cannot be in the future');
      const previousPrimary = await m.find(Contract, { where: { dealId: d.id, organizationId: ctx.orgId, isPrimary: true, id: Not(k.id) } });
      await m.update(Contract, { dealId: d.id, organizationId: ctx.orgId, isPrimary: true }, { isPrimary: false });
      k.status = 'signed';
      k.signedAt = signedAt;
      k.isPrimary = true;
      await m.save(Contract, k);
      d.financingType = k.financingType ?? d.financingType;
      d.financingPartner = k.financingPartner ?? d.financingPartner;
      d.includesBattery = k.includesBattery;
      await m.save(Deal, d);
      if (d.firstClosedWonAt && previousPrimary.length) {
        // amendment after close: the partner payload already sent is immutable → flag for reconciliation
        await m.query(
          `UPDATE revenue_share_records SET reconciliation_flags = array_append(reconciliation_flags, 'contract_amended_after_close'), updated_at = now()
            WHERE organization_id = $1 AND deal_id = $2`,
          [ctx.orgId, d.id],
        );
      }
      await this.timeline.record(m, ctx, {
        type: 'contract', subject: `Contract signed — ${(k.systemSizeWatts / 1000).toFixed(2)} kW DC, $${Number(k.contractValue).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
        dealId: d.id, contactId: d.contactId, occurredAt: signedAt, metadata: { contractId: k.id },
      });
      await this.events.publish(m, ctx, { type: 'contract.signed', aggregateType: 'contract', aggregateId: k.id, data: { contractId: k.id, dealId: d.id } }, afterCommit);
      await this.audit.log(m, ctx, 'contract.signed', 'contract', k.id, null, { signedAt, systemSizeWatts: k.systemSizeWatts, contractValue: k.contractValue });
      return k;
    });
  }

  /** Amendment: copy of a signed contract as a new draft linked to the original. */
  async amendContract(ctx: RequestContext, contractId: string, input: ContractInput) {
    this.validateContract(input);
    return runInTransaction(this.ds, async (m) => {
      const k = await m.findOne(Contract, { where: { id: contractId, organizationId: ctx.orgId } });
      if (!k) throw new NotFoundException();
      await this.getEntity(ctx, k.dealId, m);
      if (k.status !== 'signed') throw new ConflictException({ code: 'not_signed', message: 'Only signed contracts can be amended' });
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = k;
      const amendment = await m.save(Contract, { ...rest, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)), status: 'draft', isPrimary: false, signedAt: null, amendmentOfId: k.id });
      await this.audit.log(m, ctx, 'contract.amendment_created', 'contract', amendment.id, null, { amendmentOf: k.id });
      return amendment;
    });
  }

  async voidContract(ctx: RequestContext, contractId: string, reason: string) {
    return runInTransaction(this.ds, async (m) => {
      const k = await m.findOne(Contract, { where: { id: contractId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!k) throw new NotFoundException();
      const d = await this.getEntity(ctx, k.dealId, m);
      if (k.isPrimary && k.status === 'signed' && d.status === 'won')
        throw new ConflictException({ code: 'contract_in_use', message: 'The signed contract of a Closed Won deal cannot be voided; cancel the deal or sign an amendment' });
      k.status = 'void';
      k.isPrimary = false;
      k.voidedAt = new Date();
      k.notes = [k.notes, `Voided: ${reason}`].filter(Boolean).join('\n');
      await m.save(Contract, k);
      await this.audit.log(m, ctx, 'contract.voided', 'contract', k.id, null, { reason });
      return k;
    });
  }

  async remove(ctx: RequestContext, id: string) {
    await runInTransaction(this.ds, async (m) => {
      const d = await this.getEntity(ctx, id, m, true);
      if (d.firstClosedWonAt) throw new ConflictException({ code: 'deal_closed', message: 'Opportunities that reached Closed Won cannot be deleted' });
      await m.softDelete(Deal, { id: d.id });
      await m.update(Lead, { dealId: d.id }, { dealId: null, status: 'qualified', convertedAt: null });
      await this.audit.log(m, ctx, 'deal.deleted', 'deal', d.id, d, null);
    });
    return { ok: true };
  }

  async idsByReference(ctx: RequestContext, refs: string[]) {
    return this.ds.getRepository(Deal).find({ where: { organizationId: ctx.orgId, reference: In(refs) }, select: { id: true, reference: true } });
  }
}
