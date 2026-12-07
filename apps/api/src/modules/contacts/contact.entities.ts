import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { User } from '@/modules/identity/identity.entities';
import { Property } from '@/modules/properties/property.entity';

@Entity('contacts')
@Index(['organizationId', 'normalizedEmail'])
@Index(['organizationId', 'normalizedPhone'])
@Index(['organizationId', 'ownerId'])
export class Contact extends TenantEntity {
  @Column() firstName: string;
  @Column({ type: 'varchar', default: '' }) lastName: string;
  @Column({ type: 'varchar', nullable: true }) primaryPhone: string | null;
  @Column({ type: 'varchar', nullable: true }) secondaryPhone: string | null;
  @Column({ type: 'varchar', nullable: true }) email: string | null;
  @Column({ type: 'varchar', nullable: true }) normalizedEmail: string | null;
  @Column({ type: 'varchar', nullable: true }) normalizedPhone: string | null;
  @Column({ type: 'varchar', nullable: true }) preferredChannel: 'phone' | 'sms' | 'email' | null;
  @Column({ type: 'varchar', default: 'en' }) preferredLanguage: string;
  @Column({ type: 'varchar', nullable: true }) timezone: string | null;
  @Column('uuid', { nullable: true }) ownerId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'owner_id' }) owner?: User;
  @Column({ type: 'varchar', default: 'new' }) status: 'new' | 'active' | 'customer' | 'inactive';
  @Column({ default: false }) doNotContact: boolean;
  @Column({ type: 'text', nullable: true }) doNotContactReason: string | null;
  /** Summary flag maintained from the consent ledger; the ledger is the source of truth. */
  @Column({ default: false }) marketingConsent: boolean;
  @Column('jsonb', { default: {} }) communicationPreferences: Record<string, any>;
  @Column('text', { array: true, default: '{}' }) tags: string[];
  @Column('jsonb', { default: {} }) customFields: Record<string, any>;
  @Column('uuid', { nullable: true }) mergedIntoId: string | null;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt: Date | null;
}

@Entity('contact_methods')
export class ContactMethod extends TenantEntity {
  @Index() @Column('uuid') contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'contact_id' }) contact?: Contact;
  @Column({ type: 'varchar' }) type: 'phone' | 'email';
  @Column() value: string;
  @Column({ type: 'varchar', nullable: true }) label: string | null;
  @Column({ type: 'timestamptz', nullable: true }) verifiedAt: Date | null;
}

/**
 * Consent ledger: append-only. Current state for (type, channel) = latest row.
 * Purchased leads never imply consent for channels not evidenced here.
 */
@Entity('contact_consents')
@Index(['organizationId', 'contactId', 'channel', 'capturedAt'])
export class ContactConsent extends TenantEntity {
  @Column('uuid') contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'contact_id' }) contact?: Contact;
  @Column({ type: 'varchar' }) consentType: 'marketing' | 'transactional' | 'telemarketing' | 'autodialer' | 'call_recording';
  @Column({ type: 'varchar' }) channel: 'sms' | 'email' | 'phone' | 'all';
  @Column({ type: 'varchar' }) status: 'granted' | 'revoked';
  @Column() source: string;
  @Column({ type: 'timestamptz' }) capturedAt: Date;
  @Column({ type: 'text', nullable: true }) disclosureText: string | null;
  @Column({ type: 'varchar', nullable: true }) disclosureVersion: string | null;
  /** Company the consent was given to (TCPA one-to-one consent) */
  @Column({ type: 'varchar', nullable: true }) companyName: string | null;
  @Column('jsonb', { default: {} }) evidence: Record<string, any>;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Column('uuid', { nullable: true }) recordedById: string | null;
}

@Entity('contact_properties')
@Index(['contactId', 'propertyId'], { unique: true })
export class ContactProperty extends TenantEntity {
  @Column('uuid') contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'contact_id' }) contact?: Contact;
  @Index() @Column('uuid') propertyId: string;
  @ManyToOne(() => Property, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'property_id' }) property?: Property;
  @Column({ type: 'varchar', default: 'owner' }) relationship: 'owner' | 'co_owner' | 'tenant' | 'other';
  @Column({ default: false }) isPrimary: boolean;
}

@Entity('saved_views')
export class SavedView extends TenantEntity {
  @Column({ type: 'varchar' }) entityType: 'contacts' | 'leads' | 'deals' | 'properties' | 'projects';
  @Column() name: string;
  @Column('jsonb', { default: {} }) filters: Record<string, any>;
  @Column('jsonb', { default: [] }) columns: string[];
  @Column({ type: 'varchar', nullable: true }) sort: string | null;
  @Column('uuid') ownerId: string;
  @Column({ default: false }) isShared: boolean;
}
