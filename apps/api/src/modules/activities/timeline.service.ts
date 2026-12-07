import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { Activity, ActivityType } from './activity.entities';

export interface TimelineEntry {
  type: ActivityType;
  subject: string;
  body?: string | null;
  occurredAt?: Date;
  contactId?: string | null;
  leadId?: string | null;
  dealId?: string | null;
  propertyId?: string | null;
  projectId?: string | null;
  metadata?: Record<string, unknown>;
}

/** Records timeline activities inside the caller's transaction. */
@Injectable()
export class TimelineService {
  async record(manager: EntityManager, ctx: RequestContext, e: TimelineEntry) {
    await manager.insert(Activity, {
      organizationId: ctx.orgId,
      actorId: ctx.userId,
      type: e.type,
      subject: e.subject.slice(0, 250),
      body: e.body ?? null,
      occurredAt: e.occurredAt ?? new Date(),
      contactId: e.contactId ?? null,
      leadId: e.leadId ?? null,
      dealId: e.dealId ?? null,
      propertyId: e.propertyId ?? null,
      projectId: e.projectId ?? null,
      metadata: (e.metadata ?? {}) as any,
    });
  }
}
