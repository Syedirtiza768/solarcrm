import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';

export type StageSemantic =
  | 'open' | 'closed_won' | 'closed_lost' | 'cancelled' | 'nurture' | 'unresponsive' | 'not_qualified' | 'no_show';

export interface StageRequirements {
  requiredFields?: string[];
  requiresSignedContract?: boolean;
  requiresProperty?: boolean;
  requiresAppointment?: boolean;
}

@Entity('pipelines')
export class Pipeline extends TenantEntity {
  @Column() name: string;
  @Column({ type: 'varchar', default: 'sales' }) type: 'sales';
  @Column({ default: false }) isDefault: boolean;
  @Column({ default: true }) isActive: boolean;
  @OneToMany(() => PipelineStage, (s) => s.pipeline) stages?: PipelineStage[];
}

@Entity('pipeline_stages')
@Index(['pipelineId', 'key'], { unique: true })
export class PipelineStage extends TenantEntity {
  @Column('uuid') pipelineId: string;
  @ManyToOne(() => Pipeline, (p) => p.stages, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'pipeline_id' }) pipeline?: Pipeline;
  /** Stable identifier; never derived from the (editable) display name */
  @Column() key: string;
  @Column() name: string;
  @Column({ type: 'varchar', default: '#64748b' }) color: string;
  @Column('int') position: number;
  @Column('int', { default: 0 }) probability: number;
  @Column({ type: 'varchar', default: 'open' }) semantic: StageSemantic;
  /** Alternative outcome (shown separately from the main progression) */
  @Column({ default: false }) isOutcome: boolean;
  @Column({ default: false }) isSystem: boolean;
  @Column('jsonb', { default: {} }) requirements: StageRequirements;
  @Column({ default: true }) isActive: boolean;
}
