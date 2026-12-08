import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource } from 'typeorm';
import { BusinessRuleError } from '@/common/errors';
import { paginated } from '@/common/pagination';
import { can, RequestContext } from '@/common/request-context';
import { runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { Deal } from '@/modules/deals/deal.entities';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { recomputeRevenueRecord } from '@/modules/revenue/revenue-calc';
import { ProjectMilestone, ProjectStage, ProjectStageHistory, SolarProject } from './project.entities';

const MAX_CLOCK_SKEW_MS = 5 * 60_000;

@Injectable()
export class ProjectsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly events: DomainEventsService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: RequestContext, q: { page: number; pageSize: number; q?: string; stageId?: string; coordinatorId?: string; status?: string }) {
    const qb = this.ds
      .getRepository(SolarProject)
      .createQueryBuilder('p')
      .innerJoinAndSelect('p.stage', 's')
      .innerJoinAndSelect('p.deal', 'd')
      .leftJoinAndSelect('d.contact', 'c')
      .leftJoinAndSelect('d.property', 'pr')
      .leftJoinAndSelect('p.coordinator', 'u')
      .where('p.organization_id = :org', { org: ctx.orgId });
    if (q.q) {
      const term = `%${q.q}%`;
      qb.andWhere(new Brackets((b) => b.where('p.reference ILIKE :t', { t: term }).orWhere('d.reference ILIKE :t', { t: term }).orWhere(`(c.first_name || ' ' || c.last_name) ILIKE :t`, { t: term })));
    }
    if (q.stageId) qb.andWhere('p.stage_id = :sid', { sid: q.stageId });
    if (q.coordinatorId) qb.andWhere('p.coordinator_id = :cid', { cid: q.coordinatorId });
    if (q.status === 'active') qb.andWhere(`s.semantic = 'active'`);
    if (q.status === 'installed') qb.andWhere('p.installed_at IS NOT NULL');
    if (q.status === 'cancelled') qb.andWhere(`s.semantic = 'cancelled'`);
    const [rows, total] = await qb.orderBy('p.stageEnteredAt', 'DESC').skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    return paginated(rows.map((p) => this.present(p)), total, q);
  }

  present(p: SolarProject) {
    const d = p.deal;
    return {
      ...p,
      deal: d ? { id: d.id, reference: d.reference, name: d.name, firstClosedWonAt: d.firstClosedWonAt, cancelledAt: d.cancelledAt, status: d.status } : undefined,
      contact: d?.contact ? { id: d.contact.id, fullName: `${d.contact.firstName} ${d.contact.lastName}` } : undefined,
      property: d?.property ? { id: d.property.id, street: d.property.street, city: d.property.city, state: d.property.state, zip: d.property.zip } : null,
      coordinator: p.coordinator ? { id: p.coordinator.id, fullName: `${p.coordinator.firstName} ${p.coordinator.lastName}` } : null,
    };
  }

  async get(ctx: RequestContext, id: string) {
    const p = await this.ds.getRepository(SolarProject).findOne({
      where: { id, organizationId: ctx.orgId },
      relations: { stage: true, deal: { contact: true, property: true }, coordinator: true },
    });
    if (!p) throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    const [history, milestones, contract] = await Promise.all([
      this.ds.query(
        `SELECT h.*, concat(u.first_name, ' ', u.last_name) AS changed_by_name FROM project_stage_history h LEFT JOIN users u ON u.id = h.changed_by_id
          WHERE h.project_id = $1 ORDER BY h.changed_at DESC`,
        [id],
      ),
      this.ds.getRepository(ProjectMilestone).find({ where: { projectId: id, organizationId: ctx.orgId }, order: { dueAt: 'ASC' } }),
      this.ds.query(
        `SELECT system_size_watts, contract_value, financing_type, financing_partner, includes_battery, signed_at FROM contracts
          WHERE deal_id = $1 AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1`,
        [p.dealId],
      ),
    ]);
    return { ...this.present(p), history, milestones, contract: contract[0] ?? null };
  }

  async update(ctx: RequestContext, id: string, input: Partial<Pick<SolarProject, 'coordinatorId' | 'notes' | 'hoaRequired' | 'siteSurveyAt' | 'installScheduledAt' | 'installedSystemWatts'>>) {
    await runInTransaction(this.ds, async (m) => {
      const p = await m.findOne(SolarProject, { where: { id, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!p) throw new NotFoundException();
      const before = { ...p };
      if (input.coordinatorId) {
        const ok = await m.query(`SELECT 1 FROM users WHERE id = $1 AND organization_id = $2 AND status = 'active'`, [input.coordinatorId, ctx.orgId]);
        if (!ok.length) throw new BadRequestException({ code: 'invalid_user', message: 'Unknown coordinator' });
      }
      for (const k of ['coordinatorId', 'notes', 'hoaRequired', 'siteSurveyAt', 'installScheduledAt'] as const) if (input[k] !== undefined) (p as any)[k] = input[k];
      const wattsChanged = input.installedSystemWatts !== undefined && input.installedSystemWatts !== p.installedSystemWatts;
      if (wattsChanged) {
        if (!p.installedAt) throw new BusinessRuleError('not_installed', 'Installed watts can only be set once installation is confirmed');
        if (!Number.isInteger(input.installedSystemWatts) || input.installedSystemWatts! <= 0)
          throw new BusinessRuleError('invalid_installed_watts', 'Installed watts must be a positive whole number of DC watts');
        p.installedSystemWatts = input.installedSystemWatts!;
      }
      await m.save(SolarProject, p);
      if (wattsChanged) {
        await recomputeRevenueRecord(m, ctx.orgId, p.dealId); // flags 'adjusted_after_invoice' if already invoiced
        // bump the deal so Solcertain's incremental pull (updated_since) picks up the corrected watts
        await m.query(`UPDATE deals SET updated_at = now() WHERE id = $1 AND organization_id = $2`, [p.dealId, ctx.orgId]);
        await this.timeline.record(m, ctx, { type: 'project', subject: `Installed size corrected: ${before.installedSystemWatts ?? '—'} W → ${p.installedSystemWatts} W DC`, dealId: p.dealId, contactId: p.contactId, projectId: p.id });
      }
      await this.audit.log(m, ctx, wattsChanged ? 'project.installed_watts_changed' : 'project.updated', 'project', id, before, p);
    });
    return this.get(ctx, id);
  }

  /** Move through active project stages. Installed / cancelled have dedicated actions. */
  async transition(ctx: RequestContext, id: string, input: { stageId: string; note?: string }) {
    await runInTransaction(this.ds, async (m, afterCommit) => {
      const p = await m.findOne(SolarProject, { where: { id, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!p) throw new NotFoundException();
      const [from, to] = await Promise.all([
        m.findOneByOrFail(ProjectStage, { id: p.stageId }),
        m.findOne(ProjectStage, { where: { id: input.stageId, organizationId: ctx.orgId, isActive: true } }),
      ]);
      if (!to) throw new BadRequestException({ code: 'invalid_stage', message: 'Unknown project stage' });
      if (from.semantic === 'cancelled') throw new ConflictException({ code: 'project_cancelled', message: 'The deal is cancelled; reinstate the deal to resume the project' });
      if (to.semantic === 'cancelled') throw new BusinessRuleError('use_deal_cancel', 'Cancel the opportunity to cancel its project');
      if (to.semantic === 'installed' && !p.installedAt) throw new BusinessRuleError('use_confirm_installation', 'Use "Confirm installation" to record the installation date');
      if ((to.semantic === 'pto' || to.semantic === 'completed') && !p.installedAt)
        throw new BusinessRuleError('not_installed', 'The system must be installed before PTO or completion');
      if (p.stageId === to.id) return;
      const now = new Date();
      p.stageId = to.id;
      p.stageEnteredAt = now;
      if (to.semantic === 'pto') p.ptoAt ??= now;
      if (to.semantic === 'completed') p.completedAt ??= now;
      await m.save(SolarProject, p);
      await m.insert(ProjectStageHistory, { organizationId: ctx.orgId, projectId: p.id, fromStageId: from.id, toStageId: to.id, fromStageName: from.name, toStageName: to.name, changedById: ctx.userId, changedAt: now, note: input.note ?? null });
      await this.timeline.record(m, ctx, { type: 'project', subject: `Project: ${from.name} → ${to.name}`, body: input.note ?? null, dealId: p.dealId, contactId: p.contactId, projectId: p.id });
      if (to.semantic === 'pto')
        await this.events.publish(m, ctx, { type: 'project.pto_approved', aggregateType: 'project', aggregateId: p.id, data: { projectId: p.id, dealId: p.dealId } }, afterCommit);
      await this.audit.log(m, ctx, 'project.stage_changed', 'project', p.id, { stage: from.key }, { stage: to.key });
    });
    return this.get(ctx, id);
  }

  /**
   * Installation confirmation (Scenario B). Records the actual installation timestamp once and emits
   * project.installed; the Solcertain adapter turns that into an `installed` event (never a closed_won).
   */
  async confirmInstallation(ctx: RequestContext, id: string, input: { installedAt: string; installedSystemWatts?: number; note?: string }) {
    if (!can(ctx, 'projects.confirm_installation')) throw new ForbiddenException({ code: 'permission_denied', message: 'projects.confirm_installation required' });
    const out = await runInTransaction(this.ds, async (m, afterCommit) => {
      const p = await m.findOne(SolarProject, { where: { id, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!p) throw new NotFoundException();
      const deal = await m.findOne(Deal, { where: { id: p.dealId, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!deal?.firstClosedWonAt) throw new BusinessRuleError('deal_not_closed', 'The opportunity has not reached Closed Won');
      if (deal.cancelledAt || deal.status === 'cancelled') throw new BusinessRuleError('deal_cancelled', 'Installation cannot be confirmed for a cancelled opportunity');
      if (p.installedAt) return { alreadyInstalled: true };
      const installedAt = new Date(input.installedAt);
      if (Number.isNaN(installedAt.getTime())) throw new BusinessRuleError('invalid_installed_at', 'Invalid installation date');
      if (installedAt.getTime() > Date.now() + MAX_CLOCK_SKEW_MS) throw new BusinessRuleError('invalid_installed_at', 'Installation date cannot be in the future');
      if (installedAt < deal.firstClosedWonAt) throw new BusinessRuleError('invalid_installed_at', 'Installation cannot precede the original close');
      const [contract] = await m.query(
        `SELECT system_size_watts FROM contracts WHERE deal_id = $1 AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1`,
        [deal.id],
      );
      const installedWatts = input.installedSystemWatts ?? contract?.system_size_watts ?? null;
      if (!installedWatts || !Number.isInteger(installedWatts) || installedWatts <= 0 || installedWatts > 10_000_000)
        throw new BusinessRuleError('installed_watts_required', 'Installed DC system size (watts) is required');
      const from = await m.findOneByOrFail(ProjectStage, { id: p.stageId });
      const to = await m.findOneOrFail(ProjectStage, { where: { organizationId: ctx.orgId, key: 'installed' } });
      p.installedAt = installedAt;
      p.installedSystemWatts = installedWatts;
      p.installationConfirmedById = ctx.userId;
      p.stageId = to.id;
      p.stageEnteredAt = new Date();
      await m.save(SolarProject, p);
      deal.installedAt = installedAt;
      await m.save(Deal, deal);
      await m.insert(ProjectStageHistory, { organizationId: ctx.orgId, projectId: p.id, fromStageId: from.id, toStageId: to.id, fromStageName: from.name, toStageName: to.name, changedById: ctx.userId, changedAt: new Date(), note: input.note ?? 'Installation confirmed' });
      await this.timeline.record(m, ctx, { type: 'project', subject: 'Installation confirmed', body: input.note ?? null, dealId: deal.id, contactId: deal.contactId, projectId: p.id, occurredAt: installedAt });
      await this.events.publish(m, ctx, { type: 'project.installed', aggregateType: 'project', aggregateId: p.id, occurredAt: installedAt, data: { projectId: p.id, dealId: deal.id, installedAt: installedAt.toISOString() } }, afterCommit);
      await this.audit.log(m, ctx, 'project.installation_confirmed', 'project', p.id, null, { installedAt, installedSystemWatts: installedWatts, contractedWatts: contract?.system_size_watts ?? null });
      return { alreadyInstalled: false };
    });
    return { ...(await this.get(ctx, id)), ...out };
  }

  async addMilestone(ctx: RequestContext, projectId: string, input: { key?: string; name: string; dueAt?: string | null }) {
    const p = await this.ds.getRepository(SolarProject).findOne({ where: { id: projectId, organizationId: ctx.orgId } });
    if (!p) throw new NotFoundException();
    return this.ds.getRepository(ProjectMilestone).save({
      organizationId: ctx.orgId, projectId, key: input.key ?? input.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name: input.name, dueAt: input.dueAt ? new Date(input.dueAt) : null,
    });
  }

  async completeMilestone(ctx: RequestContext, milestoneId: string) {
    const r = await this.ds.getRepository(ProjectMilestone).update({ id: milestoneId, organizationId: ctx.orgId }, { completedAt: new Date(), completedById: ctx.userId });
    if (!r.affected) throw new NotFoundException();
    return { ok: true };
  }
}
