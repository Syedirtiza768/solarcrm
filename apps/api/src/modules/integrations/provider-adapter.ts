import { EntityManager } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { IntegrationConnection, IntegrationEvent } from './integration.entities';

export interface DomainEvent {
  type: string;
  aggregateType: string;
  aggregateId: string;
  data: Record<string, unknown>;
  occurredAt?: Date;
}

export interface DeliveryTarget {
  url: string;
  /** set when delivery must not be attempted (missing credentials, production locked, ...) */
  configError?: string;
  /** provider-specific request authentication settings (e.g. bearer vs HMAC signing) */
  auth?: Record<string, any>;
  /** provider-specific body shape; unset means the provider's default */
  payloadFormat?: string;
}

export interface DeliveryResult {
  httpStatus: number | null;
  responseBody: string | null;
  externalEventId: string | null;
  error: string | null;
  durationMs: number;
  /** request as sent, with secrets masked, for the attempt log */
  sanitizedRequest: { url: string; headers: Record<string, string>; body: Record<string, unknown> | null };
  outcome: 'success' | 'retryable_failure' | 'permanent_failure' | 'network_error';
  /** failure that needs an administrator (auth, validation, configuration) */
  needsAdminAttention: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

/**
 * A provider adapter maps internal domain events to provider events (inside the business
 * transaction) and delivers them (in the worker). Adding a new provider = implementing this.
 */
export interface ProviderAdapter {
  readonly key: string;
  /** Called inside the business transaction. Returns ids of integration_events created. */
  onDomainEvent(
    manager: EntityManager,
    ctx: RequestContext,
    connection: IntegrationConnection,
    event: DomainEvent & { outboxId: string },
  ): Promise<string[]>;
  /** Rebuild payload of a never-attempted event (after the user corrected CRM data). */
  revalidate(manager: EntityManager, ctx: RequestContext, connection: IntegrationConnection, event: IntegrationEvent): Promise<IntegrationEvent>;
  /** Create any events a subject should have but does not (e.g. attribution added after close). */
  backfill(manager: EntityManager, ctx: RequestContext, connection: IntegrationConnection, subjectId: string): Promise<string[]>;
  resolveTarget(connection: IntegrationConnection, credential: string | null): DeliveryTarget;
  deliver(event: IntegrationEvent, target: DeliveryTarget, credential: string): Promise<DeliveryResult>;
  testConnection(connection: IntegrationConnection, credential: string | null): Promise<ConnectionTestResult>;
  defaultSettings(): Record<string, unknown>;
  validateSettings(settings: Record<string, unknown>): string[];
}

export const PROVIDER_ADAPTERS = 'PROVIDER_ADAPTERS';
