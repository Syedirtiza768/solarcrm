import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { ReportFilters, ReportingService } from './reporting.service';

class ReportQuery {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() territoryId?: string;
  @IsOptional() @IsIn(['provider', 'source', 'campaign']) groupBy?: 'provider' | 'source' | 'campaign';
}

function filters(q: ReportQuery): ReportFilters {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000);
  return { ...q, from: from.toISOString(), to: to.toISOString() };
}

@ApiTags('reports')
@Controller('reports')
export class ReportingController {
  constructor(private readonly reports: ReportingService) {}

  @Get('dashboard') @RequirePermissions('reports.read')
  dashboard(@Ctx() ctx: RequestContext, @Query() q: ReportQuery) {
    return this.reports.dashboard(ctx, filters(q));
  }

  @Get('trend') @RequirePermissions('reports.read')
  trend(@Ctx() ctx: RequestContext, @Query() q: ReportQuery) {
    return this.reports.trend(ctx, filters(q));
  }

  @Get('lead-sources') @RequirePermissions('reports.read')
  leadSources(@Ctx() ctx: RequestContext, @Query() q: ReportQuery) {
    return this.reports.leadSources(ctx, filters(q), q.groupBy);
  }

  @Get('rep-performance') @RequirePermissions('reports.read')
  reps(@Ctx() ctx: RequestContext, @Query() q: ReportQuery) {
    return this.reports.repPerformance(ctx, filters(q));
  }
}
