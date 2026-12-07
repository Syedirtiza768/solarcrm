import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { parse } from 'csv-parse/sync';
import { Brackets, DataSource, EntityManager, In } from 'typeorm';
import { paginated } from '@/common/pagination';
import { RequestContext } from '@/common/request-context';
import { applyScope, assertInScope } from '@/common/scope';
import { runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { User } from '@/modules/identity/identity.entities';
import { AssignmentService } from './assignment.service';
import { AttributionService } from './attribution.service';
import { LeadIntakeInput, LeadIntakeService } from './lead-intake.service';
import { ExternalLeadReference, Lead, LeadProvider, LeadSource } from './lead.entities';

export interface LeadListQuery {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  status?: string;
  ownerId?: string;
  providerId?: string;
  sourceId?: string;
  unassigned?: string;
  awaitingContact?: string;
  from?: string;
  to?: string;
}

// property paths (not column names): required by TypeORM when paginating joined queries with skip/take
const SORTS: Record<string, string> = { acquiredAt: 'l.acquiredAt', status: 'l.status', score: 'l.score', attempts: 'l.contactAttempts', createdAt: 'l.createdAt' };

@Injectable()
export class LeadsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly intake: LeadIntakeService,
    private readonly assignment: AssignmentService,
    private readonly attribution: AttributionService,
    private readonly events: DomainEventsService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
  ) {}

  private teamOf = async (userId: string) => (await this.ds.getRepository(User).findOne({ where: { id: userId }, select: { id: true, teamId: true } }))?.teamId ?? null;

  async list(ctx: RequestContext, q: LeadListQuery) {
    const qb = this.ds
      .getRepository(Lead)
      .createQueryBuilder('l')
      .innerJoinAndSelect('l.contact', 'c')
      .leftJoinAndSelect('l.property', 'p')
      .leftJoinAndSelect('l.provider', 'pr')
      .leftJoinAndSelect('l.source', 's')
      .leftJoinAndSelect('l.owner', 'o')
      .where('l.organization_id = :org', { org: ctx.orgId });
    applyScope(qb, ctx, 'l.owner_id');
    if (q.q) {
      const term = `%${q.q.trim()}%`;
      qb.andWhere(
        new Brackets((b) =>
          b
            .where(`(c.first_name || ' ' || c.last_name) ILIKE :term`, { term })
            .orWhere('c.email ILIKE :term', { term })
            .orWhere('c.primary_phone ILIKE :term', { term })
            .orWhere('EXISTS (SELECT 1 FROM external_lead_references r WHERE r.lead_id = l.id AND r.external_id ILIKE :term)', { term }),
        ),
      );
    }
    if (q.status) qb.andWhere('l.status IN (:...st)', { st: q.status.split(',') });
    if (q.ownerId) qb.andWhere('l.owner_id = :owner', { owner: q.ownerId });
    if (q.providerId) qb.andWhere('l.provider_id = :pid', { pid: q.providerId });
    if (q.sourceId) qb.andWhere('l.source_id = :sid', { sid: q.sourceId });
    if (q.unassigned === 'true') qb.andWhere('l.owner_id IS NULL');
    if (q.awaitingContact === 'true') qb.andWhere(`l.status IN ('new', 'assigned') AND l.contact_attempts = 0`);
    if (q.from) qb.andWhere('l.acquired_at >= :from', { from: q.from });
    if (q.to) qb.andWhere('l.acquired_at < :to', { to: q.to });
    qb.orderBy(SORTS[q.sort ?? ''] ?? 'l.acquiredAt', (q.dir ?? 'desc').toUpperCase() as 'ASC' | 'DESC').addOrderBy('l.id');
    const [rows, total] = await qb.skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    const refs = rows.length
      ? await this.ds.query(
          `SELECT r.lead_id, r.external_id, p.key AS provider_key FROM external_lead_references r JOIN lead_providers p ON p.id = r.provider_id WHERE r.lead_id = ANY($1)`,
          [rows.map((r) => r.id)],
        )
      : [];
    return paginated(rows.map((l) => this.present(l, refs.filter((r: any) => r.lead_id === l.id))), total, q);
  }

  present(l: Lead, refs: Array<{ external_id: string; provider_key: string }> = []) {
    return {
      ...l,
      contact: l.contact ? { id: l.contact.id, fullName: `${l.contact.firstName} ${l.contact.lastName}`.trim(), email: l.contact.email, phone: l.contact.primaryPhone, doNotContact: l.contact.doNotContact } : undefined,
      owner: l.owner ? { id: l.owner.id, fullName: `${l.owner.firstName} ${l.owner.lastName}` } : null,
      provider: l.provider ? { id: l.provider.id, key: l.provider.key, name: l.provider.name } : null,
      source: l.source ? { id: l.source.id, name: l.source.name, channel: l.source.channel } : null,
      externalIds: refs.map((r) => ({ providerKey: r.provider_key, externalId: r.external_id })),
    };
  }

  async getEntity(ctx: RequestContext, id: string, m: EntityManager = this.ds.manager, lock = false) {
    const l = await m.findOne(Lead, { where: { id, organizationId: ctx.orgId }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
    if (!l) throw new NotFoundException({ code: 'lead_not_found', message: 'Lead not found' });
    await assertInScope(ctx, l.ownerId, this.teamOf);
    return l;
  }

  async get(ctx: RequestContext, id: string) {
    await this.getEntity(ctx, id);
    const l = await this.ds.getRepository(Lead).findOneOrFail({ where: { id }, relations: { contact: true, property: true, provider: true, source: true, owner: true } });
    const [refs, assignments] = await Promise.all([
      this.ds.query(
        `SELECT r.id, r.external_id, r.received_at, r.received_via, p.key AS provider_key, p.name AS provider_name
           FROM external_lead_references r JOIN lead_providers p ON p.id = r.provider_id WHERE r.lead_id = $1 ORDER BY r.created_at`,
        [id],
      ),
      this.ds.query(
        `SELECT a.id, a.method, a.reason, a.created_at, concat(u.first_name, ' ', u.last_name) AS assigned_to, concat(b.first_name, ' ', b.last_name) AS assigned_by
           FROM lead_assignments a LEFT JOIN users u ON u.id = a.assigned_to_id LEFT JOIN users b ON b.id = a.assigned_by_id
          WHERE a.lead_id = $1 ORDER BY a.created_at DESC`,
        [id],
      ),
    ]);
    return { ...this.present(l, refs), externalReferences: refs, assignments, property: l.property ?? null };
  }

  create(ctx: RequestContext, input: Omit<LeadIntakeInput, 'receivedVia'>) {
    return this.intake.intake(ctx, { ...input, receivedVia: 'manual' }).then(async (r) => ({ duplicate: r.duplicate, contactMatched: r.contactMatched, lead: await this.get(ctx, r.lead.id) }));
  }

  async update(ctx: RequestContext, id: string, input: Partial<Pick<Lead, 'campaign' | 'score' | 'leadCost' | 'acquisitionModel' | 'sourceId' | 'utm' | 'customFields'>>) {
    await runInTransaction(this.ds, async (m) => {
      const l = await this.getEntity(ctx, id, m, true);
      const before = { ...l };
      for (const k of ['campaign', 'score', 'leadCost', 'acquisitionModel', 'sourceId', 'utm', 'customFields'] as const) if (input[k] !== undefined) (l as any)[k] = input[k];
      await m.save(Lead, l);
      await this.audit.log(m, ctx, 'lead.updated', 'lead', id, before, l);
    });
    return this.get(ctx, id);
  }

  async assign(ctx: RequestContext, ids: string[], ownerId: string | null) {
    if (ownerId) {
      const ok = await this.ds.getRepository(User).exists({ where: { id: ownerId, organizationId: ctx.orgId, status: 'active' } });
      if (!ok) throw new BadRequestException({ code: 'invalid_owner', message: 'Owner must be an active user' });
    }
    return runInTransaction(this.ds, async (m, afterCommit) => {
      for (const id of ids) {
        const l = await this.getEntity(ctx, id, m, true);
        await this.assignment.assign(m, ctx, l, ownerId, ids.length > 1 ? 'bulk' : 'manual', afterCommit);
      }
      await this.audit.log(m, ctx, 'lead.assigned', 'lead', ids.length === 1 ? ids[0] : null, null, { ids, ownerId });
      return { updated: ids.length };
    });
  }

  /** Re-run automatic distribution for unassigned leads. */
  async autoAssign(ctx: RequestContext, ids: string[]) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      let assigned = 0;
      for (const id of ids) {
        const l = await this.getEntity(ctx, id, m, true);
        if (l.ownerId) continue;
        const pick = await this.assignment.pickAssignee(m, ctx.orgId, l);
        if (pick) {
          await this.assignment.assign(m, ctx, l, pick.userId, pick.method, afterCommit);
          assigned++;
        }
      }
      return { assigned };
    });
  }

  async logAttempt(ctx: RequestContext, id: string, input: { outcome: 'no_answer' | 'left_voicemail' | 'wrong_number' | 'contacted' | 'sms_sent' | 'email_sent'; notes?: string; channel?: 'phone' | 'sms' | 'email' }) {
    return runInTransaction(this.ds, async (m) => {
      const l = await this.getEntity(ctx, id, m, true);
      const [contact] = await m.query(`SELECT do_not_contact FROM contacts WHERE id = $1`, [l.contactId]);
      if (contact?.do_not_contact) throw new ConflictException({ code: 'do_not_contact', message: 'This contact is marked Do Not Contact' });
      const now = new Date();
      l.contactAttempts += 1;
      l.lastContactAttemptAt = now;
      if (input.outcome === 'contacted') {
        l.firstContactedAt ??= now;
        if (['new', 'assigned', 'contacting', 'unresponsive'].includes(l.status)) l.status = 'contacted';
      } else if (['new', 'assigned'].includes(l.status)) l.status = 'contacting';
      await m.save(Lead, l);
      await this.timeline.record(m, ctx, {
        type: input.channel === 'sms' ? 'sms' : input.channel === 'email' ? 'email' : 'call',
        subject: `Contact attempt #${l.contactAttempts}: ${input.outcome.replace('_', ' ')}`,
        body: input.notes ?? null,
        contactId: l.contactId,
        leadId: l.id,
        metadata: { outcome: input.outcome },
      });
      return this.present(l);
    });
  }

  async qualify(ctx: RequestContext, id: string, input: { qualified: boolean; reason?: string; score?: number }) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const l = await this.getEntity(ctx, id, m, true);
      if (l.status === 'converted') throw new ConflictException({ code: 'lead_converted', message: 'Lead is already converted' });
      if (input.qualified) {
        l.status = 'qualified';
        l.qualifiedAt ??= new Date();
        l.disqualificationReason = null;
      } else {
        l.status = 'not_qualified';
        l.disqualificationReason = input.reason ?? null;
      }
      if (input.score !== undefined) l.score = input.score;
      await m.save(Lead, l);
      await this.timeline.record(m, ctx, { type: 'system', subject: input.qualified ? 'Lead qualified' : 'Lead disqualified', body: input.reason ?? null, contactId: l.contactId, leadId: l.id });
      if (input.qualified) await this.events.publish(m, ctx, { type: 'lead.qualified', aggregateType: 'lead', aggregateId: l.id, data: { leadId: l.id } }, afterCommit);
      return this.present(l);
    });
  }

  async setStatus(ctx: RequestContext, id: string, status: 'nurture' | 'unresponsive' | 'contacting' | 'duplicate', reason?: string) {
    return runInTransaction(this.ds, async (m) => {
      const l = await this.getEntity(ctx, id, m, true);
      if (l.status === 'converted') throw new ConflictException({ code: 'lead_converted', message: 'Lead is already converted' });
      const from = l.status;
      l.status = status;
      await m.save(Lead, l);
      await this.timeline.record(m, ctx, { type: 'system', subject: `Lead status: ${from} → ${status}`, body: reason ?? null, contactId: l.contactId, leadId: l.id });
      return this.present(l);
    });
  }

  /**
   * Add an original provider lead ID (e.g. remediation when a Solcertain lead was entered without it).
   * References are add-only and immutable; an existing reference is never changed.
   */
  async addExternalReference(ctx: RequestContext, id: string, input: { providerId: string; externalId: string }) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const l = await this.getEntity(ctx, id, m, true);
      const provider = await m.findOne(LeadProvider, { where: { id: input.providerId, organizationId: ctx.orgId } });
      if (!provider) throw new BadRequestException({ code: 'invalid_provider', message: 'Unknown provider' });
      const existingForLead = await m.findOne(ExternalLeadReference, { where: { leadId: l.id, providerId: provider.id } });
      if (existingForLead) throw new ConflictException({ code: 'reference_exists', message: `This lead already has a ${provider.name} ID (${existingForLead.externalId}); references cannot be changed` });
      const clash = await m.findOne(ExternalLeadReference, { where: { organizationId: ctx.orgId, providerId: provider.id, externalId: input.externalId.trim() } });
      if (clash) throw new ConflictException({ code: 'reference_in_use', message: 'That external ID is already attached to another lead' });
      const ref = await m.save(ExternalLeadReference, {
        organizationId: ctx.orgId, leadId: l.id, providerId: provider.id, externalId: input.externalId.trim(), receivedAt: new Date(), receivedVia: 'manual', recordedById: ctx.userId,
      });
      if (!l.providerId) {
        l.providerId = provider.id;
        await m.save(Lead, l);
      }
      await this.attribution.linkReference(m, ctx, l.id, provider.id, ref.id, afterCommit);
      await this.timeline.record(m, ctx, { type: 'system', subject: `${provider.name} lead ID added: ${ref.externalId}`, contactId: l.contactId, leadId: l.id });
      await this.audit.log(m, ctx, 'lead.external_reference_added', 'lead', l.id, null, { provider: provider.key, externalId: ref.externalId });
      return ref;
    });
  }

  // ------------------------------------------------------------- providers & sources

  providers(ctx: RequestContext) {
    return this.ds.getRepository(LeadProvider).find({ where: { organizationId: ctx.orgId }, order: { name: 'ASC' } });
  }

  async upsertProvider(ctx: RequestContext, id: string | null, input: Partial<LeadProvider>) {
    const repo = this.ds.getRepository(LeadProvider);
    const p = id ? await repo.findOne({ where: { id, organizationId: ctx.orgId } }) : repo.create({ organizationId: ctx.orgId, key: input.key });
    if (!p) throw new NotFoundException();
    for (const k of ['name', 'type', 'defaultAcquisitionModel', 'defaultLeadCost', 'isActive'] as const) if (input[k] !== undefined) (p as any)[k] = input[k];
    if (!p.key || !p.name) throw new BadRequestException('key and name are required');
    await repo.save(p);
    await this.audit.log(null, ctx, id ? 'lead_provider.updated' : 'lead_provider.created', 'lead_provider', p.id, null, p);
    return p;
  }

  sources(ctx: RequestContext) {
    return this.ds.getRepository(LeadSource).find({ where: { organizationId: ctx.orgId }, relations: { provider: true }, order: { name: 'ASC' } });
  }

  async upsertSource(ctx: RequestContext, id: string | null, input: Partial<LeadSource>) {
    const repo = this.ds.getRepository(LeadSource);
    const s = id ? await repo.findOne({ where: { id, organizationId: ctx.orgId } }) : repo.create({ organizationId: ctx.orgId });
    if (!s) throw new NotFoundException();
    for (const k of ['name', 'channel', 'providerId', 'isActive'] as const) if (input[k] !== undefined) (s as any)[k] = input[k];
    await repo.save(s);
    return s;
  }

  // ------------------------------------------------------------- CSV import

  /**
   * CSV columns (header row required): first_name,last_name,email,phone,street,city,state,zip,provider_key,external_lead_id,
   * campaign,lead_cost,acquired_at,utility_provider,avg_monthly_bill,owner_email,notes
   * Each row is its own transaction; failures are reported per row.
   */
  async importCsv(ctx: RequestContext, buffer: Buffer, opts: { dryRun?: boolean; defaultProviderKey?: string }) {
    let rows: Array<Record<string, string>>;
    try {
      rows = parse(buffer, { columns: (h: string[]) => h.map((x) => x.trim().toLowerCase().replace(/\s+/g, '_')), skip_empty_lines: true, trim: true, bom: true });
    } catch (e) {
      throw new BadRequestException({ code: 'invalid_csv', message: `CSV could not be parsed: ${(e as Error).message}` });
    }
    if (rows.length > 5000) throw new BadRequestException({ code: 'too_many_rows', message: 'Import at most 5,000 rows per file' });
    const owners = new Map((await this.ds.getRepository(User).find({ where: { organizationId: ctx.orgId, status: 'active' } })).map((u) => [u.email.toLowerCase(), u.id]));
    const result = { total: rows.length, created: 0, duplicates: 0, errors: [] as Array<{ row: number; message: string }> };
    for (const [i, r] of rows.entries()) {
      const rowNo = i + 2;
      try {
        if (!r.first_name) throw new Error('first_name is required');
        if (r.zip && !/^\d{5}(-\d{4})?$/.test(r.zip.padStart(5, '0'))) throw new Error(`invalid zip "${r.zip}"`);
        const providerKey = r.provider_key || opts.defaultProviderKey || null;
        if (r.external_lead_id && !providerKey) throw new Error('external_lead_id requires provider_key');
        const ownerId = r.owner_email ? owners.get(r.owner_email.toLowerCase()) : undefined;
        if (r.owner_email && !ownerId) throw new Error(`unknown owner_email "${r.owner_email}"`);
        const input: LeadIntakeInput = {
          contact: { firstName: r.first_name, lastName: r.last_name, email: r.email || null, phone: r.phone || null },
          property: r.street || r.zip ? { street: r.street || null, city: r.city || null, state: r.state || null, zip: r.zip ? r.zip.padStart(5, '0') : null, utilityProvider: r.utility_provider || null, avgMonthlyBill: r.avg_monthly_bill || null } : null,
          providerKey,
          externalId: r.external_lead_id || null,
          campaign: r.campaign || null,
          leadCost: r.lead_cost || null,
          acquiredAt: r.acquired_at || null,
          ownerId: ownerId ?? null,
          notes: r.notes || null,
          receivedVia: 'csv_import',
        };
        if (opts.dryRun) {
          if (providerKey && !(await this.ds.getRepository(LeadProvider).exists({ where: { organizationId: ctx.orgId, key: providerKey } }))) throw new Error(`unknown provider_key "${providerKey}"`);
          result.created++;
          continue;
        }
        const res = await this.intake.intake(ctx, input);
        if (res.duplicate) result.duplicates++;
        else result.created++;
      } catch (e) {
        result.errors.push({ row: rowNo, message: (e as any).response?.message ?? (e as Error).message });
      }
    }
    if (!opts.dryRun) await this.audit.log(null, ctx, 'lead.imported', 'lead', null, null, { ...result, errors: result.errors.length });
    return result;
  }

  async byIds(ctx: RequestContext, ids: string[]) {
    return this.ds.getRepository(Lead).find({ where: { id: In(ids), organizationId: ctx.orgId } });
  }
}
