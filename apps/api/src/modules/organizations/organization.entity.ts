import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('organizations')
export class Organization {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() name: string;
  @Index({ unique: true }) @Column() slug: string;
  /** null for top-level orgs; supports platform → organization hierarchy */
  @Column('uuid', { nullable: true }) parentId: string | null;
  @Column({ type: 'varchar', default: 'organization' }) kind: 'platform' | 'organization';
  @Column({ type: 'varchar', default: 'America/New_York' }) timezone: string;
  @Column({ type: 'varchar', default: 'active' }) status: 'active' | 'suspended';
  @Column({ type: 'varchar', default: 'CRM' }) dealReferencePrefix: string;
  /** monotonic counter for human-readable, stable deal references */
  @Column('int', { default: 10000 }) dealSequence: number;
  @Column('jsonb', { default: {} }) branding: Record<string, any>;
  @Column({ type: 'varchar', nullable: true }) domain: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}

@Entity('organization_settings')
export class OrganizationSettings {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index({ unique: true }) @Column('uuid') organizationId: string;
  @OneToOne(() => Organization, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'organization_id' }) organization?: Organization;
  @Column({ type: 'varchar', default: 'first_touch' }) attributionPolicy: 'first_touch' | 'last_touch' | 'manual';
  @Column({ type: 'varchar', default: 'round_robin' }) leadAssignmentStrategy: 'manual' | 'round_robin' | 'territory' | 'team';
  @Column('jsonb', { default: {} }) roundRobinState: Record<string, string>;
  @Column('jsonb', { default: { start: '08:00', end: '21:00' } }) contactWindow: { start: string; end: string };
  @Column('jsonb', { default: {} }) businessHours: Record<string, any>;
  @Column('uuid', { nullable: true }) defaultPipelineId: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
