import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager } from 'typeorm';
import { normalizeAddress } from '@/common/normalize';
import { paginated } from '@/common/pagination';
import { RequestContext } from '@/common/request-context';
import { runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { CustomFieldsService } from '@/modules/activities/custom-fields.service';
import { ContactProperty } from '@/modules/contacts/contact.entities';
import { Territory } from '@/modules/identity/identity.entities';
import { Property } from './property.entity';

export type PropertyInput = Partial<Omit<Property, 'id' | 'organizationId' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'normalizedAddress'>>;

const EDITABLE: (keyof PropertyInput)[] = [
  'street', 'unit', 'city', 'state', 'zip', 'county', 'country', 'latitude', 'longitude', 'propertyType', 'ownershipStatus', 'utilityProvider',
  'avgMonthlyBill', 'annualKwh', 'existingSolar', 'roofCondition', 'roofType', 'shading', 'hasHoa', 'hoaName', 'territoryId', 'notes', 'enrichment',
];

@Injectable()
export class PropertiesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly timeline: TimelineService,
    private readonly customFields: CustomFieldsService,
  ) {}

  /** Resolve service territory from ZIP prefix (longest match wins), then state. */
  async resolveTerritory(m: EntityManager, orgId: string, state?: string | null, zip?: string | null) {
    const territories = await m.find(Territory, { where: { organizationId: orgId } });
    let best: { id: string; len: number } | null = null;
    for (const t of territories)
      for (const p of t.zipPrefixes) if (zip && zip.startsWith(p) && (!best || p.length > best.len)) best = { id: t.id, len: p.length };
    if (best) return best.id;
    const byState = territories.find((t) => state && t.states.includes(state.toUpperCase()));
    return byState?.id ?? null;
  }

  private validate(input: PropertyInput) {
    if (input.zip && !/^\d{5}(-\d{4})?$/.test(input.zip)) throw new BadRequestException({ code: 'invalid_zip', message: 'ZIP must be 5 digits (or ZIP+4)' });
    if (input.state && !/^[A-Za-z]{2}$/.test(input.state)) throw new BadRequestException({ code: 'invalid_state', message: 'State must be a 2-letter code' });
  }

  async createInTx(m: EntityManager, ctx: RequestContext, input: PropertyInput & { contactId?: string; relationship?: ContactProperty['relationship'] }) {
    this.validate(input);
    const data: Partial<Property> = { organizationId: ctx.orgId };
    for (const f of EDITABLE) if (input[f] !== undefined) (data as any)[f] = input[f];
    data.state = input.state?.toUpperCase() ?? null;
    data.normalizedAddress = normalizeAddress(input.street, input.zip);
    data.territoryId = input.territoryId ?? (await this.resolveTerritory(m, ctx.orgId, input.state, input.zip));
    if (input.customFields) data.customFields = await this.customFields.validate(ctx, 'property', input.customFields, true);
    const p = await m.save(Property, data);
    if (input.contactId) {
      const hasPrimary = await m.exists(ContactProperty, { where: { contactId: input.contactId, organizationId: ctx.orgId, isPrimary: true } });
      await m.save(ContactProperty, { organizationId: ctx.orgId, contactId: input.contactId, propertyId: p.id, relationship: input.relationship ?? 'owner', isPrimary: !hasPrimary });
      await this.timeline.record(m, ctx, { type: 'system', subject: `Property added: ${[p.street, p.city, p.state, p.zip].filter(Boolean).join(', ')}`, contactId: input.contactId, propertyId: p.id });
    }
    return p;
  }

  async create(ctx: RequestContext, input: PropertyInput & { contactId?: string; relationship?: ContactProperty['relationship'] }) {
    const p = await runInTransaction(this.ds, async (m) => {
      const prop = await this.createInTx(m, ctx, input);
      await this.audit.log(m, ctx, 'property.created', 'property', prop.id, null, prop);
      return prop;
    });
    return this.get(ctx, p.id);
  }

  async list(ctx: RequestContext, q: { page: number; pageSize: number; q?: string; state?: string; territoryId?: string; sort?: string; dir?: 'asc' | 'desc' }) {
    const qb = this.ds
      .getRepository(Property)
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.territory', 't')
      .where('p.organization_id = :org', { org: ctx.orgId });
    if (ctx.dataScope !== 'organization')
      qb.andWhere(
        `EXISTS (SELECT 1 FROM contact_properties cp JOIN contacts c ON c.id = cp.contact_id WHERE cp.property_id = p.id AND (c.owner_id = :me ${
          ctx.dataScope === 'team' && ctx.teamId ? 'OR c.owner_id IS NULL OR c.owner_id IN (SELECT id FROM users WHERE team_id = :team)' : ''
        }))`,
        { me: ctx.userId, team: ctx.teamId },
      );
    if (q.q) {
      const term = `%${q.q}%`;
      qb.andWhere(new Brackets((b) => b.where('p.street ILIKE :t', { t: term }).orWhere('p.city ILIKE :t', { t: term }).orWhere('p.zip LIKE :t', { t: term }).orWhere('p.utility_provider ILIKE :t', { t: term })));
    }
    if (q.state) qb.andWhere('p.state = :st', { st: q.state.toUpperCase() });
    if (q.territoryId) qb.andWhere('p.territory_id = :tid', { tid: q.territoryId });
    const sorts: Record<string, string> = { city: 'p.city', zip: 'p.zip', createdAt: 'p.createdAt', bill: 'p.avgMonthlyBill' };
    qb.orderBy(sorts[q.sort ?? ''] ?? 'p.createdAt', (q.dir ?? 'desc').toUpperCase() as 'ASC' | 'DESC');
    const [rows, total] = await qb.skip((q.page - 1) * q.pageSize).take(q.pageSize).getManyAndCount();
    const ids = rows.map((r) => r.id);
    const owners = ids.length
      ? await this.ds.query(
          `SELECT cp.property_id, json_agg(json_build_object('id', c.id, 'name', concat(c.first_name, ' ', c.last_name), 'relationship', cp.relationship)) AS contacts
             FROM contact_properties cp JOIN contacts c ON c.id = cp.contact_id AND c.deleted_at IS NULL WHERE cp.property_id = ANY($1) GROUP BY cp.property_id`,
          [ids],
        )
      : [];
    const byId = new Map(owners.map((o: any) => [o.property_id, o.contacts]));
    return paginated(rows.map((r) => ({ ...r, contacts: byId.get(r.id) ?? [] })), total, q);
  }

  async getEntity(ctx: RequestContext, id: string, m: EntityManager = this.ds.manager) {
    const p = await m.findOne(Property, { where: { id, organizationId: ctx.orgId }, relations: { territory: true } });
    if (!p) throw new NotFoundException({ code: 'property_not_found', message: 'Property not found' });
    return p;
  }

  async get(ctx: RequestContext, id: string) {
    const p = await this.getEntity(ctx, id);
    const [contacts, deals] = await Promise.all([
      this.ds.query(
        `SELECT c.id, concat(c.first_name, ' ', c.last_name) AS name, c.email, c.primary_phone, cp.relationship, cp.is_primary
           FROM contact_properties cp JOIN contacts c ON c.id = cp.contact_id WHERE cp.property_id = $1 AND cp.organization_id = $2 AND c.deleted_at IS NULL`,
        [id, ctx.orgId],
      ),
      this.ds.query(
        `SELECT d.id, d.reference, d.name, d.status, s.name AS stage_name, s.color AS stage_color FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id
          WHERE d.property_id = $1 AND d.organization_id = $2 AND d.deleted_at IS NULL ORDER BY d.created_at DESC`,
        [id, ctx.orgId],
      ),
    ]);
    return { ...p, contacts, deals };
  }

  async update(ctx: RequestContext, id: string, input: PropertyInput) {
    this.validate(input);
    await runInTransaction(this.ds, async (m) => {
      const p = await this.getEntity(ctx, id, m);
      const before = { ...p };
      for (const f of EDITABLE) if (input[f] !== undefined) (p as any)[f] = input[f];
      if (input.state) p.state = input.state.toUpperCase();
      p.normalizedAddress = normalizeAddress(p.street, p.zip);
      if ((input.zip !== undefined || input.state !== undefined) && input.territoryId === undefined)
        p.territoryId = await this.resolveTerritory(m, ctx.orgId, p.state, p.zip);
      if (input.customFields) p.customFields = await this.customFields.validate(ctx, 'property', { ...p.customFields, ...input.customFields }, false);
      delete (p as any).territory;
      await m.save(Property, p);
      await this.audit.log(m, ctx, 'property.updated', 'property', id, before, p);
    });
    return this.get(ctx, id);
  }

  async link(ctx: RequestContext, propertyId: string, contactId: string, relationship: ContactProperty['relationship']) {
    await this.getEntity(ctx, propertyId);
    const exists = await this.ds.getRepository(ContactProperty).findOne({ where: { contactId, propertyId, organizationId: ctx.orgId } });
    if (exists) return exists;
    return this.ds.getRepository(ContactProperty).save({ organizationId: ctx.orgId, contactId, propertyId, relationship, isPrimary: false });
  }
}
