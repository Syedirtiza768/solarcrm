import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { Territory } from '@/modules/identity/identity.entities';

@Entity('properties')
@Index(['organizationId', 'zip'])
@Index(['organizationId', 'normalizedAddress'])
export class Property extends TenantEntity {
  @Column({ type: 'varchar', nullable: true }) street: string | null;
  @Column({ type: 'varchar', nullable: true }) unit: string | null;
  @Column({ type: 'varchar', nullable: true }) city: string | null;
  @Column({ type: 'varchar', length: 2, nullable: true }) state: string | null;
  /** Kept as text: leading zeros matter (e.g. 02139). */
  @Column({ type: 'varchar', length: 10, nullable: true }) zip: string | null;
  @Column({ type: 'varchar', nullable: true }) county: string | null;
  @Column({ type: 'varchar', default: 'US' }) country: string;
  @Column({ type: 'varchar', nullable: true }) normalizedAddress: string | null;
  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true }) latitude: string | null;
  @Column({ type: 'numeric', precision: 9, scale: 6, nullable: true }) longitude: string | null;
  @Column({ type: 'varchar', nullable: true }) propertyType: 'single_family' | 'multi_family' | 'townhome' | 'condo' | 'mobile' | 'commercial' | 'other' | null;
  @Column({ type: 'varchar', default: 'unknown' }) ownershipStatus: 'owner' | 'renter' | 'unknown';
  @Column({ type: 'varchar', nullable: true }) utilityProvider: string | null;
  @Column({ type: 'numeric', precision: 10, scale: 2, nullable: true }) avgMonthlyBill: string | null;
  @Column('int', { nullable: true }) annualKwh: number | null;
  @Column({ type: 'varchar', default: 'unknown' }) existingSolar: 'none' | 'existing' | 'unknown';
  @Column({ type: 'varchar', nullable: true }) roofCondition: 'excellent' | 'good' | 'fair' | 'poor' | 'unknown' | null;
  @Column({ type: 'varchar', nullable: true }) roofType: string | null;
  @Column({ type: 'varchar', nullable: true }) shading: 'none' | 'light' | 'moderate' | 'heavy' | 'unknown' | null;
  @Column({ type: 'boolean', nullable: true }) hasHoa: boolean | null;
  @Column({ type: 'varchar', nullable: true }) hoaName: string | null;
  @Column('uuid', { nullable: true }) territoryId: string | null;
  @ManyToOne(() => Territory, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'territory_id' }) territory?: Territory;
  /** Extension point: address validation, satellite imagery, solar potential, utility data */
  @Column('jsonb', { default: {} }) enrichment: Record<string, any>;
  @Column('jsonb', { default: {} }) customFields: Record<string, any>;
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt: Date | null;
}
