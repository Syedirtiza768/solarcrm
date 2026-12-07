import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { User } from '@/modules/identity/identity.entities';

export type ActivityType =
  | 'note' | 'call' | 'email' | 'sms' | 'meeting' | 'stage_change' | 'assignment' | 'lead_created'
  | 'contract' | 'task' | 'appointment' | 'integration' | 'merge' | 'consent' | 'project' | 'system';

/** Unified, chronological activity timeline across contact / lead / deal / property / project. */
@Entity('activities')
@Index(['organizationId', 'contactId', 'occurredAt'])
@Index(['organizationId', 'dealId', 'occurredAt'])
export class Activity extends TenantEntity {
  @Column({ type: 'varchar' }) type: ActivityType;
  @Column() subject: string;
  @Column({ type: 'text', nullable: true }) body: string | null;
  @Column({ type: 'timestamptz' }) occurredAt: Date;
  @Column('uuid', { nullable: true }) actorId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'actor_id' }) actor?: User;
  @Column('uuid', { nullable: true }) contactId: string | null;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Column('uuid', { nullable: true }) dealId: string | null;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @Column('uuid', { nullable: true }) projectId: string | null;
  @Column('jsonb', { default: {} }) metadata: Record<string, any>;
}

@Entity('notes')
export class Note extends TenantEntity {
  @Column({ type: 'text' }) body: string;
  @Column('uuid', { nullable: true }) authorId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'author_id' }) author?: User;
  @Index() @Column('uuid', { nullable: true }) contactId: string | null;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Index() @Column('uuid', { nullable: true }) dealId: string | null;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @Column('uuid', { nullable: true }) projectId: string | null;
  @Column({ default: false }) pinned: boolean;
}

@Entity('tasks')
@Index(['organizationId', 'assigneeId', 'status'])
export class Task extends TenantEntity {
  @Column() title: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar', default: 'todo' }) type: 'todo' | 'call' | 'follow_up' | 'remediation' | 'appointment_prep' | 'review';
  @Column({ type: 'varchar', default: 'open' }) status: 'open' | 'in_progress' | 'done' | 'cancelled';
  @Column({ type: 'varchar', default: 'normal' }) priority: 'low' | 'normal' | 'high' | 'urgent';
  @Column({ type: 'timestamptz', nullable: true }) dueAt: Date | null;
  @Column('uuid', { nullable: true }) assigneeId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'assignee_id' }) assignee?: User;
  @Column('uuid', { nullable: true }) createdById: string | null;
  @Column('uuid', { nullable: true }) contactId: string | null;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Column('uuid', { nullable: true }) dealId: string | null;
  @Column('uuid', { nullable: true }) projectId: string | null;
  @Column('uuid', { nullable: true }) integrationEventId: string | null;
  /** dedupe key for system-generated tasks (e.g. one remediation task per event) */
  @Index() @Column({ type: 'varchar', nullable: true }) systemKey: string | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
}

@Entity('appointments')
@Index(['organizationId', 'startsAt'])
export class Appointment extends TenantEntity {
  @Column({ type: 'varchar' }) type: 'consultation_in_home' | 'consultation_virtual' | 'site_survey' | 'installation' | 'service';
  @Column({ type: 'varchar', default: 'scheduled' }) status: 'scheduled' | 'confirmed' | 'completed' | 'no_show' | 'cancelled';
  @Column({ type: 'timestamptz' }) startsAt: Date;
  @Column({ type: 'timestamptz' }) endsAt: Date;
  @Column({ type: 'varchar', default: 'America/New_York' }) timezone: string;
  @Column('uuid', { nullable: true }) assignedToId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'assigned_to_id' }) assignedTo?: User;
  @Column('uuid', { nullable: true }) setById: string | null;
  @Index() @Column('uuid', { nullable: true }) contactId: string | null;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Column('uuid', { nullable: true }) dealId: string | null;
  @Column('uuid', { nullable: true }) propertyId: string | null;
  @Column({ type: 'varchar', nullable: true }) location: string | null;
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) cancelledAt: Date | null;
}

@Entity('attachments')
export class Attachment extends TenantEntity {
  @Column({ type: 'varchar' }) entityType: 'contact' | 'lead' | 'deal' | 'property' | 'project' | 'contract';
  @Index() @Column('uuid') entityId: string;
  @Column() fileName: string;
  @Column() contentType: string;
  @Column('int') sizeBytes: number;
  @Column() storageKey: string;
  @Column() checksumSha256: string;
  @Column('uuid', { nullable: true }) uploadedById: string | null;
}

@Entity('tags')
@Index(['organizationId', 'name'], { unique: true })
export class Tag extends TenantEntity {
  @Column() name: string;
  @Column({ type: 'varchar', default: '#64748b' }) color: string;
}

/**
 * Custom field definitions. Values live in each record's `custom_fields` jsonb column and are
 * validated against these definitions (see docs/04-data-model.md for the rationale).
 */
@Entity('custom_field_definitions')
@Index(['organizationId', 'entityType', 'key'], { unique: true })
export class CustomFieldDefinition extends TenantEntity {
  @Column({ type: 'varchar' }) entityType: 'contact' | 'lead' | 'deal' | 'property';
  @Column() key: string;
  @Column() label: string;
  @Column({ type: 'varchar' }) fieldType: 'text' | 'number' | 'date' | 'boolean' | 'select';
  @Column('jsonb', { default: [] }) options: string[];
  @Column({ default: false }) required: boolean;
  @Column('int', { default: 0 }) position: number;
  @Column({ default: true }) isActive: boolean;
}
