import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity, money } from '@/common/base.entity';
import { Deal } from '@/modules/deals/deal.entities';
import { LeadProvider } from '@/modules/leads/lead.entities';

/**
 * Commercial terms with a lead provider. Pricing is NOT provided by the Solcertain integration
 * specification, so the default is 'unconfigured' and no liability is computed until configured.
 */
@Entity('partner_agreements')
export class PartnerAgreement extends TenantEntity {
  @Index() @Column('uuid') providerId: string;
  @ManyToOne(() => LeadProvider, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'provider_id' }) provider?: LeadProvider;
  @Column('uuid', { nullable: true }) connectionId: string | null;
  @Column() name: string;
  @Column({ type: 'varchar', default: 'unconfigured' }) pricingModel: 'unconfigured' | 'per_watt' | 'per_installed_watt' | 'percent_of_contract' | 'flat_fee';
  /** per_watt / per_installed_watt: USD per DC watt; percent_of_contract: fraction (0.05 = 5%) */
  @Column({ type: 'numeric', precision: 14, scale: 6, nullable: true }) rate: string | null;
  /** Minimum USD per watt (e.g. Solcertain's $0.10/W floor); the applied rate is max(rate, minRate). */
  @Column({ type: 'numeric', precision: 14, scale: 6, nullable: true }) minRate: string | null;
  /** Eligible system size range in DC watts; systems outside it are not billable. */
  @Column('int', { nullable: true }) eligibleMinWatts: number | null;
  @Column('int', { nullable: true }) eligibleMaxWatts: number | null;
  @Column(money) flatFee: string | null;
  @Column('int', { default: 90 }) clawbackWindowDays: number;
  @Column('date', { nullable: true }) effectiveFrom: string | null;
  @Column('date', { nullable: true }) effectiveTo: string | null;
  @Column({ type: 'text', nullable: true }) notes: string | null;
}

@Entity('revenue_share_records')
@Index(['organizationId', 'dealId', 'providerId'], { unique: true })
export class RevenueShareRecord extends TenantEntity {
  @Column('uuid') dealId: string;
  @ManyToOne(() => Deal, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  @Column('uuid') providerId: string;
  @Column('uuid', { nullable: true }) connectionId: string | null;
  @Column('uuid', { nullable: true }) agreementId: string | null;
  @Column({ type: 'timestamptz' }) closedAt: Date;
  @Column('int', { nullable: true }) systemSizeWatts: number | null;
  @Column(money) contractValue: string | null;
  /** As-built DC watts at installation (per-installed-watt pricing) */
  @Column('int', { nullable: true }) installedWatts: number | null;
  /** When the deal became billable (installation confirmed for per-installed-watt; close otherwise) */
  @Column({ type: 'timestamptz', nullable: true }) billableAt: Date | null;
  @Column({ type: 'numeric', precision: 14, scale: 6, nullable: true }) rateApplied: string | null;
  @Column(money) expectedLiability: string | null;
  @Column({ type: 'varchar', default: 'pricing_unconfigured' }) liabilityStatus:
    | 'pricing_unconfigured' | 'calculated' | 'awaiting_installation' | 'floor_only' | 'out_of_range';
  @Column({ type: 'varchar', default: 'none' }) clawbackStatus: 'none' | 'expected' | 'not_eligible' | 'confirmed' | 'waived';
  @Column(money) expectedClawbackAmount: string | null;
  @Column('uuid', { nullable: true }) closedWonEventId: string | null;
  @Column('uuid', { nullable: true }) installedEventId: string | null;
  @Column('uuid', { nullable: true }) cancelledEventId: string | null;
  /** e.g. contract_amended_after_close, reinstated_after_cancellation */
  @Column('text', { array: true, default: '{}' }) reconciliationFlags: string[];
}

@Entity('reconciliation_records')
@Index(['organizationId', 'revenueShareRecordId'], { unique: true })
export class ReconciliationRecord extends TenantEntity {
  @Column('uuid') revenueShareRecordId: string;
  @ManyToOne(() => RevenueShareRecord, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'revenue_share_record_id' }) revenueShareRecord?: RevenueShareRecord;
  @Column('uuid') dealId: string;
  @Column({ type: 'varchar', nullable: true }) invoiceNumber: string | null;
  @Column(money) invoicedAmount: string | null;
  @Column('date', { nullable: true }) invoicedOn: string | null;
  @Column(money) clawbackAmount: string | null;
  @Column('date', { nullable: true }) clawbackOn: string | null;
  @Column({ type: 'varchar', default: 'unreconciled' }) status: 'unreconciled' | 'matched' | 'discrepancy' | 'disputed' | 'resolved';
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @Column('uuid', { nullable: true }) reconciledById: string | null;
  @Column({ type: 'timestamptz', nullable: true }) reconciledAt: Date | null;
}
