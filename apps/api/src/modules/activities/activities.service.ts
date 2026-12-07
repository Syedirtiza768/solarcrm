import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Brackets, DataSource, In } from 'typeorm';
import { paginated } from '@/common/pagination';
import { RequestContext } from '@/common/request-context';
import { runInTransaction } from '@/common/transaction';
import { AuditService } from '@/modules/audit/audit.service';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { NotificationsService } from '@/modules/notifications/notifications.service';
import { Activity, Appointment, Note, Task } from './activity.entities';
import { TimelineService } from './timeline.service';

type Links = { contactId?: string | null; leadId?: string | null; dealId?: string | null; propertyId?: string | null; projectId?: string | null };

@Injectable()
export class ActivitiesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly timeline: TimelineService,
    private readonly events: DomainEventsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** Resolve and validate linked records; derive contactId from the deal/lead when omitted. */
  private async links(ctx: RequestContext, l: Links): Promise<Links> {
    const out = { ...l };
    const check = async (table: string, id?: string | null) => {
      if (!id) return null;
      const [row] = await this.ds.query(`SELECT * FROM ${table} WHERE id = $1 AND organization_id = $2`, [id, ctx.orgId]);
      if (!row) throw new BadRequestException({ code: 'invalid_reference', message: `Unknown ${table.replace(/s$/, '')}` });
      return row;
    };
    const deal = await check('deals', l.dealId);
    const lead = await check('leads', l.leadId);
    await check('contacts', l.contactId);
    await check('properties', l.propertyId);
    const project = await check('solar_projects', l.projectId);
    out.contactId ??= deal?.contact_id ?? lead?.contact_id ?? project?.contact_id ?? null;
    out.dealId ??= project?.deal_id ?? null;
    return out;
  }

  async dealTimeline(ctx: RequestContext, dealId: string, page = 1, pageSize = 50) {
    const [rows, total] = await this.ds.getRepository(Activity).findAndCount({
      where: { dealId, organizationId: ctx.orgId },
      relations: { actor: true },
      order: { occurredAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return paginated(rows.map((a) => ({ ...a, actor: a.actor ? { id: a.actor.id, fullName: `${a.actor.firstName} ${a.actor.lastName}` } : null })), total, { page, pageSize });
  }

  // ---------------------------------------------------------------- notes
  async addNote(ctx: RequestContext, input: Links & { body: string; pinned?: boolean }) {
    const l = await this.links(ctx, input);
    if (!l.contactId && !l.dealId && !l.leadId && !l.propertyId && !l.projectId) throw new BadRequestException('A note must be linked to a record');
    return runInTransaction(this.ds, async (m) => {
      const note = await m.save(Note, { organizationId: ctx.orgId, body: input.body, authorId: ctx.userId, pinned: input.pinned ?? false, contactId: l.contactId ?? null, leadId: l.leadId ?? null, dealId: l.dealId ?? null, propertyId: l.propertyId ?? null, projectId: l.projectId ?? null });
      await this.timeline.record(m, ctx, { type: 'note', subject: 'Note added', body: input.body, ...l, metadata: { noteId: note.id } });
      return note;
    });
  }

  async notes(ctx: RequestContext, l: Links) {
    return this.ds.getRepository(Note).find({
      where: { organizationId: ctx.orgId, ...(l.dealId ? { dealId: l.dealId } : {}), ...(l.contactId ? { contactId: l.contactId } : {}), ...(l.projectId ? { projectId: l.projectId } : {}) },
      relations: { author: true },
      order: { pinned: 'DESC', createdAt: 'DESC' },
      take: 100,
    });
  }

  async updateNote(ctx: RequestContext, id: string, input: { body?: string; pinned?: boolean }) {
    const n = await this.ds.getRepository(Note).findOne({ where: { id, organizationId: ctx.orgId } });
    if (!n) throw new NotFoundException();
    if (input.body !== undefined && n.authorId !== ctx.userId) throw new ConflictException({ code: 'not_author', message: 'Only the author can edit a note' });
    Object.assign(n, { body: input.body ?? n.body, pinned: input.pinned ?? n.pinned });
    return this.ds.getRepository(Note).save(n);
  }

  // ---------------------------------------------------------------- tasks
  async tasks(ctx: RequestContext, q: { page: number; pageSize: number; assigneeId?: string; status?: string; type?: string; dealId?: string; contactId?: string; due?: string; mine?: string; q?: string }) {
    const qb = this.ds
      .getRepository(Task)
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.assignee', 'a')
      .leftJoin('contacts', 'c', 'c.id = t.contact_id')
      .leftJoin('deals', 'd', 'd.id = t.deal_id')
      .addSelect(["concat(c.first_name, ' ', c.last_name) AS contact_name", 'd.reference AS deal_reference'])
      .where('t.organization_id = :org', { org: ctx.orgId });
    if (ctx.dataScope === 'own' || q.mine === 'true') qb.andWhere('(t.assignee_id = :me OR t.created_by_id = :me)', { me: ctx.userId });
    else if (ctx.dataScope === 'team' && ctx.teamId)
      qb.andWhere('(t.assignee_id IS NULL OR t.assignee_id IN (SELECT id FROM users WHERE team_id = :team) OR t.created_by_id = :me)', { team: ctx.teamId, me: ctx.userId });
    if (q.assigneeId) qb.andWhere('t.assignee_id = :aid', { aid: q.assigneeId });
    if (q.status) qb.andWhere('t.status IN (:...st)', { st: q.status.split(',') });
    if (q.type) qb.andWhere('t.type = :type', { type: q.type });
    if (q.dealId) qb.andWhere('t.deal_id = :did', { did: q.dealId });
    if (q.contactId) qb.andWhere('t.contact_id = :cid', { cid: q.contactId });
    if (q.due === 'overdue') qb.andWhere(`t.due_at < now() AND t.status IN ('open','in_progress')`);
    if (q.due === 'today') qb.andWhere(`t.due_at::date = now()::date`);
    if (q.q) qb.andWhere(new Brackets((b) => b.where('t.title ILIKE :t', { t: `%${q.q}%` }).orWhere('d.reference ILIKE :t', { t: `%${q.q}%` })));
    const total = await qb.getCount();
    const { entities, raw } = await qb
      .orderBy(`CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`)
      .addOrderBy('t.due_at', 'ASC', 'NULLS LAST')
      .offset((q.page - 1) * q.pageSize)
      .limit(q.pageSize)
      .getRawAndEntities();
    return paginated(
      entities.map((t, i) => ({
        ...t,
        assignee: t.assignee ? { id: t.assignee.id, fullName: `${t.assignee.firstName} ${t.assignee.lastName}` } : null,
        contactName: raw[i]?.contact_name?.trim() || null,
        dealReference: raw[i]?.deal_reference ?? null,
      })),
      total,
      q,
    );
  }

  async createTask(ctx: RequestContext, input: Links & Pick<Task, 'title'> & Partial<Pick<Task, 'description' | 'type' | 'priority' | 'assigneeId'>> & { dueAt?: string | null }) {
    const l = await this.links(ctx, input);
    if (input.assigneeId) {
      const ok = await this.ds.query(`SELECT 1 FROM users WHERE id = $1 AND organization_id = $2 AND status = 'active'`, [input.assigneeId, ctx.orgId]);
      if (!ok.length) throw new BadRequestException({ code: 'invalid_assignee', message: 'Unknown assignee' });
    }
    return runInTransaction(this.ds, async (m) => {
      const t = await m.save(Task, {
        organizationId: ctx.orgId, title: input.title, description: input.description ?? null, type: input.type ?? 'todo', priority: input.priority ?? 'normal',
        status: 'open', dueAt: input.dueAt ? new Date(input.dueAt) : null, assigneeId: input.assigneeId ?? ctx.userId, createdById: ctx.userId,
        contactId: l.contactId ?? null, leadId: l.leadId ?? null, dealId: l.dealId ?? null, projectId: l.projectId ?? null,
      });
      await this.timeline.record(m, ctx, { type: 'task', subject: `Task created: ${t.title}`, ...l, metadata: { taskId: t.id } });
      if (t.assigneeId && t.assigneeId !== ctx.userId)
        await this.notifications.notifyUsers(m, ctx.orgId, [t.assigneeId], { type: 'task.assigned', title: `Task: ${t.title}`, link: '/tasks', entityType: 'task', entityId: t.id });
      return t;
    });
  }

  async updateTask(ctx: RequestContext, id: string, input: Partial<Pick<Task, 'title' | 'description' | 'priority' | 'assigneeId' | 'status'>> & { dueAt?: string | null }) {
    return runInTransaction(this.ds, async (m) => {
      const t = await m.findOne(Task, { where: { id, organizationId: ctx.orgId } });
      if (!t) throw new NotFoundException();
      if (ctx.dataScope === 'own' && t.assigneeId !== ctx.userId && t.createdById !== ctx.userId) throw new NotFoundException();
      const wasDone = t.status === 'done';
      for (const k of ['title', 'description', 'priority', 'assigneeId', 'status'] as const) if (input[k] !== undefined) (t as any)[k] = input[k];
      if (input.dueAt !== undefined) t.dueAt = input.dueAt ? new Date(input.dueAt) : null;
      if (t.status === 'done' && !wasDone) {
        t.completedAt = new Date();
        await this.timeline.record(m, ctx, { type: 'task', subject: `Task completed: ${t.title}`, contactId: t.contactId, dealId: t.dealId, leadId: t.leadId, projectId: t.projectId });
      }
      return m.save(Task, t);
    });
  }

  // ---------------------------------------------------------------- appointments
  async appointments(ctx: RequestContext, q: { from?: string; to?: string; assignedToId?: string; dealId?: string; contactId?: string; status?: string }) {
    const qb = this.ds
      .getRepository(Appointment)
      .createQueryBuilder('ap')
      .leftJoinAndSelect('ap.assignedTo', 'u')
      .leftJoin('contacts', 'c', 'c.id = ap.contact_id')
      .addSelect(["concat(c.first_name, ' ', c.last_name) AS contact_name"])
      .where('ap.organization_id = :org', { org: ctx.orgId });
    if (ctx.dataScope === 'own') qb.andWhere('(ap.assigned_to_id = :me OR ap.set_by_id = :me)', { me: ctx.userId });
    if (q.from) qb.andWhere('ap.starts_at >= :from', { from: q.from });
    if (q.to) qb.andWhere('ap.starts_at < :to', { to: q.to });
    if (q.assignedToId) qb.andWhere('ap.assigned_to_id = :aid', { aid: q.assignedToId });
    if (q.dealId) qb.andWhere('ap.deal_id = :did', { did: q.dealId });
    if (q.contactId) qb.andWhere('ap.contact_id = :cid', { cid: q.contactId });
    if (q.status) qb.andWhere('ap.status IN (:...st)', { st: q.status.split(',') });
    const { entities, raw } = await qb.orderBy('ap.starts_at', 'ASC').limit(500).getRawAndEntities();
    return entities.map((a, i) => ({ ...a, assignedTo: a.assignedTo ? { id: a.assignedTo.id, fullName: `${a.assignedTo.firstName} ${a.assignedTo.lastName}` } : null, contactName: raw[i]?.contact_name?.trim() || null }));
  }

  async scheduleAppointment(ctx: RequestContext, input: Links & Pick<Appointment, 'type'> & { startsAt: string; endsAt: string; timezone?: string; assignedToId?: string | null; location?: string | null; notes?: string | null }) {
    const l = await this.links(ctx, input);
    if (!l.contactId) throw new BadRequestException({ code: 'contact_required', message: 'An appointment needs a contact, lead or opportunity' });
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (!(endsAt > startsAt)) throw new BadRequestException({ code: 'invalid_time', message: 'End must be after start' });
    const [contact] = await this.ds.query(`SELECT do_not_contact FROM contacts WHERE id = $1`, [l.contactId]);
    if (contact?.do_not_contact) throw new ConflictException({ code: 'do_not_contact', message: 'Contact is marked Do Not Contact' });
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const a = await m.save(Appointment, {
        organizationId: ctx.orgId, type: input.type, status: 'scheduled', startsAt, endsAt, timezone: input.timezone ?? 'America/New_York',
        assignedToId: input.assignedToId ?? ctx.userId, setById: ctx.userId, contactId: l.contactId ?? null, leadId: l.leadId ?? null, dealId: l.dealId ?? null,
        propertyId: l.propertyId ?? null, location: input.location ?? null, notes: input.notes ?? null,
      });
      await this.timeline.record(m, ctx, { type: 'appointment', subject: `Appointment scheduled: ${input.type.replace(/_/g, ' ')}`, ...l, metadata: { appointmentId: a.id, startsAt } });
      await this.events.publish(m, ctx, { type: 'appointment.scheduled', aggregateType: 'appointment', aggregateId: a.id, data: { appointmentId: a.id, dealId: a.dealId } }, afterCommit);
      if (a.assignedToId && a.assignedToId !== ctx.userId)
        await this.notifications.notifyUsers(m, ctx.orgId, [a.assignedToId], { type: 'appointment.assigned', title: 'New appointment assigned', link: a.dealId ? `/opportunities/${a.dealId}` : `/contacts/${a.contactId}` });
      return a;
    });
  }

  async updateAppointment(ctx: RequestContext, id: string, input: { status?: Appointment['status']; startsAt?: string; endsAt?: string; assignedToId?: string; notes?: string }) {
    return runInTransaction(this.ds, async (m, afterCommit) => {
      const a = await m.findOne(Appointment, { where: { id, organizationId: ctx.orgId }, lock: { mode: 'pessimistic_write' } });
      if (!a) throw new NotFoundException();
      const prev = a.status;
      if (input.startsAt) a.startsAt = new Date(input.startsAt);
      if (input.endsAt) a.endsAt = new Date(input.endsAt);
      if (input.assignedToId) a.assignedToId = input.assignedToId;
      if (input.notes !== undefined) a.notes = input.notes;
      if (input.status && input.status !== prev) {
        a.status = input.status;
        if (input.status === 'completed') a.completedAt = new Date();
        if (input.status === 'cancelled') a.cancelledAt = new Date();
      }
      await m.save(Appointment, a);
      if (input.status && input.status !== prev) {
        await this.timeline.record(m, ctx, { type: 'appointment', subject: `Appointment ${input.status.replace('_', '-')}`, contactId: a.contactId, dealId: a.dealId, leadId: a.leadId });
        const evt = input.status === 'completed' ? 'appointment.completed' : input.status === 'no_show' ? 'appointment.no_show' : null;
        if (evt) await this.events.publish(m, ctx, { type: evt, aggregateType: 'appointment', aggregateId: a.id, data: { appointmentId: a.id, dealId: a.dealId } }, afterCommit);
      }
      return a;
    });
  }

  async openTaskCount(ctx: RequestContext) {
    return this.ds.getRepository(Task).count({ where: { organizationId: ctx.orgId, assigneeId: ctx.userId!, status: In(['open', 'in_progress']) } });
  }
}
