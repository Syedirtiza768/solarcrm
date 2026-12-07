import { Inject, Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AfterCommit } from '@/common/transaction';
import { RequestContext } from '@/common/request-context';
import { EventOutbox, IntegrationConnection } from './integration.entities';
import { DomainEvent, PROVIDER_ADAPTERS, ProviderAdapter } from './provider-adapter';
import { DeliveryQueue } from './delivery.queue';

/** Internal domain events (see docs/02-architecture.md). */
export const DOMAIN_EVENTS = [
  'lead.created', 'lead.assigned', 'lead.qualified', 'contact.created', 'appointment.scheduled', 'appointment.completed',
  'appointment.no_show', 'deal.created', 'deal.stage_changed', 'deal.closed_won', 'deal.closed_lost', 'deal.cancelled',
  'deal.reopened', 'deal.attribution_changed', 'contract.signed', 'project.created', 'project.installed', 'project.pto_approved',
  'communication.received', 'communication.sent', 'consent.updated',
] as const;

/**
 * Transactional outbox publisher. MUST be called with the business transaction's manager:
 * the domain event row and any partner integration events commit atomically with the change.
 */
@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);

  constructor(
    @Inject(PROVIDER_ADAPTERS) private readonly adapters: ProviderAdapter[],
    private readonly queue: DeliveryQueue,
  ) {}

  adapter(key: string) {
    return this.adapters.find((a) => a.key === key);
  }

  async publish(manager: EntityManager, ctx: RequestContext, event: DomainEvent, afterCommit: AfterCommit): Promise<string[]> {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('DomainEventsService.publish requires an active transaction');
    const occurredAt = event.occurredAt ?? new Date();
    const outbox = await manager.save(EventOutbox, {
      organizationId: ctx.orgId,
      eventType: event.type,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.data,
      occurredAt,
      actorId: ctx.userId ?? ctx.apiKeyId ?? null,
      actorType: ctx.actorType,
      processedAt: null,
    });

    const connections = await manager.find(IntegrationConnection, { where: { organizationId: ctx.orgId } });
    const created: string[] = [];
    for (const conn of connections.filter((c) => c.status !== 'archived')) {
      const adapter = this.adapter(conn.providerKey);
      if (!adapter) continue;
      const ids = await adapter.onDomainEvent(manager, ctx, conn, { ...event, occurredAt, outboxId: outbox.id });
      created.push(...ids);
    }
    if (created.length) afterCommit(() => this.queue.enqueue(ctx.orgId, created));
    return created;
  }
}
