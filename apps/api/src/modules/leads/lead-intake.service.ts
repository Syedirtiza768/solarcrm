import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { normalizeAddress, normalizeEmail, normalizePhone, zip5 } from '@/common/normalize';
import { RequestContext } from '@/common/request-context';
import { AfterCommit, runInTransaction } from '@/common/transaction';
import { TimelineService } from '@/modules/activities/timeline.service';
import { AuditService } from '@/modules/audit/audit.service';
import { Contact, ContactConsent, ContactProperty } from '@/modules/contacts/contact.entities';
import { ContactsService } from '@/modules/contacts/contacts.service';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { Property } from '@/modules/properties/property.entity';
import { PropertiesService } from '@/modules/properties/properties.service';
import { AssignmentService } from './assignment.service';
import { AcquisitionModel, ExternalLeadReference, Lead, LeadProvider, LeadSource } from './lead.entities';

export interface LeadIntakeInput {
  contact: { firstName: string; lastName?: string; email?: string | null; phone?: string | null; secondaryPhone?: string | null; preferredLanguage?: string; timezone?: string | null };
  property?: {
    street?: string | null; unit?: string | null; city?: string | null; state?: string | null; zip?: string | null; county?: string | null;
    utilityProvider?: string | null; avgMonthlyBill?: string | number | null; ownershipStatus?: 'owner' | 'renter' | 'unknown'; propertyType?: Property['propertyType']; shading?: Property['shading'];
  } | null;
  providerKey?: string | null;
  providerId?: string | null;
  sourceId?: string | null;
  externalId?: string | null;
  campaign?: string | null;
  utm?: Lead['utm'];
  acquiredAt?: Date | string | null;
  leadCost?: string | number | null;
  acquisitionModel?: AcquisitionModel | null;
  ownerId?: string | null;
  score?: number | null;
  notes?: string | null;
  customFields?: Record<string, unknown>;
  /** Evidence-backed consent only. Purchased leads never imply consent for unlisted channels. */
  consents?: Array<{
    consentType: ContactConsent['consentType']; channel: ContactConsent['channel']; disclosureText?: string | null; disclosureVersion?: string | null;
    companyName?: string | null; capturedAt?: Date | string | null; evidence?: Record<string, unknown>;
  }>;
  receivedVia: ExternalLeadReference['receivedVia'];
  rawPayload?: Record<string, unknown> | null;
}

export interface LeadIntakeResult {
  lead: Lead;
  duplicate: boolean;
  contactMatched: boolean;
}

/** Single entry point for new leads: manual entry, CSV import, inbound webhooks and API. */
@Injectable()
export class LeadIntakeService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly contacts: ContactsService,
    private readonly properties: PropertiesService,
    private readonly assignment: AssignmentService,
    private readonly events: DomainEventsService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
  ) {}

  intake(ctx: RequestContext, input: LeadIntakeInput): Promise<LeadIntakeResult> {
    return runInTransaction(this.ds, (m, afterCommit) => this.intakeInTx(m, ctx, input, afterCommit));
  }

  async intakeInTx(m: EntityManager, ctx: RequestContext, input: LeadIntakeInput, afterCommit: AfterCommit): Promise<LeadIntakeResult> {
    const provider = await this.resolveProvider(m, ctx, input);
    const externalId = input.externalId?.trim() || null;
    if (externalId && !provider) throw new BadRequestException({ code: 'provider_required', message: 'An external lead ID requires a lead provider' });

    // Idempotent per (provider, external id): never create a second lead for the same provider record
    if (provider && externalId) {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${ctx.orgId}:${provider.id}:${externalId}`]);
      const ref = await m.findOne(ExternalLeadReference, { where: { organizationId: ctx.orgId, providerId: provider.id, externalId } });
      if (ref) return { lead: await m.findOneByOrFail(Lead, { id: ref.leadId }), duplicate: true, contactMatched: true };
    }

    // Controlled duplicate detection: exact email → link to existing contact; phone-only match → flag for review
    const email = normalizeEmail(input.contact.email);
    const phone = normalizePhone(input.contact.phone);
    let contact: Contact | null = email ? await m.findOne(Contact, { where: { organizationId: ctx.orgId, normalizedEmail: email } }) : null;
    const contactMatched = !!contact;
    let possibleDuplicate = false;
    if (!contact) {
      if (phone) possibleDuplicate = await m.exists(Contact, { where: { organizationId: ctx.orgId, normalizedPhone: phone } });
      contact = await this.contacts.createInTx(m, ctx, {
        firstName: input.contact.firstName,
        lastName: input.contact.lastName ?? '',
        email: input.contact.email ?? null,
        primaryPhone: input.contact.phone ?? null,
        secondaryPhone: input.contact.secondaryPhone ?? null,
        preferredLanguage: input.contact.preferredLanguage ?? 'en',
        timezone: input.contact.timezone ?? null,
        ownerId: null,
      });
      await this.events.publish(m, ctx, { type: 'contact.created', aggregateType: 'contact', aggregateId: contact.id, data: { contactId: contact.id } }, afterCommit);
    }

    // Property: reuse the contact's property at the same address, otherwise create (only if any address data)
    let propertyId: string | null = null;
    const p = input.property;
    if (p && (p.street || p.zip)) {
      const zip = p.zip ? zip5(p.zip) ?? p.zip : null;
      const norm = normalizeAddress(p.street, zip);
      const [existing] = norm
        ? await m.query(
            `SELECT p.id FROM properties p JOIN contact_properties cp ON cp.property_id = p.id
              WHERE cp.contact_id = $1 AND p.normalized_address = $2 AND p.deleted_at IS NULL LIMIT 1`,
            [contact.id, norm],
          )
        : [];
      propertyId =
        existing?.id ??
        (
          await this.properties.createInTx(m, ctx, {
            street: p.street ?? null, unit: p.unit ?? null, city: p.city ?? null, state: p.state ?? null, zip, county: p.county ?? null,
            utilityProvider: p.utilityProvider ?? null, avgMonthlyBill: p.avgMonthlyBill == null ? null : String(p.avgMonthlyBill),
            ownershipStatus: p.ownershipStatus ?? 'unknown', propertyType: p.propertyType ?? null, shading: p.shading ?? null, contactId: contact.id,
          })
        ).id;
    }

    const lead = await m.save(Lead, {
      organizationId: ctx.orgId,
      contactId: contact.id,
      propertyId,
      providerId: provider?.id ?? null,
      sourceId: input.sourceId ?? (await this.defaultSource(m, ctx, provider, input.receivedVia)),
      campaign: input.campaign ?? null,
      utm: input.utm ?? {},
      acquiredAt: input.acquiredAt ? new Date(input.acquiredAt) : new Date(),
      leadCost: input.leadCost == null ? provider?.defaultLeadCost ?? null : String(input.leadCost),
      acquisitionModel: input.acquisitionModel ?? provider?.defaultAcquisitionModel ?? null,
      ownerId: null,
      status: 'new',
      score: input.score ?? null,
      possibleDuplicate,
      consentEvidence: input.consents?.length ? { consents: input.consents } : null,
      rawPayload: input.rawPayload ?? null,
      customFields: input.customFields ?? {},
    });

    if (provider && externalId)
      await m.insert(ExternalLeadReference, {
        organizationId: ctx.orgId, leadId: lead.id, providerId: provider.id, externalId, receivedAt: new Date(), receivedVia: input.receivedVia, recordedById: ctx.userId,
      });

    for (const c of input.consents ?? [])
      await m.insert(ContactConsent, {
        organizationId: ctx.orgId, contactId: contact.id, consentType: c.consentType, channel: c.channel, status: 'granted',
        source: provider ? `lead:${provider.key}` : `lead:${input.receivedVia}`, capturedAt: c.capturedAt ? new Date(c.capturedAt) : lead.acquiredAt,
        disclosureText: c.disclosureText ?? null, disclosureVersion: c.disclosureVersion ?? null, companyName: c.companyName ?? null,
        evidence: (c.evidence ?? {}) as any, leadId: lead.id, recordedById: ctx.userId,
      });

    if (input.notes)
      await this.timeline.record(m, ctx, { type: 'note', subject: 'Lead note', body: input.notes, contactId: contact.id, leadId: lead.id });
    await this.timeline.record(m, ctx, {
      type: 'lead_created',
      subject: `New lead from ${provider?.name ?? 'manual entry'}${externalId ? ` (${externalId})` : ''}`,
      contactId: contact.id,
      leadId: lead.id,
      propertyId,
      metadata: { providerKey: provider?.key, externalId, receivedVia: input.receivedVia, possibleDuplicate },
    });
    await this.events.publish(m, ctx, { type: 'lead.created', aggregateType: 'lead', aggregateId: lead.id, data: { leadId: lead.id, contactId: contact.id, providerKey: provider?.key ?? null } }, afterCommit);

    // Distribution
    if (input.ownerId) {
      const ok = await m.query(`SELECT 1 FROM users WHERE id = $1 AND organization_id = $2 AND status = 'active'`, [input.ownerId, ctx.orgId]);
      if (!ok.length) throw new BadRequestException({ code: 'invalid_owner', message: 'Owner must be an active user in your organization' });
      await this.assignment.assign(m, ctx, lead, input.ownerId, 'manual', afterCommit);
    } else {
      const pick = await this.assignment.pickAssignee(m, ctx.orgId, lead);
      if (pick) await this.assignment.assign(m, ctx, lead, pick.userId, pick.method, afterCommit);
    }
    await this.audit.log(m, ctx, 'lead.created', 'lead', lead.id, null, { providerKey: provider?.key, externalId, receivedVia: input.receivedVia });
    return { lead, duplicate: false, contactMatched };
  }

  private async resolveProvider(m: EntityManager, ctx: RequestContext, input: LeadIntakeInput) {
    if (input.providerId) {
      const p = await m.findOne(LeadProvider, { where: { id: input.providerId, organizationId: ctx.orgId } });
      if (!p) throw new BadRequestException({ code: 'invalid_provider', message: 'Unknown lead provider' });
      return p;
    }
    if (input.providerKey) {
      const p = await m.findOne(LeadProvider, { where: { key: input.providerKey, organizationId: ctx.orgId } });
      if (!p) throw new BadRequestException({ code: 'invalid_provider', message: `Unknown lead provider "${input.providerKey}"` });
      return p;
    }
    return null;
  }

  private async defaultSource(m: EntityManager, ctx: RequestContext, provider: LeadProvider | null, via: LeadIntakeInput['receivedVia']) {
    if (provider) {
      const s = await m.findOne(LeadSource, { where: { organizationId: ctx.orgId, providerId: provider.id } });
      if (s) return s.id;
    }
    const channel = via === 'csv_import' ? 'csv_import' : via === 'inbound_webhook' || via === 'api' ? 'api' : 'manual';
    const s = await m.findOne(LeadSource, { where: { organizationId: ctx.orgId, channel } });
    return s?.id ?? null;
  }
}
