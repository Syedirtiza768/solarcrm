import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { IntegrationsService } from './integrations.service';

class UpdateConnectionDto {
  @IsOptional() @IsIn(['mock', 'sandbox', 'production']) environment?: 'mock' | 'sandbox' | 'production';
  @IsOptional() @IsIn(['push', 'pull', 'push_and_pull']) deliveryMethod?: 'push' | 'pull' | 'push_and_pull';
  @IsOptional() @IsString() sandboxEndpointUrl?: string | null;
  @IsOptional() @IsObject() settings?: Record<string, unknown>;
  @IsOptional() @IsString() name?: string;
}
class EnableDto {
  @IsBoolean() enabled: boolean;
}
class CredentialDto {
  @IsIn(['mock', 'sandbox', 'production']) environment: 'mock' | 'sandbox' | 'production';
  @IsOptional() @IsIn(['api_key', 'inbound_secret']) kind?: 'api_key' | 'inbound_secret';
  @IsOptional() @IsString() secret?: string;
}
class EventsQuery {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() stage?: string;
  @IsOptional() @IsString() dealId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
}
class VoidDto {
  @IsString() reason: string;
}
class MappingRow {
  @IsString() sourcePath: string;
  @IsString() targetField: string;
  @IsIn(['none', 'trim', 'lower', 'upper', 'digits', 'zip5', 'phone', 'number', 'iso_date', 'kw_to_w', 'homeowner', 'shade']) transform: any;
  @IsBoolean() isRequired: boolean;
}
class MappingsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => MappingRow) rows: MappingRow[];
}

@ApiTags('integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly svc: IntegrationsService) {}

  @Get('providers') @RequirePermissions('integrations.read')
  providers() {
    return this.svc.providers();
  }

  @Get('connections') @RequirePermissions('integrations.read')
  connections(@Ctx() ctx: RequestContext) {
    return this.svc.connections(ctx);
  }

  @Post('connections/:providerKey') @RequirePermissions('integrations.manage')
  create(@Ctx() ctx: RequestContext, @Param('providerKey') key: string) {
    return this.svc.ensureConnection(ctx, key);
  }

  @Get('connections/:id') @RequirePermissions('integrations.read')
  overview(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.overview(ctx, id);
  }

  @Patch('connections/:id') @RequirePermissions('integrations.manage')
  update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: UpdateConnectionDto) {
    return this.svc.update(ctx, id, dto);
  }

  @Post('connections/:id/enabled') @RequirePermissions('integrations.manage')
  enable(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: EnableDto) {
    return this.svc.setEnabled(ctx, id, dto.enabled);
  }

  @Put('connections/:id/credentials') @RequirePermissions('integrations.credentials')
  credentials(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: CredentialDto) {
    return this.svc.setCredential(ctx, id, dto);
  }

  @Post('connections/:id/test') @RequirePermissions('integrations.manage')
  test(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.test(ctx, id);
  }

  @Get('connections/:id/events') @RequirePermissions('integrations.read')
  events(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query() q: EventsQuery) {
    return this.svc.listEvents(ctx, id, q);
  }

  @Get('connections/:id/events.csv') @RequirePermissions('integrations.read')
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="integration-events.csv"')
  exportEvents(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.exportEventsCsv(ctx, id);
  }

  @Post('connections/:id/deals/:dealId/sync') @RequirePermissions('integrations.events.retry')
  sync(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('dealId', ParseUUIDPipe) dealId: string) {
    return this.svc.syncDeal(ctx, id, dealId);
  }

  @Get('connections/:id/mappings') @RequirePermissions('integrations.read')
  async mappings(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    const c = await this.svc.connection(ctx, id);
    return this.svc.mappings(ctx, c.id);
  }

  @Put('connections/:id/mappings/inbound') @RequirePermissions('integrations.manage')
  replaceMappings(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() dto: MappingsDto) {
    return this.svc.replaceMappings(ctx, id, 'inbound', dto.rows);
  }

  @Get('connections/:id/inbound-logs') @RequirePermissions('integrations.read')
  inboundLogs(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.svc.inboundLogs(ctx, id);
  }

  @Get('events/:id') @RequirePermissions('integrations.read')
  event(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.eventDetail(ctx, id);
  }

  @Post('events/:id/retry') @RequirePermissions('integrations.events.retry')
  retry(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.retry(ctx, id);
  }

  /** Revalidation is allowed to whoever can edit the deal (they fixed the data). */
  @Post('events/:id/revalidate') @RequirePermissions('deals.write')
  revalidate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.revalidate(ctx, id);
  }

  @Post('events/:id/void') @RequirePermissions('integrations.events.retry', 'integrations.manage')
  void(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto) {
    return this.svc.voidEvent(ctx, id, dto.reason);
  }

  @Get('deals/:dealId/events') @RequirePermissions('deals.read')
  dealEvents(@Ctx() ctx: RequestContext, @Param('dealId', ParseUUIDPipe) dealId: string) {
    return this.svc.dealEvents(ctx, dealId);
  }
}
