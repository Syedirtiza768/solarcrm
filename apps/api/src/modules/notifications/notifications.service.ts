import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { Notification } from './notification.entity';
import { RealtimeService } from './realtime.service';

@Injectable()
export class NotificationsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly realtime: RealtimeService) {}

  /** Notify every active user in the org holding a permission (e.g. integration admins). */
  async notifyPermissionHolders(
    manager: EntityManager | null,
    orgId: string,
    permission: string,
    n: Pick<Notification, 'type' | 'title'> & Partial<Pick<Notification, 'body' | 'link' | 'severity' | 'entityType' | 'entityId'>>,
  ) {
    const m = manager ?? this.ds.manager;
    const rows: Array<{ id: string }> = await m.query(
      `SELECT DISTINCT u.id FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN role_permissions rp ON rp.role_id = ur.role_id
        WHERE u.organization_id = $1 AND u.status = 'active' AND rp.permission_key = $2`,
      [orgId, permission],
    );
    await this.notifyUsers(m, orgId, rows.map((r) => r.id), n);
  }

  async notifyUsers(
    manager: EntityManager | null,
    orgId: string,
    userIds: string[],
    n: Pick<Notification, 'type' | 'title'> & Partial<Pick<Notification, 'body' | 'link' | 'severity' | 'entityType' | 'entityId'>>,
  ) {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!ids.length) return;
    const m = manager ?? this.ds.manager;
    await m.insert(
      Notification,
      ids.map((userId) => ({ organizationId: orgId, userId, severity: 'info' as const, ...n })),
    );
    this.realtime.publish(orgId, { type: 'notification', userIds: ids, title: n.title });
  }

  list(orgId: string, userId: string, unreadOnly: boolean) {
    return this.ds.getRepository(Notification).find({
      where: { organizationId: orgId, userId, ...(unreadOnly ? { readAt: IsNull() } : {}) },
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  async unreadCount(orgId: string, userId: string) {
    return this.ds.getRepository(Notification).count({ where: { organizationId: orgId, userId, readAt: IsNull() } });
  }

  async markRead(orgId: string, userId: string, ids: string[] | 'all') {
    const repo = this.ds.getRepository(Notification);
    if (ids === 'all') await repo.update({ organizationId: orgId, userId, readAt: IsNull() }, { readAt: new Date() });
    else if (ids.length) await repo.update({ organizationId: orgId, userId, id: In(ids) }, { readAt: new Date() });
  }
}
