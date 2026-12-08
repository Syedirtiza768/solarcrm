import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { Deal } from '@/modules/deals/deal.entities';
import { User } from '@/modules/identity/identity.entities';

export type ProjectSemantic = 'active' | 'installed' | 'pto' | 'completed' | 'cancelled';

@Entity('project_stages')
@Index(['organizationId', 'key'], { unique: true })
export class ProjectStage extends TenantEntity {
  @Column() key: string;
  @Column() name: string;
  @Column('int') position: number;
  @Column({ type: 'varchar', default: '#64748b' }) color: string;
  @Column({ type: 'varchar', default: 'active' }) semantic: ProjectSemantic;
  @Column({ default: false }) isOptional: boolean;
  @Column({ default: true }) isActive: boolean;
}

@Entity('solar_projects')
@Index(['organizationId', 'dealId'], { unique: true })
@Index(['organizationId', 'stageId'])
export class SolarProject extends TenantEntity {
  @Column() reference: string;
  @Column('uuid') dealId: string;
  @ManyToOne(() => Deal, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  @Column('uuid') contactId: string;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @Column('uuid') stageId: string;
  @ManyToOne(() => ProjectStage, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'stage_id' }) stage?: ProjectStage;
  @Column({ type: 'timestamptz' }) stageEnteredAt: Date;
  @Column('uuid', { nullable: true }) coordinatorId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'coordinator_id' }) coordinator?: User;
  @Column({ type: 'boolean', nullable: true }) hoaRequired: boolean | null;
  @Column({ type: 'timestamptz', nullable: true }) siteSurveyAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) installScheduledAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) installedAt: Date | null;
  @Column('uuid', { nullable: true }) installationConfirmedById: string | null;
  /** As-built DC watts confirmed at installation (may differ from the contracted size). Drives per-installed-watt RevShare. */
  @Column('int', { nullable: true }) installedSystemWatts: number | null;
  @Column({ type: 'timestamptz', nullable: true }) ptoAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt: Date | null;
  @Column({ type: 'text', nullable: true }) cancellationReason: string | null;
  @Column({ type: 'text', nullable: true }) notes: string | null;
}

@Entity('project_stage_history')
export class ProjectStageHistory extends TenantEntity {
  @Index() @Column('uuid') projectId: string;
  @ManyToOne(() => SolarProject, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'project_id' }) project?: SolarProject;
  @Column('uuid', { nullable: true }) fromStageId: string | null;
  @Column('uuid') toStageId: string;
  @Column({ type: 'varchar', nullable: true }) fromStageName: string | null;
  @Column() toStageName: string;
  @Column('uuid', { nullable: true }) changedById: string | null;
  @Column({ type: 'timestamptz' }) changedAt: Date;
  @Column({ type: 'text', nullable: true }) note: string | null;
}

@Entity('project_milestones')
export class ProjectMilestone extends TenantEntity {
  @Index() @Column('uuid') projectId: string;
  @ManyToOne(() => SolarProject, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'project_id' }) project?: SolarProject;
  @Column() key: string;
  @Column() name: string;
  @Column({ type: 'timestamptz', nullable: true }) dueAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @Column('uuid', { nullable: true }) completedById: string | null;
}
