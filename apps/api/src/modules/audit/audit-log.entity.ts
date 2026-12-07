import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Append-only (UPDATE/DELETE blocked by a DB trigger). */
@Entity('audit_logs')
@Index(['organizationId', 'createdAt'])
@Index(['organizationId', 'entityType', 'entityId'])
export class AuditLog {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') organizationId: string;
  @Column('uuid', { nullable: true }) actorId: string | null;
  @Column() actorType: string;
  @Column() action: string;
  @Column() entityType: string;
  @Column({ type: 'varchar', nullable: true }) entityId: string | null;
  @Column('jsonb', { nullable: true }) before: Record<string, any> | null;
  @Column('jsonb', { nullable: true }) after: Record<string, any> | null;
  @Column({ type: 'varchar', nullable: true }) ip: string | null;
  @Column({ type: 'varchar', nullable: true }) userAgent: string | null;
  @Column({ type: 'varchar', nullable: true }) requestId: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
