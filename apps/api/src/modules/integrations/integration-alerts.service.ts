import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Task } from '@/modules/activities/activity.entities';
import { Deal } from '@/modules/deals/deal.entities';
import { NotificationsService } from '@/modules/notifications/notifications.service';
import { RealtimeService } from '@/modules/notifications/realtime.service';
import { IntegrationEvent } from './integration.entities';

/** Remediation tasks, admin alerts and per-deal integration status. */
@Injectable()
export class IntegrationAlertsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Creates (once) an actionable remediation task + notifies integration admins and the deal owner. */
  async raise(
    manager: EntityManager | null,
    event: Pick<IntegrationEvent, 'id' | 'organizationId' | 'dealId' | 'eventKey' | 'providerKey'>,
    kind: 'validation' | 'delivery' | 'configuration' | 'dead_letter',
    title: string,
    description: string,
  ) {
    const m = manager ?? this.ds.manager;
    const systemKey = `integration_event:${event.id}:${kind}`;
    const existing = await m.findOne(Task, { where: { organizationId: event.organizationId, systemKey, status: 'open' } });
    if (existing) return existing;
    const deal = event.dealId ? await m.findOne(Deal, { where: { id: event.dealId, organizationId: event.organizationId }, withDeleted: true }) : null;
    // validation problems are fixed on the deal by its owner; delivery/config problems by integration admins
    let assigneeId = kind === 'validation' ? deal?.ownerId ?? null : null;
    if (!assigneeId) {
      const [admin] = await m.query(
        `SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN role_permissions rp ON rp.role_id = ur.role_id
          WHERE u.organization_id = $1 AND u.status = 'active' AND rp.permission_key = 'integrations.events.retry'
          ORDER BY u.created_at LIMIT 1`,
        [event.organizationId],
      );
      assigneeId = admin?.id ?? null;
    }
    const task = await m.save(Task, {
      organizationId: event.organizationId,
      title: title.slice(0, 250),
      description,
      type: 'remediation',
      status: 'open',
      priority: kind === 'validation' ? 'high' : 'urgent',
      dueAt: new Date(Date.now() + 24 * 3600_000),
      assigneeId,
      dealId: event.dealId,
      contactId: deal?.contactId ?? null,
      integrationEventId: event.id,
      systemKey,
    });
    const link = event.dealId ? `/opportunities/${event.dealId}` : `/settings/integrations/${event.providerKey}`;
    await this.notifications.notifyPermissionHolders(m, event.organizationId, 'integrations.events.retry', {
      type: `integration.${kind}`,
      title,
      body: description,
      link,
      severity: kind === 'validation' ? 'warning' : 'critical',
      entityType: 'integration_event',
      entityId: event.id,
    });
    if (deal?.ownerId && kind === 'validation')
      await this.notifications.notifyUsers(m, event.organizationId, [deal.ownerId], { type: 'integration.validation', title, body: description, link, severity: 'warning' });
    return task;
  }

  /** Close open remediation tasks for an event once the problem is resolved. */
  async resolve(manager: EntityManager | null, event: Pick<IntegrationEvent, 'id' | 'organizationId'>, kinds: string[]) {
    const m = manager ?? this.ds.manager;
    await m
      .createQueryBuilder()
      .update(Task)
      .set({ status: 'done', completedAt: new Date() })
      .where('organization_id = :org AND integration_event_id = :id AND status = :s AND system_key IN (:...keys)', {
        org: event.organizationId,
        id: event.id,
        s: 'open',
        keys: kinds.map((k) => `integration_event:${event.id}:${k}`),
      })
      .execute();
  }

  /** Summarize a deal's partner submission health for list views. */
  async refreshDealStatus(manager: EntityManager | null, orgId: string, dealId: string | null) {
    if (!dealId) return;
    const m = manager ?? this.ds.manager;
    const rows: Array<{ status: string }> = await m.query(`SELECT status FROM integration_events WHERE organization_id = $1 AND deal_id = $2`, [orgId, dealId]);
    const s = new Set(rows.map((r) => r.status));
    const status = !rows.length
      ? 'none'
      : s.has('blocked')
        ? 'needs_correction'
        : s.has('dead_letter')
          ? 'failed'
          : [...s].some((x) => ['pending', 'retry_scheduled', 'in_flight'].includes(x))
            ? 'pending'
            : 'ok';
    await m.query(`UPDATE deals SET integration_status = $3 WHERE organization_id = $1 AND id = $2 AND integration_status <> $3`, [orgId, dealId, status]);
    this.realtime.publish(orgId, { type: 'deal', dealId, integrationStatus: status });
  }
}
