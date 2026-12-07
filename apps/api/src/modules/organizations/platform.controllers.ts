import { BadRequestException, Body, Controller, Get, Patch, Post, Query, Sse } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { Observable, interval, map, merge } from 'rxjs';
import { DataSource } from 'typeorm';
import { Public, RequirePermissions } from '@/common/decorators';
import { can, Ctx, RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { NotificationsService } from '@/modules/notifications/notifications.service';
import { RealtimeService } from '@/modules/notifications/realtime.service';
import { Organization, OrganizationSettings } from './organization.entity';

const VERSION = '1.0.0';

class SettingsDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @Matches(/^[A-Z]{2,6}$/) dealReferencePrefix?: string;
  @IsOptional() @IsIn(['first_touch', 'last_touch', 'manual']) attributionPolicy?: any;
  @IsOptional() @IsIn(['manual', 'round_robin', 'territory', 'team']) leadAssignmentStrategy?: any;
  @IsOptional() @IsObject() contactWindow?: { start: string; end: string };
  @IsOptional() @IsObject() branding?: Record<string, unknown>;
}
class AuditQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsUUID() actorId?: string;
}
class MarkReadDto {
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) ids?: string[];
  @IsOptional() @IsBoolean() all?: boolean;
}

@ApiTags('platform')
@Controller()
export class PlatformController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  @Public()
  @Get('health')
  async health() {
    let db = 'ok';
    try {
      await this.ds.query('SELECT 1');
    } catch {
      db = 'down';
    }
    return { status: db === 'ok' ? 'ok' : 'degraded', db, name: 'SolarOS CRM', version: VERSION, time: new Date().toISOString() };
  }

  @Get('organization')
  async org(@Ctx() ctx: RequestContext) {
    const org = await this.ds.getRepository(Organization).findOneByOrFail({ id: ctx.orgId });
    const settings = await this.ds.getRepository(OrganizationSettings).findOneBy({ organizationId: ctx.orgId });
    return { ...org, settings };
  }

  @Patch('organization') @RequirePermissions('settings.manage')
  async updateOrg(@Ctx() ctx: RequestContext, @Body() dto: SettingsDto) {
    const org = await this.ds.getRepository(Organization).findOneByOrFail({ id: ctx.orgId });
    const settings = await this.ds.getRepository(OrganizationSettings).findOneByOrFail({ organizationId: ctx.orgId });
    const before = { org: { ...org }, settings: { ...settings } };
    if (dto.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: dto.timezone });
      } catch {
        throw new BadRequestException('Unknown timezone');
      }
    }
    Object.assign(org, Object.fromEntries(Object.entries({ name: dto.name, timezone: dto.timezone, dealReferencePrefix: dto.dealReferencePrefix, branding: dto.branding }).filter(([, v]) => v !== undefined)));
    Object.assign(settings, Object.fromEntries(Object.entries({ attributionPolicy: dto.attributionPolicy, leadAssignmentStrategy: dto.leadAssignmentStrategy, contactWindow: dto.contactWindow }).filter(([, v]) => v !== undefined)));
    await this.ds.getRepository(Organization).save(org);
    await this.ds.getRepository(OrganizationSettings).save(settings);
    await this.audit.log(null, ctx, 'organization.settings_changed', 'organization', ctx.orgId, before, { org, settings });
    return this.org(ctx);
  }

  @Get('audit-logs') @RequirePermissions('audit.read')
  auditLogs(@Ctx() ctx: RequestContext, @Query() q: AuditQuery) {
    return this.audit.list(ctx, q);
  }

  @Get('notifications')
  async notificationsList(@Ctx() ctx: RequestContext, @Query('unread') unread?: string) {
    const [items, unreadCount] = await Promise.all([this.notifications.list(ctx.orgId, ctx.userId!, unread === 'true'), this.notifications.unreadCount(ctx.orgId, ctx.userId!)]);
    return { items, unreadCount };
  }

  @Post('notifications/read')
  async markRead(@Ctx() ctx: RequestContext, @Body() dto: MarkReadDto) {
    await this.notifications.markRead(ctx.orgId, ctx.userId!, dto.all ? 'all' : dto.ids ?? []);
    return { ok: true };
  }

  /** Server-Sent Events: notifications, integration delivery updates, deal status changes. */
  @Sse('events/stream')
  stream(@Ctx() ctx: RequestContext): Observable<{ data: unknown }> {
    const heartbeat = interval(25_000).pipe(map(() => ({ data: { type: 'heartbeat' } })));
    return merge(this.realtime.stream(ctx.orgId, ctx.userId!), heartbeat);
  }

  /** Global search for the command palette (respects permissions and record scope). */
  @Get('search')
  async search(@Ctx() ctx: RequestContext, @Query('q') q = '') {
    const term = q.trim();
    if (term.length < 2) return { contacts: [], deals: [], leads: [], properties: [] };
    const like = `%${term}%`;
    const scope = (alias: string, params: unknown[]) => {
      if (ctx.dataScope === 'own') return ` AND ${alias}.owner_id = $${params.push(ctx.userId)}`;
      if (ctx.dataScope === 'team' && ctx.teamId) return ` AND (${alias}.owner_id IS NULL OR ${alias}.owner_id IN (SELECT id FROM users WHERE team_id = $${params.push(ctx.teamId)}))`;
      return '';
    };
    const out: Record<string, unknown[]> = { contacts: [], deals: [], leads: [], properties: [] };
    if (can(ctx, 'contacts.read')) {
      const p: unknown[] = [ctx.orgId, like];
      out.contacts = await this.ds.query(
        `SELECT c.id, concat(c.first_name, ' ', c.last_name) AS title, coalesce(c.email, c.primary_phone) AS subtitle FROM contacts c
          WHERE c.organization_id = $1 AND c.deleted_at IS NULL AND ((c.first_name || ' ' || c.last_name) ILIKE $2 OR c.email ILIKE $2 OR c.primary_phone ILIKE $2) ${scope('c', p)}
          ORDER BY c.updated_at DESC LIMIT 6`,
        p,
      );
    }
    if (can(ctx, 'deals.read')) {
      const p: unknown[] = [ctx.orgId, like];
      out.deals = await this.ds.query(
        `SELECT d.id, concat(d.reference, ' · ', d.name) AS title, s.name AS subtitle FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id
          WHERE d.organization_id = $1 AND d.deleted_at IS NULL AND (d.name ILIKE $2 OR d.reference ILIKE $2) ${scope('d', p)}
          ORDER BY d.updated_at DESC LIMIT 6`,
        p,
      );
    }
    if (can(ctx, 'leads.read')) {
      const p: unknown[] = [ctx.orgId, like];
      out.leads = await this.ds.query(
        `SELECT l.id, concat(c.first_name, ' ', c.last_name) AS title, concat(coalesce(lp.name, 'Manual'), ' · ', l.status) AS subtitle
           FROM leads l JOIN contacts c ON c.id = l.contact_id LEFT JOIN lead_providers lp ON lp.id = l.provider_id
          WHERE l.organization_id = $1 AND l.deleted_at IS NULL
            AND ((c.first_name || ' ' || c.last_name) ILIKE $2 OR EXISTS (SELECT 1 FROM external_lead_references r WHERE r.lead_id = l.id AND r.external_id ILIKE $2)) ${scope('l', p)}
          ORDER BY l.acquired_at DESC LIMIT 6`,
        p,
      );
    }
    if (can(ctx, 'properties.read') && ctx.dataScope === 'organization') {
      out.properties = await this.ds.query(
        `SELECT p.id, concat_ws(', ', p.street, p.city) AS title, concat_ws(' ', p.state, p.zip) AS subtitle FROM properties p
          WHERE p.organization_id = $1 AND p.deleted_at IS NULL AND (p.street ILIKE $2 OR p.zip LIKE $2 OR p.city ILIKE $2) ORDER BY p.updated_at DESC LIMIT 5`,
        [ctx.orgId, like],
      );
    }
    return out;
  }
}
