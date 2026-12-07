import { Injectable } from '@nestjs/common';
import { EntityManager, IsNull } from 'typeorm';
import { RequestContext } from '@/common/request-context';
import { TimelineService } from '@/modules/activities/timeline.service';
import { Contact } from '@/modules/contacts/contact.entities';
import { DomainEventsService } from '@/modules/integrations/domain-events.service';
import { NotificationsService } from '@/modules/notifications/notifications.service';
import { OrganizationSettings } from '@/modules/organizations/organization.entity';
import { AfterCommit } from '@/common/transaction';
import { Lead, LeadAssignment } from './lead.entities';

type Method = LeadAssignment['method'];

/** Lead distribution: manual, round-robin, territory-based and team-based. */
@Injectable()
export class AssignmentService {
  constructor(
    private readonly timeline: TimelineService,
    private readonly events: DomainEventsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Picks the next representative for a lead according to the org strategy. Returns null when manual. */
  async pickAssignee(m: EntityManager, orgId: string, lead: Pick<Lead, 'propertyId'>): Promise<{ userId: string; method: Method } | null> {
    // lock the settings row so concurrent intakes advance the round-robin cursor consistently
    const settings = await m.findOne(OrganizationSettings, { where: { organizationId: orgId }, lock: { mode: 'pessimistic_write' } });
    if (!settings || settings.leadAssignmentStrategy === 'manual') return null;

    let pool: Array<{ id: string }> = [];
    let key = 'global';
    let method: Method = 'round_robin';
    if (settings.leadAssignmentStrategy === 'territory' || settings.leadAssignmentStrategy === 'team') {
      const [prop] = lead.propertyId
        ? await m.query(`SELECT p.territory_id, t.team_id FROM properties p LEFT JOIN territories t ON t.id = p.territory_id WHERE p.id = $1`, [lead.propertyId])
        : [];
      if (settings.leadAssignmentStrategy === 'territory' && prop?.territory_id) {
        pool = await m.query(`SELECT id FROM users WHERE organization_id = $1 AND status = 'active' AND receives_leads AND territory_id = $2 ORDER BY id`, [orgId, prop.territory_id]);
        key = `territory:${prop.territory_id}`;
        method = 'territory';
      } else if (settings.leadAssignmentStrategy === 'team' && prop?.team_id) {
        pool = await m.query(`SELECT id FROM users WHERE organization_id = $1 AND status = 'active' AND receives_leads AND team_id = $2 ORDER BY id`, [orgId, prop.team_id]);
        key = `team:${prop.team_id}`;
        method = 'team';
      }
    }
    if (!pool.length) {
      pool = await m.query(`SELECT id FROM users WHERE organization_id = $1 AND status = 'active' AND receives_leads ORDER BY id`, [orgId]);
      key = 'global';
      method = 'round_robin';
    }
    if (!pool.length) return null;
    const last = settings.roundRobinState?.[key];
    const idx = last ? pool.findIndex((u) => u.id === last) : -1;
    const next = pool[(idx + 1) % pool.length];
    settings.roundRobinState = { ...settings.roundRobinState, [key]: next.id };
    await m.save(OrganizationSettings, settings);
    return { userId: next.id, method };
  }

  async assign(m: EntityManager, ctx: RequestContext, lead: Lead, userId: string | null, method: Method, afterCommit: AfterCommit, reason?: string) {
    const previous = lead.ownerId;
    if (previous === userId) return lead;
    lead.ownerId = userId;
    if (userId && lead.status === 'new') lead.status = 'assigned';
    await m.update(Lead, { id: lead.id, organizationId: ctx.orgId }, { ownerId: userId, status: lead.status });
    await m.insert(LeadAssignment, { organizationId: ctx.orgId, leadId: lead.id, assignedToId: userId, assignedById: ctx.userId, method, reason: reason ?? null });
    // the contact follows the lead owner unless it already has one
    if (userId) await m.update(Contact, { id: lead.contactId, organizationId: ctx.orgId, ownerId: IsNull() }, { ownerId: userId });
    await this.timeline.record(m, ctx, {
      type: 'assignment',
      subject: userId ? `Lead assigned (${method.replace('_', ' ')})` : 'Lead unassigned',
      contactId: lead.contactId,
      leadId: lead.id,
      metadata: { from: previous, to: userId, method },
    });
    await this.events.publish(m, ctx, { type: 'lead.assigned', aggregateType: 'lead', aggregateId: lead.id, data: { leadId: lead.id, from: previous, to: userId, method } }, afterCommit);
    if (userId && userId !== ctx.userId)
      await this.notifications.notifyUsers(m, ctx.orgId, [userId], { type: 'lead.assigned', title: 'New lead assigned to you', link: `/leads/${lead.id}`, entityType: 'lead', entityId: lead.id });
    return lead;
  }
}
