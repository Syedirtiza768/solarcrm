import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { redact } from '@/common/logger';
import { AuditLog } from './audit-log.entity';

@Injectable()
export class AuditService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Write an audit row. Pass the transaction manager so the audit commits with the change. */
  async log(
    manager: EntityManager | null,
    ctx: RequestContext,
    action: string,
    entityType: string,
    entityId: string | null,
    before?: object | null,
    after?: object | null,
  ) {
    const m = manager ?? this.ds.manager;
    await m.insert(AuditLog, {
      organizationId: ctx.orgId,
      actorId: ctx.userId ?? ctx.apiKeyId ?? null,
      actorType: ctx.actorType,
      action,
      entityType,
      entityId,
      before: before ? (redact(JSON.parse(JSON.stringify(before))) as any) : null,
      after: after ? (redact(JSON.parse(JSON.stringify(after))) as any) : null,
      ip: ctx.ip ?? null,
      userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      requestId: ctx.requestId ?? null,
    });
  }

  async list(ctx: RequestContext, q: { page: number; pageSize: number; entityType?: string; entityId?: string; action?: string; actorId?: string }) {
    const qb = this.ds
      .getRepository(AuditLog)
      .createQueryBuilder('a')
      .leftJoin('users', 'u', 'u.id = a.actor_id')
      .addSelect(["concat(u.first_name, ' ', u.last_name) AS actor_name"])
      .where('a.organization_id = :org', { org: ctx.orgId });
    if (q.entityType) qb.andWhere('a.entity_type = :et', { et: q.entityType });
    if (q.entityId) qb.andWhere('a.entity_id = :eid', { eid: q.entityId });
    if (q.action) qb.andWhere('a.action ILIKE :ac', { ac: `%${q.action}%` });
    if (q.actorId) qb.andWhere('a.actor_id = :aid', { aid: q.actorId });
    const total = await qb.getCount();
    const { entities, raw } = await qb
      .orderBy('a.created_at', 'DESC')
      .offset((q.page - 1) * q.pageSize)
      .limit(q.pageSize)
      .getRawAndEntities();
    return {
      data: entities.map((e, i) => ({ ...e, actorName: raw[i]?.actor_name?.trim() || null })),
      meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) },
    };
  }
}
