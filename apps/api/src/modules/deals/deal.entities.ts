import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne, VersionColumn } from 'typeorm';
import { TenantEntity, money } from '@/common/base.entity';
import { User } from '@/modules/identity/identity.entities';
import { Contact } from '@/modules/contacts/contact.entities';
import { Property } from '@/modules/properties/property.entity';
import { Lead } from '@/modules/leads/lead.entities';
import { Pipeline, PipelineStage, StageSemantic } from '@/modules/pipelines/pipeline.entities';

export type FinancingType = 'cash' | 'loan' | 'lease' | 'ppa' | 'pace' | 'other';

@Entity('deals')
@Index(['organizationId', 'reference'], { unique: true })
@Index(['organizationId', 'stageId'])
@Index(['organizationId', 'ownerId'])
@Index(['organizationId', 'firstClosedWonAt'])
export class Deal extends TenantEntity {
  /** Stable, human-readable internal deal ID sent to partners as deal_id. Immutable. */
  @Column() reference: string;
  @Column() name: string;
  @Column('uuid') contactId: string;
  @ManyToOne(() => Contact, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'contact_id' }) contact?: Contact;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @ManyToOne(() => Property, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'property_id' }) property?: Property;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @ManyToOne(() => Lead, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'lead_id' }) lead?: Lead;
  @Column('uuid') pipelineId: string;
  @ManyToOne(() => Pipeline, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'pipeline_id' }) pipeline?: Pipeline;
  @Column('uuid') stageId: string;
  @ManyToOne(() => PipelineStage, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'stage_id' }) stage?: PipelineStage;
  @Column({ type: 'timestamptz' }) stageEnteredAt: Date;
  @Column({ type: 'varchar', default: 'open' }) status: 'open' | 'won' | 'lost' | 'cancelled';
  @Column('uuid', { nullable: true }) ownerId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'owner_id' }) owner?: User;
  @Column('int', { nullable: true }) estimatedSystemSizeWatts: number | null;
  @Column(money) estimatedValue: string | null;
  @Column({ type: 'varchar', nullable: true }) financingType: FinancingType | null;
  @Column({ type: 'varchar', nullable: true }) financingPartner: string | null;
  @Column({ default: false }) includesBattery: boolean;
  @Column('date', { nullable: true }) expectedCloseDate: string | null;
  @Column('int', { nullable: true }) probabilityOverride: number | null;
  /** Set exactly once — the original Closed Won timestamp. Never overwritten. */
  @Column({ type: 'timestamptz', nullable: true }) firstClosedWonAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastClosedWonAt: Date | null;
  @Column('int', { default: 0 }) closedWonCount: number;
  @Column({ type: 'timestamptz', nullable: true }) closedLostAt: Date | null;
  @Column({ type: 'text', nullable: true }) lossReason: string | null;
  @Column({ type: 'timestamptz', nullable: true }) installedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt: Date | null;
  @Column({ type: 'text', nullable: true }) cancellationReason: string | null;
  /** Partner submission health for list views */
  @Column({ type: 'varchar', default: 'none' }) integrationStatus: 'none' | 'ok' | 'pending' | 'needs_correction' | 'failed';
  @Column('jsonb', { default: {} }) customFields: Record<string, any>;
  @VersionColumn() version: number;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt: Date | null;
}

/** Immutable, append-only (enforced by DB trigger). */
@Entity('deal_stage_history')
@Index(['organizationId', 'dealId', 'changedAt'])
@Index('uq_deal_first_closed_won', ['dealId'], { unique: true, where: 'is_first_closed_won = true' })
export class DealStageHistory extends TenantEntity {
  @Column('uuid') dealId: string;
  @ManyToOne(() => Deal, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  @Column('uuid', { nullable: true }) fromStageId: string | null;
  @Column('uuid') toStageId: string;
  @Column({ type: 'varchar', nullable: true }) fromSemantic: StageSemantic | null;
  @Column({ type: 'varchar' }) toSemantic: StageSemantic;
  @Column({ type: 'varchar', nullable: true }) fromStageName: string | null;
  @Column() toStageName: string;
  @Column('uuid', { nullable: true }) changedById: string | null;
  @Column({ type: 'timestamptz' }) changedAt: Date;
  @Column({ type: 'text', nullable: true }) reason: string | null;
  @Column({ default: false }) isFirstClosedWon: boolean;
  @Column('jsonb', { default: {} }) metadata: Record<string, any>;
}

/** Ownership & credit splits (setter / closer). Kept as history. */
@Entity('deal_owners')
export class DealOwner extends TenantEntity {
  @Index() @Column('uuid') dealId: string;
  @ManyToOne(() => Deal, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  @Column('uuid') userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'user_id' }) user?: User;
  @Column({ type: 'varchar' }) role: 'primary' | 'setter' | 'closer' | 'co_owner';
  @Column({ type: 'numeric', precision: 5, scale: 2, nullable: true }) splitPercent: string | null;
  @Column({ type: 'timestamptz', nullable: true }) removedAt: Date | null;
}

@Entity('contracts')
@Index(['organizationId', 'dealId'])
export class Contract extends TenantEntity {
  @Column('uuid') dealId: string;
  @ManyToOne(() => Deal, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  @Column('uuid') contactId: string;
  @Column({ type: 'varchar', default: 'draft' }) status: 'draft' | 'sent' | 'signed' | 'void' | 'cancelled';
  @Column({ default: true }) isPrimary: boolean;
  @Column({ type: 'timestamptz', nullable: true }) signedAt: Date | null;
  /** Contracted DC system size in watts */
  @Column('int', { nullable: true }) systemSizeWatts: number | null;
  /** Signed contract value before financing fees */
  @Column(money) contractValue: string | null;
  @Column({ type: 'varchar', nullable: true }) financingType: FinancingType | null;
  @Column({ type: 'varchar', nullable: true }) financingPartner: string | null;
  @Column({ default: false }) includesBattery: boolean;
  @Column('int', { nullable: true }) batteryCount: number | null;
  @Column('int', { nullable: true }) panelCount: number | null;
  @Column({ type: 'varchar', nullable: true }) moduleModel: string | null;
  @Column({ type: 'varchar', nullable: true }) inverterModel: string | null;
  @Column('uuid', { nullable: true }) amendmentOfId: string | null;
  @Column({ type: 'timestamptz', nullable: true }) voidedAt: Date | null;
  @Column({ type: 'text', nullable: true }) notes: string | null;
}

@Entity('contract_documents')
export class ContractDocument extends TenantEntity {
  @Index() @Column('uuid') contractId: string;
  @ManyToOne(() => Contract, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'contract_id' }) contract?: Contract;
  @Column('uuid') attachmentId: string;
  @Column({ type: 'varchar', default: 'contract' }) kind: 'contract' | 'amendment' | 'financing' | 'other';
}
