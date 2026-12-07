import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity, money } from '@/common/base.entity';
import { User } from '@/modules/identity/identity.entities';
import { Contact } from '@/modules/contacts/contact.entities';
import { Property } from '@/modules/properties/property.entity';

export type AcquisitionModel =
  | 'cost_per_lead' | 'cost_per_qualified_lead' | 'cost_per_appointment' | 'cost_per_completed_appointment'
  | 'cost_per_acquisition' | 'revenue_share' | 'fixed_monthly_fee' | 'referral_commission' | 'organic';

@Entity('lead_providers')
@Index(['organizationId', 'key'], { unique: true })
export class LeadProvider extends TenantEntity {
  /** stable key, e.g. "solcertain", "meta", "google" */
  @Column() key: string;
  @Column() name: string;
  @Column({ type: 'varchar' }) type: 'lead_vendor' | 'ad_platform' | 'internal' | 'referral_partner' | 'other';
  @Column({ type: 'varchar', nullable: true }) integrationProviderKey: string | null;
  @Column({ type: 'varchar', default: 'cost_per_lead' }) defaultAcquisitionModel: AcquisitionModel;
  @Column(money) defaultLeadCost: string | null;
  @Column({ default: true }) isActive: boolean;
}

@Entity('lead_sources')
@Index(['organizationId', 'name'], { unique: true })
export class LeadSource extends TenantEntity {
  @Column() name: string;
  @Column({ type: 'varchar' }) channel:
    | 'partner' | 'paid_social' | 'paid_search' | 'website' | 'landing_page' | 'referral'
    | 'door_to_door' | 'call_center' | 'purchased' | 'manual' | 'csv_import' | 'api' | 'other';
  @Column('uuid', { nullable: true }) providerId: string | null;
  @ManyToOne(() => LeadProvider, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'provider_id' }) provider?: LeadProvider;
  @Column({ default: true }) isActive: boolean;
}

@Entity('leads')
@Index(['organizationId', 'status'])
@Index(['organizationId', 'ownerId'])
@Index(['organizationId', 'acquiredAt'])
export class Lead extends TenantEntity {
  @Column('uuid') contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'contact_id' }) contact?: Contact;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @ManyToOne(() => Property, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'property_id' }) property?: Property;
  @Column('uuid', { nullable: true }) providerId: string | null;
  @ManyToOne(() => LeadProvider, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'provider_id' }) provider?: LeadProvider;
  @Column('uuid', { nullable: true }) sourceId: string | null;
  @ManyToOne(() => LeadSource, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'source_id' }) source?: LeadSource;
  @Column({ type: 'varchar', nullable: true }) campaign: string | null;
  @Column('jsonb', { default: {} }) utm: { source?: string; medium?: string; campaign?: string; term?: string; content?: string };
  @Column({ type: 'timestamptz' }) acquiredAt: Date;
  @Column(money) leadCost: string | null;
  @Column({ type: 'varchar', nullable: true }) acquisitionModel: AcquisitionModel | null;
  @Column('uuid', { nullable: true }) ownerId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'owner_id' }) owner?: User;
  @Column({ type: 'varchar', default: 'new' }) status:
    | 'new' | 'assigned' | 'contacting' | 'contacted' | 'qualified' | 'not_qualified'
    | 'nurture' | 'unresponsive' | 'converted' | 'duplicate';
  @Column('int', { default: 0 }) contactAttempts: number;
  @Column({ type: 'timestamptz', nullable: true }) lastContactAttemptAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) firstContactedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) qualifiedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) convertedAt: Date | null;
  @Column('int', { nullable: true }) score: number | null;
  @Column({ type: 'text', nullable: true }) disqualificationReason: string | null;
  @Column('jsonb', { nullable: true }) consentEvidence: Record<string, any> | null;
  @Column('uuid', { nullable: true }) dealId: string | null;
  /** Possible duplicate of an existing contact detected at intake */
  @Column({ default: false }) possibleDuplicate: boolean;
  /** Sanitized original inbound payload for audit */
  @Column('jsonb', { nullable: true }) rawPayload: Record<string, any> | null;
  @Column('jsonb', { default: {} }) customFields: Record<string, any>;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt: Date | null;
}

/**
 * Original external IDs from lead providers. Immutable: no update path exists.
 * Every provider record is preserved even when several providers supply the same person.
 */
@Entity('external_lead_references')
@Index(['organizationId', 'providerId', 'externalId'], { unique: true })
export class ExternalLeadReference extends TenantEntity {
  @Index() @Column('uuid') leadId: string;
  @ManyToOne(() => Lead, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'lead_id' }) lead?: Lead;
  @Column('uuid') providerId: string;
  @ManyToOne(() => LeadProvider, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'provider_id' }) provider?: LeadProvider;
  @Column() externalId: string;
  @Column({ type: 'timestamptz' }) receivedAt: Date;
  @Column({ type: 'varchar' }) receivedVia: 'inbound_webhook' | 'csv_import' | 'manual' | 'api';
  @Column('uuid', { nullable: true }) recordedById: string | null;
}

@Entity('lead_assignments')
export class LeadAssignment extends TenantEntity {
  @Index() @Column('uuid') leadId: string;
  @ManyToOne(() => Lead, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'lead_id' }) lead?: Lead;
  @Column('uuid', { nullable: true }) assignedToId: string | null;
  @Column('uuid', { nullable: true }) assignedById: string | null;
  @Column({ type: 'varchar' }) method: 'manual' | 'round_robin' | 'territory' | 'team' | 'bulk';
  @Column({ type: 'text', nullable: true }) reason: string | null;
}

/** Which provider gets credit for a lead/deal under the org's attribution policy. */
@Entity('attribution_records')
@Index(['organizationId', 'dealId'])
@Index(['organizationId', 'leadId'])
export class AttributionRecord extends TenantEntity {
  @Column('uuid', { nullable: true }) dealId: string | null;
  @Column('uuid') leadId: string;
  @Column('uuid') contactId: string;
  @Column('uuid', { nullable: true }) providerId: string | null;
  @ManyToOne(() => LeadProvider, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'provider_id' }) provider?: LeadProvider;
  @Column('uuid', { nullable: true }) externalLeadReferenceId: string | null;
  @ManyToOne(() => ExternalLeadReference, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'external_lead_reference_id' }) externalLeadReference?: ExternalLeadReference;
  @Column({ type: 'varchar' }) model: 'first_touch' | 'last_touch' | 'manual';
  @Column({ default: false }) isBillable: boolean;
  @Column({ type: 'numeric', precision: 5, scale: 4, default: 1 }) weight: string;
  @Column('uuid', { nullable: true }) decidedById: string | null;
  @Column({ type: 'text', nullable: true }) note: string | null;
  /** superseded records are kept for history */
  @Column({ type: 'timestamptz', nullable: true }) supersededAt: Date | null;
}
