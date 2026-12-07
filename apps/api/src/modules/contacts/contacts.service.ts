import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { stringify } from 'csv-stringify/sync';
import { Brackets, DataSource, EntityManager, In } from 'typeorm';
import { normalizeEmail, normalizePhone } from '@/common/normalize';
import { paginated } from '@/common/pagination';
import { RequestContext } from '@/common/request-context';
import { applyScope, assertInScope } from '@/common/scope';
import { runInTransaction } from '@/common/transaction';
import { Activity, Appointment, Attachment, Note, Task } from '@/modules/activities/activity.entities';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { CustomFieldsService } from '@/modules/activities/custom-fields.service';
import { Deal } from '@/modules/deals/deal.entities';
import { User } from '@/modules/identity/identity.entities';
import { AttributionRecord, Lead } from '@/modules/leads/lead.entities';
import { Contact, ContactConsent, ContactMethod, ContactProperty } from './contact.entities';

export interface ContactInput {
  firstName?: string;
  lastName?: string;
  primaryPhone?: string | null;
  secondaryPhone?: string | null;
  email?: string | null;
  preferredChannel?: 'phone' | 'sms' | 'email' | null;
  preferredLanguage?: string;
  timezone?: string | null;
  ownerId?: string | null;
  status?: Contact['status'];
  doNotContact?: boolean;
  doNotContactReason?: string | null;
  communicationPreferences?: Record<string, unknown>;
  tags?: string[];
  customFields?: Record<string, unknown>;
}

export interface ContactListQuery {
  page: number;
  pageSize: number;
  q?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  ownerId?: string;
  status?: string;
  tag?: string;
  doNotContact?: string;
  unassigned?: string;
  providerId?: string;
}

const SORTS: Record<string, string> = {
  name: 'c.lastName', createdAt: 'c.createdAt', updatedAt: 'c.updatedAt', status: 'c.status', email: 'c.email',
};

@Injectable()
export class ContactsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly timeline: TimelineService,
    private readonly customFields: CustomFieldsService,
  ) {}

  private teamOf = async (userId: string) => (await this.ds.getRepository(User).findOne({ where: { id: userId }, select: { id: true, teamId: true } }))?.teamId ?? null;

  async list(ctx: RequestContext, q: ContactListQuery) {
    const qb = this.ds
      .getRepository(Contact)
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.owner', 'owner')
      .where('c.organization_id = :org', { org: ctx.orgId });
    applyScope(qb, ctx, 'c.owner_id');
    if (q.q) {
      const term = `%${q.q.trim()}%`;
      const digits = q.q.replace(/\D/g, '');
      qb.andWhere(
        new Brackets((b) => {
          b.where(`(c.first_name || ' ' || c.last_name) ILIKE :term`, { term })
            .orWhere('c.email ILIKE :term', { term })
            .orWhere('c.primary_phone ILIKE :term', { term });
          if (digits.length >= 4) b.orWhere('c.normalized_phone LIKE :digits', { digits: `%${digits}%` });
        }),
      );
    }
    if (q.ownerId) qb.andWhere('c.owner_id = :owner', { owner: q.ownerId });
    if (q.unassigned === 'true') qb.andWhere('c.owner_id IS NULL');
    if (q.status) qb.andWhere('c.status IN (:...st)', { st: q.status.split(',') });
    if (q.tag) qb.andWhere(':tag = ANY(c.tags)', { tag: q.tag });
    if (q.doNotContact === 'true') qb.andWhere('c.do_not_contact = true');
    if (q.providerId) qb.andWhere('EXISTS (SELECT 1 FROM leads l WHERE l.contact_id = c.id AND l.provider_id = :pid)', { pid: q.providerId });
    const col = SORTS[q.sort ?? ''] ?? 'c.createdAt';
    qb.orderBy(col, (q.dir ?? 'desc').toUpperCase() as 'ASC' | 'DESC').addOrderBy('c.id', 'ASC');
    const [rows, total] = await qb.skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    return paginated(rows.map((c) => this.present(c)), total, q);
  }

  present(c: Contact) {
    return {
      ...c,
      fullName: `${c.firstName} ${c.lastName}`.trim(),
      owner: c.owner ? { id: c.owner.id, fullName: `${c.owner.firstName} ${c.owner.lastName}` } : null,
    };
  }

  async getEntity(ctx: RequestContext, id: string, m: EntityManager = this.ds.manager) {
    const c = await m.findOne(Contact, { where: { id, organizationId: ctx.orgId }, relations: { owner: true } });
    if (!c) throw new NotFoundException({ code: 'contact_not_found', message: 'Contact not found' });
    await assertInScope(ctx, c.ownerId, this.teamOf);
    return c;
  }

  /** Customer 360 view */
  async get(ctx: RequestContext, id: string) {
    const c = await this.getEntity(ctx, id);
    const [properties, leads, deals, consents, methods, tasks, appointments, notes, attachments] = await Promise.all([
      this.ds.query(
        `SELECT p.*, cp.relationship, cp.is_primary FROM contact_properties cp JOIN properties p ON p.id = cp.property_id
          WHERE cp.contact_id = $1 AND cp.organization_id = $2 AND p.deleted_at IS NULL ORDER BY cp.is_primary DESC, p.created_at`,
        [id, ctx.orgId],
      ),
      this.ds.query(
        `SELECT l.id, l.status, l.acquired_at, l.campaign, l.lead_cost, l.deal_id, lp.name AS provider_name, lp.key AS provider_key, ls.name AS source_name,
                (SELECT json_agg(json_build_object('externalId', r.external_id, 'provider', rp.name, 'receivedAt', r.received_at))
                   FROM external_lead_references r JOIN lead_providers rp ON rp.id = r.provider_id WHERE r.lead_id = l.id) AS external_refs
           FROM leads l LEFT JOIN lead_providers lp ON lp.id = l.provider_id LEFT JOIN lead_sources ls ON ls.id = l.source_id
          WHERE l.contact_id = $1 AND l.organization_id = $2 AND l.deleted_at IS NULL ORDER BY l.acquired_at`,
        [id, ctx.orgId],
      ),
      this.ds.query(
        `SELECT d.id, d.reference, d.name, d.status, d.estimated_value, d.first_closed_won_at, d.installed_at, d.cancelled_at, d.integration_status,
                s.name AS stage_name, s.color AS stage_color, s.semantic, concat(u.first_name, ' ', u.last_name) AS owner_name,
                sp.id AS project_id, ps.name AS project_stage
           FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id LEFT JOIN users u ON u.id = d.owner_id
           LEFT JOIN solar_projects sp ON sp.deal_id = d.id LEFT JOIN project_stages ps ON ps.id = sp.stage_id
          WHERE d.contact_id = $1 AND d.organization_id = $2 AND d.deleted_at IS NULL ORDER BY d.created_at DESC`,
        [id, ctx.orgId],
      ),
      this.ds.getRepository(ContactConsent).find({ where: { contactId: id, organizationId: ctx.orgId }, order: { capturedAt: 'DESC' } }),
      this.ds.getRepository(ContactMethod).find({ where: { contactId: id, organizationId: ctx.orgId } }),
      this.ds.getRepository(Task).find({ where: { contactId: id, organizationId: ctx.orgId, status: In(['open', 'in_progress']) }, relations: { assignee: true }, order: { dueAt: 'ASC' } }),
      this.ds.getRepository(Appointment).find({ where: { contactId: id, organizationId: ctx.orgId }, relations: { assignedTo: true }, order: { startsAt: 'DESC' }, take: 20 }),
      this.ds.getRepository(Note).find({ where: { contactId: id, organizationId: ctx.orgId }, relations: { author: true }, order: { pinned: 'DESC', createdAt: 'DESC' }, take: 50 }),
      this.ds.getRepository(Attachment).find({ where: { entityType: 'contact', entityId: id, organizationId: ctx.orgId }, order: { createdAt: 'DESC' } }),
    ]);
    return {
      ...this.present(c),
      properties,
      leads,
      deals,
      consents,
      consentSummary: summarizeConsent(consents),
      contactMethods: methods,
      openTasks: tasks,
      appointments,
      notes,
      attachments,
    };
  }

  async timelineFor(ctx: RequestContext, id: string, page = 1, pageSize = 50) {
    await this.getEntity(ctx, id);
    const [rows, total] = await this.ds.getRepository(Activity).findAndCount({
      where: { contactId: id, organizationId: ctx.orgId },
      relations: { actor: true },
      order: { occurredAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return paginated(
      rows.map((a) => ({ ...a, actor: a.actor ? { id: a.actor.id, fullName: `${a.actor.firstName} ${a.actor.lastName}` } : null })),
      total,
      { page, pageSize },
    );
  }

  private async assertOwner(ctx: RequestContext, ownerId: string | null | undefined) {
    if (!ownerId) return;
    const ok = await this.ds.getRepository(User).exists({ where: { id: ownerId, organizationId: ctx.orgId, status: 'active' } });
    if (!ok) throw new BadRequestException({ code: 'invalid_owner', message: 'Owner must be an active user in your organization' });
  }

  /** Used by lead intake (inside its transaction) and the API. */
  async createInTx(m: EntityManager, ctx: RequestContext, input: ContactInput) {
    if (!input.firstName?.trim()) throw new BadRequestException({ code: 'first_name_required', message: 'First name is required' });
    await this.assertOwner(ctx, input.ownerId);
    const customFields = await this.customFields.validate(ctx, 'contact', input.customFields ?? {}, true);
    const contact = await m.save(Contact, {
      organizationId: ctx.orgId,
      firstName: input.firstName.trim(),
      lastName: input.lastName?.trim() ?? '',
      primaryPhone: input.primaryPhone ?? null,
      secondaryPhone: input.secondaryPhone ?? null,
      email: input.email?.trim() || null,
      normalizedEmail: normalizeEmail(input.email),
      normalizedPhone: normalizePhone(input.primaryPhone),
      preferredChannel: input.preferredChannel ?? null,
      preferredLanguage: input.preferredLanguage ?? 'en',
      timezone: input.timezone ?? null,
      ownerId: input.ownerId ?? (ctx.dataScope === 'own' ? ctx.userId : null),
      status: input.status ?? 'new',
      doNotContact: input.doNotContact ?? false,
      doNotContactReason: input.doNotContactReason ?? null,
      communicationPreferences: input.communicationPreferences ?? {},
      tags: input.tags ?? [],
      customFields,
    });
    await this.timeline.record(m, ctx, { type: 'system', subject: 'Contact created', contactId: contact.id });
    return contact;
  }

  async create(ctx: RequestContext, input: ContactInput) {
    const c = await runInTransaction(this.ds, async (m) => {
      const contact = await this.createInTx(m, ctx, input);
      await this.audit.log(m, ctx, 'contact.created', 'contact', contact.id, null, contact);
      return contact;
    });
    return this.get(ctx, c.id);
  }

  async update(ctx: RequestContext, id: string, input: ContactInput) {
    await runInTransaction(this.ds, async (m) => {
      const c = await this.getEntity(ctx, id, m);
      const before = { ...c, owner: undefined };
      await this.assertOwner(ctx, input.ownerId);
      const fields: (keyof ContactInput)[] = [
        'firstName', 'lastName', 'primaryPhone', 'secondaryPhone', 'email', 'preferredChannel', 'preferredLanguage', 'timezone',
        'ownerId', 'status', 'doNotContact', 'doNotContactReason', 'communicationPreferences', 'tags',
      ];
      for (const f of fields) if (input[f] !== undefined) (c as any)[f] = input[f];
      if (input.customFields) c.customFields = await this.customFields.validate(ctx, 'contact', { ...c.customFields, ...input.customFields }, false);
      c.normalizedEmail = normalizeEmail(c.email);
      c.normalizedPhone = normalizePhone(c.primaryPhone);
      delete (c as any).owner;
      await m.save(Contact, c);
      if (input.doNotContact !== undefined && input.doNotContact !== before.doNotContact)
        await this.timeline.record(m, ctx, { type: 'consent', subject: input.doNotContact ? 'Marked Do Not Contact' : 'Do Not Contact removed', contactId: id, body: input.doNotContactReason ?? null });
      if (input.ownerId !== undefined && input.ownerId !== before.ownerId)
        await this.timeline.record(m, ctx, { type: 'assignment', subject: 'Contact owner changed', contactId: id, metadata: { from: before.ownerId, to: input.ownerId } });
      await this.audit.log(m, ctx, 'contact.updated', 'contact', id, before, c);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: string) {
    await runInTransaction(this.ds, async (m) => {
      const c = await this.getEntity(ctx, id, m);
      const activeDeals = await m.count(Deal, { where: { contactId: id, organizationId: ctx.orgId, status: In(['open', 'won']) } });
      if (activeDeals) throw new BadRequestException({ code: 'contact_has_deals', message: 'Contacts with open or won opportunities cannot be deleted' });
      await m.softDelete(Contact, { id: c.id, organizationId: ctx.orgId });
      await this.audit.log(m, ctx, 'contact.deleted', 'contact', id, c, null);
    });
    return { ok: true };
  }

  async bulkAssign(ctx: RequestContext, ids: string[], ownerId: string | null) {
    await this.assertOwner(ctx, ownerId);
    return runInTransaction(this.ds, async (m) => {
      const contacts = await m.find(Contact, { where: { id: In(ids), organizationId: ctx.orgId } });
      for (const c of contacts) await assertInScope(ctx, c.ownerId, this.teamOf);
      await m.update(Contact, { id: In(contacts.map((c) => c.id)), organizationId: ctx.orgId }, { ownerId });
      for (const c of contacts)
        await this.timeline.record(m, ctx, { type: 'assignment', subject: 'Contact owner changed (bulk)', contactId: c.id, metadata: { from: c.ownerId, to: ownerId } });
      await this.audit.log(m, ctx, 'contact.bulk_assigned', 'contact', null, null, { ids: contacts.map((c) => c.id), ownerId });
      return { updated: contacts.length };
    });
  }

  // ------------------------------------------------------------- consent ledger

  async recordConsent(
    ctx: RequestContext,
    contactId: string,
    input: Pick<ContactConsent, 'consentType' | 'channel' | 'status' | 'source'> & Partial<Pick<ContactConsent, 'disclosureText' | 'disclosureVersion' | 'companyName' | 'evidence' | 'capturedAt'>>,
    m?: EntityManager,
  ) {
    const work = async (tx: EntityManager) => {
      await this.getEntity(ctx, contactId, tx);
      const row = await tx.save(ContactConsent, {
        organizationId: ctx.orgId,
        contactId,
        consentType: input.consentType,
        channel: input.channel,
        status: input.status,
        source: input.source,
        capturedAt: input.capturedAt ?? new Date(),
        disclosureText: input.disclosureText ?? null,
        disclosureVersion: input.disclosureVersion ?? null,
        companyName: input.companyName ?? null,
        evidence: input.evidence ?? {},
        recordedById: ctx.userId,
      });
      const all = await tx.find(ContactConsent, { where: { contactId, organizationId: ctx.orgId }, order: { capturedAt: 'DESC' } });
      const summary = summarizeConsent(all);
      await tx.update(Contact, { id: contactId }, { marketingConsent: Object.values(summary).some((s) => s.marketing === 'granted') });
      await this.timeline.record(tx, ctx, {
        type: 'consent',
        subject: `${input.status === 'granted' ? 'Consent granted' : 'Consent revoked'}: ${input.consentType} via ${input.channel}`,
        contactId,
        metadata: { source: input.source },
      });
      await this.audit.log(tx, ctx, `consent.${input.status}`, 'contact', contactId, null, row);
      return row;
    };
    return m ? work(m) : runInTransaction(this.ds, work);
  }

  // ------------------------------------------------------------- duplicates & merge

  async duplicates(ctx: RequestContext, contactId?: string) {
    const params: unknown[] = [ctx.orgId];
    let filter = '';
    if (contactId) {
      params.push(contactId);
      filter = `AND (a.id = $2)`;
    }
    return this.ds.query(
      `SELECT a.id AS contact_id, b.id AS duplicate_id,
              concat(a.first_name, ' ', a.last_name) AS contact_name, concat(b.first_name, ' ', b.last_name) AS duplicate_name,
              a.email AS contact_email, b.email AS duplicate_email, a.primary_phone AS contact_phone, b.primary_phone AS duplicate_phone,
              CASE WHEN a.normalized_email IS NOT NULL AND a.normalized_email = b.normalized_email THEN 'email' ELSE 'phone' END AS matched_on
         FROM contacts a JOIN contacts b ON b.organization_id = a.organization_id AND b.id <> a.id AND b.deleted_at IS NULL
          AND ((a.normalized_email IS NOT NULL AND a.normalized_email = b.normalized_email)
            OR (a.normalized_phone IS NOT NULL AND a.normalized_phone = b.normalized_phone))
        WHERE a.organization_id = $1 AND a.deleted_at IS NULL ${filter} ${contactId ? '' : 'AND a.created_at <= b.created_at'}
        ORDER BY a.created_at LIMIT 200`,
      params,
    );
  }

  /**
   * Controlled merge: the duplicate's leads (with their immutable external IDs), deals, properties,
   * consents, activities, tasks, notes, appointments and attachments move to the primary contact.
   * Blank primary fields are filled from the duplicate. The duplicate is soft-deleted with mergedIntoId.
   */
  async merge(ctx: RequestContext, primaryId: string, duplicateId: string) {
    if (primaryId === duplicateId) throw new BadRequestException('Cannot merge a contact into itself');
    await runInTransaction(this.ds, async (m) => {
      const [primary, dup] = await Promise.all([this.getEntity(ctx, primaryId, m), this.getEntity(ctx, duplicateId, m)]);
      const before = { primary: { ...primary }, duplicate: { ...dup } };
      for (const f of ['email', 'primaryPhone', 'secondaryPhone', 'preferredChannel', 'timezone', 'ownerId'] as const)
        if (!primary[f] && dup[f]) (primary as any)[f] = dup[f];
      if (!primary.secondaryPhone && dup.primaryPhone && dup.primaryPhone !== primary.primaryPhone) primary.secondaryPhone = dup.primaryPhone;
      primary.tags = [...new Set([...primary.tags, ...dup.tags])];
      primary.customFields = { ...dup.customFields, ...primary.customFields };
      primary.doNotContact = primary.doNotContact || dup.doNotContact;
      primary.normalizedEmail = normalizeEmail(primary.email);
      primary.normalizedPhone = normalizePhone(primary.primaryPhone);
      delete (primary as any).owner;
      await m.save(Contact, primary);

      const org = ctx.orgId;
      for (const entity of [Lead, Deal, ContactConsent, ContactMethod, Activity, Task, Note, Appointment, AttributionRecord])
        await m.createQueryBuilder().update(entity).set({ contactId: primaryId } as any).where('organization_id = :org AND contact_id = :dup', { org, dup: duplicateId }).execute();
      await m.query(
        `UPDATE contact_properties cp SET contact_id = $1 WHERE cp.organization_id = $3 AND cp.contact_id = $2
           AND NOT EXISTS (SELECT 1 FROM contact_properties x WHERE x.contact_id = $1 AND x.property_id = cp.property_id)`,
        [primaryId, duplicateId, org],
      );
      await m.delete(ContactProperty, { organizationId: org, contactId: duplicateId });
      await m.update(Attachment, { organizationId: org, entityType: 'contact', entityId: duplicateId }, { entityId: primaryId });
      await m.query(`UPDATE contracts SET contact_id = $1 WHERE organization_id = $3 AND contact_id = $2`, [primaryId, duplicateId, org]);
      await m.query(`UPDATE solar_projects SET contact_id = $1 WHERE organization_id = $3 AND contact_id = $2`, [primaryId, duplicateId, org]);
      await m.update(Contact, { id: duplicateId }, { mergedIntoId: primaryId });
      await m.softDelete(Contact, { id: duplicateId });
      await this.timeline.record(m, ctx, {
        type: 'merge',
        subject: `Merged ${dup.firstName} ${dup.lastName} into this contact`,
        contactId: primaryId,
        metadata: { duplicateId, duplicateSnapshot: before.duplicate },
      });
      await this.audit.log(m, ctx, 'contact.merged', 'contact', primaryId, before, { primaryId, duplicateId });
    });
    return this.get(ctx, primaryId);
  }

  // ------------------------------------------------------------- CSV export

  async exportCsv(ctx: RequestContext, q: ContactListQuery) {
    const all = await this.list(ctx, { ...q, page: 1, pageSize: 10000 } as any);
    const rows = all.data.map((c) => ({
      id: c.id, first_name: c.firstName, last_name: c.lastName, email: c.email, primary_phone: c.primaryPhone, secondary_phone: c.secondaryPhone,
      status: c.status, owner: c.owner?.fullName ?? '', do_not_contact: c.doNotContact, marketing_consent: c.marketingConsent,
      tags: c.tags.join('|'), preferred_channel: c.preferredChannel ?? '', created_at: c.createdAt.toISOString(),
    }));
    await this.audit.log(null, ctx, 'contact.exported', 'contact', null, null, { rows: rows.length });
    return stringify(rows, { header: true });
  }
}

export function summarizeConsent(rows: ContactConsent[]) {
  // rows sorted newest-first; first row per (channel,type) is current
  const out: Record<string, Record<string, 'granted' | 'revoked'>> = {};
  for (const r of rows) {
    out[r.channel] ??= {};
    out[r.channel][r.consentType] ??= r.status;
  }
  return out;
}
