import { Column, Entity, Index } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';

@Entity('notifications')
@Index(['organizationId', 'userId', 'readAt'])
export class Notification extends TenantEntity {
  @Column('uuid') userId: string;
  @Column() type: string;
  @Column() title: string;
  @Column({ type: 'text', nullable: true }) body: string | null;
  @Column({ type: 'varchar', nullable: true }) link: string | null;
  @Column({ type: 'varchar', default: 'info' }) severity: 'info' | 'warning' | 'critical';
  @Column({ type: 'varchar', nullable: true }) entityType: string | null;
  @Column('uuid', { nullable: true }) entityId: string | null;
  @Column({ type: 'timestamptz', nullable: true }) readAt: Date | null;
}
