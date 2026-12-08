import { BadRequestException, Controller, ForbiddenException, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsBooleanString, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, Min } from 'class-validator';
import { DataSource } from 'typeorm';
import { AllowApiKey, RequirePermissions } from '@/common/decorators';
import { zip5 } from '@/common/normalize';
import { Ctx, RequestContext } from '@/common/request-context';
import { isoSeconds } from './solcertain.payload';

class PullQuery {
  @IsOptional() @IsIn(['closed_won', 'installed', 'cancelled']) stage?: 'closed_won' | 'installed' | 'cancelled';
  @IsOptional() @IsISO8601() closed_from?: string;
  @IsOptional() @IsISO8601() closed_to?: string;
  @IsOptional() @IsBooleanString() installed?: string;
  @IsOptional() @IsISO8601() updated_since?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit = 100;
  @IsOptional() @IsString() cursor?: string;
}

/**
 * Read-only pull alternative (docs/05-solcertain-integration.md). Disabled unless the connection's
 * delivery method is 'pull' or 'push_and_pull'. Confirm filters and format with Solcertain before enabling.
 */
@ApiTags('integrations / solcertain pull')
@ApiBearerAuth()
@Controller('integrations/solcertain')
export class SolcertainPullController {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  @Get('deals')
  @AllowApiKey('solcertain.deals.read')
  @RequirePermissions('integrations.read')
  @ApiOperation({ summary: 'List Solcertain-attributed deals that reached Closed Won (incremental, cursor-paginated)' })
  async deals(@Ctx() ctx: RequestContext, @Query() q: PullQuery) {
    const [conn] = await this.ds.query(
      `SELECT id, delivery_method, lead_provider_id FROM integration_connections
        WHERE organization_id = $1 AND provider_key = 'solcertain' AND status <> 'archived' LIMIT 1`,
      [ctx.orgId],
    );
    if (!conn || conn.delivery_method === 'push')
      throw new ForbiddenException({ code: 'pull_disabled', message: 'Pull integration is not enabled for this organization' });

    const params: unknown[] = [ctx.orgId, conn.lead_provider_id];
    const where: string[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.closed_from) add('d.first_closed_won_at >= ?', q.closed_from);
    if (q.closed_to) add('d.first_closed_won_at < ?', q.closed_to);
    if (q.installed === 'true') where.push('sp.installed_at IS NOT NULL');
    if (q.installed === 'false') where.push('sp.installed_at IS NULL');
    if (q.updated_since) add('d.updated_at >= ?', q.updated_since);
    if (q.stage === 'cancelled') where.push('d.cancelled_at IS NOT NULL');
    if (q.stage === 'installed') where.push('sp.installed_at IS NOT NULL AND d.cancelled_at IS NULL');
    if (q.stage === 'closed_won') where.push('sp.installed_at IS NULL AND d.cancelled_at IS NULL');
    if (q.cursor) {
      let cur: { u: string; id: string };
      try {
        cur = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
      } catch {
        throw new BadRequestException({ code: 'invalid_cursor', message: 'Invalid cursor' });
      }
      params.push(cur.u, cur.id);
      where.push(`(d.updated_at, d.id) > ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);
    const rows = await this.ds.query(
      `SELECT d.id, d.reference, d.name AS deal_name, d.first_closed_won_at, d.cancelled_at, d.updated_at, d.updated_at::text AS updated_at_raw, c.first_name, c.last_name, p.zip,
              k.system_size_watts, k.contract_value::text AS contract_value, sp.installed_at, sp.installed_system_watts, elr.external_id
         FROM deals d
         JOIN attribution_records ar ON ar.deal_id = d.id AND ar.is_billable AND ar.superseded_at IS NULL
         JOIN lead_providers lp ON lp.id = ar.provider_id AND (lp.key = 'solcertain' OR lp.id = $2)
         LEFT JOIN external_lead_references elr ON elr.id = ar.external_lead_reference_id
         JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN properties p ON p.id = d.property_id
         LEFT JOIN solar_projects sp ON sp.deal_id = d.id
         LEFT JOIN LATERAL (SELECT system_size_watts, contract_value FROM contracts
                             WHERE deal_id = d.id AND is_primary AND signed_at IS NOT NULL ORDER BY signed_at DESC LIMIT 1) k ON true
        WHERE d.organization_id = $1 AND d.first_closed_won_at IS NOT NULL AND d.deleted_at IS NULL
          ${where.length ? 'AND ' + where.join(' AND ') : ''}
        ORDER BY d.updated_at, d.id
        LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      data: page.map((r: any) => {
        const installedWatts = r.installed_at ? (r.installed_system_watts ?? r.system_size_watts) : null;
        return {
        deal_id: r.reference,
        deal_name: r.deal_name,
        lead_id: r.external_id,
        // Solcertain's reconciliation field names (confirmed Dec 2026)
        solcertain_lead_id: r.external_id,
        stage: r.cancelled_at ? 'cancelled' : r.installed_at ? 'installed' : 'closed_won',
        system_size_watts: r.system_size_watts,
        installed_watts: installedWatts,
        /** Installed watts once installation is confirmed, otherwise the contracted size */
        solcertain_system_watts: installedWatts ?? r.system_size_watts,
        contract_value_usd: r.contract_value == null ? null : Number(r.contract_value),
        closed_at: isoSeconds(new Date(r.first_closed_won_at)),
        installed_at: r.installed_at ? isoSeconds(new Date(r.installed_at)) : null,
        installation_confirmed_at: r.installed_at ? isoSeconds(new Date(r.installed_at)) : null,
        cancelled_at: r.cancelled_at ? isoSeconds(new Date(r.cancelled_at)) : null,
        customer_name: `${r.first_name} ${r.last_name}`.trim(),
        customer_zip: zip5(r.zip),
        updated_at: new Date(r.updated_at).toISOString(),
        };
      }),
      next_cursor: rows.length > q.limit && last ? Buffer.from(JSON.stringify({ u: last.updated_at_raw, id: last.id })).toString('base64url') : null,
    };
  }
}
