import { Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';

/** Generic hierarchy node: business unit → branch/office → department. */
@Entity('org_units')
export class OrgUnit extends TenantEntity {
  @Column() name: string;
  @Column({ type: 'varchar' }) type: 'business_unit' | 'branch' | 'department';
  @Column('uuid', { nullable: true }) parentId: string | null;
  @ManyToOne(() => OrgUnit, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'parent_id' }) parent?: OrgUnit;
}
