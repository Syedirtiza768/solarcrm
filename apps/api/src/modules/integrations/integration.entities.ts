import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { Deal } from '@/modules/deals/deal.entities';

/** Global catalogue of provider adapters available in this build. */
@Entity('integration_providers')
export class IntegrationProvider {
  @PrimaryColumn() key: string;
  @Column() name: string;
  @Column({ type: 'varchar' }) category: 'lead_provider' | 'communications' | 'calendar' | 'marketing' | 'solar_design' | 'esignature' | 'payments';
  @Column('jsonb', { default: {} }) capabilities: Record<string, boolean>;
  @Column({ default: true }) isAvailable: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}

export type ConnectionEnvironment = 'mock' | 'sandbox' | 'production';
export type ConnectionStatus = 'active' | 'paused' | 'archived';

@Entity('integration_connections')
@Index('uq_connection_provider_live', ['organizationId', 'providerKey'], { unique: true, where: "status <> 'archived'" })
export class IntegrationConnection extends TenantEntity {
  @Column() providerKey: string;
  @ManyToOne(() => IntegrationProvider, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'provider_key', referencedColumnName: 'key' })
  provider?: IntegrationProvider;
  @Column() name: string;
  /** active = deliver; paused = record events but hold delivery; archived = no new events */
  @Column({ type: 'varchar', default: 'paused' }) status: ConnectionStatus;
  @Column({ type: 'varchar', default: 'mock' }) environment: ConnectionEnvironment;
  @Column({ type: 'varchar', default: 'push' }) deliveryMethod: 'push' | 'pull' | 'push_and_pull';
  /** Custom endpoint for sandbox. Production and mock URLs come from server configuration. */
  @Column({ type: 'varchar', nullable: true }) sandboxEndpointUrl: string | null;
  @Column('jsonb', { default: {} }) settings: Record<string, any>;
  @Column('uuid', { nullable: true }) leadProviderId: string | null;
  @Column({ type: 'timestamptz', nullable: true }) lastSuccessAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastFailureAt: Date | null;
  @Column({ type: 'text', nullable: true }) lastFailureMessage: string | null;
  @Column({ type: 'varchar', default: 'unknown' }) health: 'healthy' | 'degraded' | 'failing' | 'unknown';
  @Column({ type: 'timestamptz', nullable: true }) lastTestedAt: Date | null;
  @Column('jsonb', { nullable: true }) lastTestResult: Record<string, any> | null;
}

@Entity('integration_credentials')
@Index('uq_active_credential', ['connectionId', 'kind', 'environment'], { unique: true, where: 'is_active = true' })
export class IntegrationCredential extends TenantEntity {
  @Column('uuid') connectionId: string;
  @ManyToOne(() => IntegrationConnection, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'connection_id' }) connection?: IntegrationConnection;
  @Column({ type: 'varchar' }) kind: 'api_key' | 'inbound_secret' | 'oauth_token';
  @Column({ type: 'varchar' }) environment: ConnectionEnvironment;
  /** AES-256-GCM ciphertext; never returned by the API */
  @Column({ type: 'text', select: false }) ciphertext: string;
  @Column('int') keyVersion: number;
  @Column({ type: 'varchar', length: 8 }) last4: string;
  @Column({ default: true }) isActive: boolean;
  @Column('uuid', { nullable: true }) createdById: string | null;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
}

export type IntegrationEventStatus =
  | 'blocked' | 'pending' | 'in_flight' | 'retry_scheduled' | 'delivered' | 'dead_letter' | 'voided';

/**
 * One outbound partner event. Identity = (org, connection, subject, event_key); for Solcertain
 * that is (deal_id, stage). The payload is a snapshot, immutable after the first delivery attempt.
 */
@Entity('integration_events')
@Index('uq_integration_event_identity', ['organizationId', 'connectionId', 'subjectType', 'subjectId', 'eventKey'], { unique: true })
@Index(['status', 'nextAttemptAt'])
@Index(['organizationId', 'dealId'])
export class IntegrationEvent extends TenantEntity {
  @Column('uuid') connectionId: string;
  @ManyToOne(() => IntegrationConnection, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'connection_id' }) connection?: IntegrationConnection;
  @Column() providerKey: string;
  @Column({ type: 'varchar' }) subjectType: 'deal';
  @Column('uuid') subjectId: string;
  /** e.g. closed_won | installed | cancelled */
  @Column() eventKey: string;
  @Column('uuid', { nullable: true }) dealId: string | null;
  @ManyToOne(() => Deal, { nullable: true, onDelete: 'RESTRICT' }) @JoinColumn({ name: 'deal_id' }) deal?: Deal;
  /** Per-subject ordering: an event is only sent after all lower sequences are delivered. */
  @Column('int') sequence: number;
  @Column({ type: 'varchar' }) status: IntegrationEventStatus;
  @Column('jsonb', { nullable: true }) payload: Record<string, any> | null;
  @Column({ type: 'varchar', nullable: true }) payloadHash: string | null;
  @Column('jsonb', { default: [] }) validationErrors: Array<{ field: string; message: string }>;
  @Column('uuid', { nullable: true }) sourceOutboxId: string | null;
  @Column('int', { default: 0 }) attemptCount: number;
  @Column({ type: 'timestamptz', nullable: true }) nextAttemptAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lockedUntil: Date | null;
  @Column({ type: 'varchar', nullable: true }) lockedBy: string | null;
  @Column({ type: 'timestamptz', nullable: true }) firstAttemptAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastAttemptAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) deliveredAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) externalEventId: string | null;
  @Column('int', { nullable: true }) lastHttpStatus: number | null;
  @Column({ type: 'text', nullable: true }) lastError: string | null;
  /** Environment the event was delivered to. Mock acknowledgements are never partner confirmations. */
  @Column({ type: 'varchar', nullable: true }) deliveredEnvironment: ConnectionEnvironment | null;
  @Column({ type: 'timestamptz', nullable: true }) alertRaisedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) deadLetteredAt: Date | null;
  @Column('jsonb', { default: {} }) metadata: Record<string, any>;
}

@Entity('integration_delivery_attempts')
export class IntegrationDeliveryAttempt extends TenantEntity {
  @Index() @Column('uuid') eventId: string;
  @ManyToOne(() => IntegrationEvent, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'event_id' }) event?: IntegrationEvent;
  @Column('int') attemptNumber: number;
  @Column({ type: 'varchar' }) environment: ConnectionEnvironment;
  @Column({ type: 'timestamptz' }) startedAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) finishedAt: Date | null;
  @Column('int', { nullable: true }) durationMs: number | null;
  @Column() requestUrl: string;
  /** sanitized (Authorization masked) */
  @Column('jsonb', { default: {} }) requestHeaders: Record<string, string>;
  @Column('jsonb', { nullable: true }) requestBody: Record<string, any> | null;
  @Column('int', { nullable: true }) responseStatus: number | null;
  @Column({ type: 'text', nullable: true }) responseBody: string | null;
  @Column({ type: 'text', nullable: true }) error: string | null;
  @Column({ type: 'varchar' }) outcome: 'success' | 'retryable_failure' | 'permanent_failure' | 'network_error' | 'abandoned' | 'blocked_by_config';
  @Column({ type: 'varchar', nullable: true }) workerId: string | null;
}

@Entity('integration_field_mappings')
@Index(['connectionId', 'direction', 'targetField'], { unique: true })
export class IntegrationFieldMapping extends TenantEntity {
  @Column('uuid') connectionId: string;
  @ManyToOne(() => IntegrationConnection, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'connection_id' }) connection?: IntegrationConnection;
  @Column({ type: 'varchar' }) direction: 'inbound' | 'outbound';
  /** dot path in the source document */
  @Column() sourcePath: string;
  @Column() targetField: string;
  @Column({ type: 'varchar', default: 'none' }) transform: 'none' | 'trim' | 'lower' | 'upper' | 'digits' | 'zip5' | 'phone' | 'number' | 'iso_date' | 'kw_to_w' | 'homeowner' | 'shade';
  @Column({ default: false }) isRequired: boolean;
}

@Entity('integration_inbound_logs')
export class IntegrationInboundLog extends TenantEntity {
  @Index() @Column('uuid') connectionId: string;
  @Column({ type: 'varchar' }) status: 'accepted' | 'duplicate' | 'rejected' | 'unauthorized';
  @Column({ type: 'text', nullable: true }) error: string | null;
  @Column('uuid', { nullable: true }) leadId: string | null;
  @Column({ type: 'varchar', nullable: true }) externalId: string | null;
  @Column('jsonb', { nullable: true }) payload: Record<string, any> | null;
  @Column({ type: 'varchar', nullable: true }) ip: string | null;
}

/** Transactional outbox of internal domain events (lead.created, deal.closed_won, ...). */
@Entity('event_outbox')
@Index(['organizationId', 'eventType', 'occurredAt'])
@Index(['processedAt'])
export class EventOutbox extends TenantEntity {
  @Column() eventType: string;
  @Column() aggregateType: string;
  @Column('uuid') aggregateId: string;
  @Column('jsonb') payload: Record<string, any>;
  @Column({ type: 'timestamptz' }) occurredAt: Date;
  @Column('uuid', { nullable: true }) actorId: string | null;
  @Column({ type: 'varchar' }) actorType: string;
  /** For future asynchronous consumers (workflows, outbound webhooks). */
  @Column({ type: 'timestamptz', nullable: true }) processedAt: Date | null;
}

@Entity('dead_letter_events')
export class DeadLetterEvent extends TenantEntity {
  @Index() @Column('uuid') integrationEventId: string;
  @ManyToOne(() => IntegrationEvent, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'integration_event_id' }) integrationEvent?: IntegrationEvent;
  @Column({ type: 'text' }) reason: string;
  @Column('int') attemptCount: number;
  @Column({ type: 'text', nullable: true }) lastError: string | null;
  @Column({ type: 'timestamptz', nullable: true }) resolvedAt: Date | null;
  @Column('uuid', { nullable: true }) resolvedById: string | null;
  @Column({ type: 'varchar', nullable: true }) resolution: 'replayed' | 'voided' | null;
}

@Entity('idempotency_keys')
@Index(['organizationId', 'key', 'route'], { unique: true })
export class IdempotencyKey extends TenantEntity {
  @Column() key: string;
  @Column() route: string;
  @Column('uuid', { nullable: true }) userId: string | null;
  @Column() requestHash: string;
  @Column('int', { nullable: true }) responseStatus: number | null;
  @Column('jsonb', { nullable: true }) responseBody: unknown;
  @Column({ type: 'timestamptz' }) expiresAt: Date;
}
