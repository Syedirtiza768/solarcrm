import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, Min, ValidateIf } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { PageQuery } from '@/common/pagination';
import { Ctx, RequestContext } from '@/common/request-context';
import { ContactsService } from './contacts.service';
import { SavedViewsService } from './saved-views.service';

export class ContactDto {
  @IsOptional() @IsString() firstName?: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsString() primaryPhone?: string | null;
  @IsOptional() @IsString() secondaryPhone?: string | null;
  @IsOptional() @ValidateIf((o) => o.email !== null && o.email !== '') @IsEmail() email?: string | null;
  @IsOptional() @IsIn(['phone', 'sms', 'email', null]) preferredChannel?: 'phone' | 'sms' | 'email' | null;
  @IsOptional() @IsString() preferredLanguage?: string;
  @IsOptional() @IsString() timezone?: string | null;
  @IsOptional() @ValidateIf((o) => o.ownerId !== null) @IsUUID() ownerId?: string | null;
  @IsOptional() @IsIn(['new', 'active', 'customer', 'inactive']) status?: 'new' | 'active' | 'customer' | 'inactive';
  @IsOptional() @IsBoolean() doNotContact?: boolean;
  @IsOptional() @IsString() doNotContactReason?: string | null;
  @IsOptional() @IsObject() communicationPreferences?: Record<string, unknown>;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class ContactQuery extends PageQuery {
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() tag?: string;
  @IsOptional() @IsString() doNotContact?: string;
  @IsOptional() @IsString() unassigned?: string;
  @IsOptional() @IsUUID() providerId?: string;
}

class BulkAssignDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('all', { each: true }) ids: string[];
  @ValidateIf((o) => o.ownerId !== null) @IsUUID() ownerId: string | null;
}

class MergeDto {
  @IsUUID() primaryId: string;
  @IsUUID() duplicateId: string;
}

class ConsentDto {
  @IsIn(['marketing', 'transactional', 'telemarketing', 'autodialer', 'call_recording']) consentType: any;
  @IsIn(['sms', 'email', 'phone', 'all']) channel: any;
  @IsIn(['granted', 'revoked']) status: 'granted' | 'revoked';
  @IsString() source: string;
  @IsOptional() @IsString() disclosureText?: string;
  @IsOptional() @IsString() disclosureVersion?: string;
  @IsOptional() @IsString() companyName?: string;
  @IsOptional() @IsObject() evidence?: Record<string, unknown>;
}

class TimelineQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
}

class SavedViewDto {
  @IsIn(['contacts', 'leads', 'deals', 'properties', 'projects']) entityType: any;
  @IsString() name: string;
  @IsObject() filters: Record<string, unknown>;
  @IsOptional() @IsArray() columns?: string[];
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsBoolean() isShared?: boolean;
}

@ApiTags('contacts')
@Controller('contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get() @RequirePermissions('contacts.read')
  list(@Ctx() ctx: RequestContext, @Query() q: ContactQuery) {
    return this.contacts.list(ctx, q);
  }

  @Get('export.csv') @RequirePermissions('contacts.export')
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="contacts.csv"')
  export(@Ctx() ctx: RequestContext, @Query() q: ContactQuery) {
    return this.contacts.exportCsv(ctx, q);
  }

  @Get('duplicates') @RequirePermissions('contacts.merge')
  duplicates(@Ctx() ctx: RequestContext) {
    return this.contacts.duplicates(ctx);
  }

  @Post() @RequirePermissions('contacts.write')
  create(@Ctx() ctx: RequestContext, @Body() dto: ContactDto) {
    return this.contacts.create(ctx, dto);
  }

  @Post('bulk-assign') @RequirePermissions('contacts.assign')
  bulkAssign(@Ctx() ctx: RequestContext, @Body() dto: BulkAssignDto) {
    return this.contacts.bulkAssign(ctx, dto.ids, dto.ownerId);
  }

  @Post('merge') @RequirePermissions('contacts.merge')
  merge(@Ctx() ctx: RequestContext, @Body() dto: MergeDto) {
    return this.contacts.merge(ctx, dto.primaryId, dto.duplicateId);
  }

  @Get(':id') @RequirePermissions('contacts.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.get(ctx, id);
  }

  @Get(':id/timeline') @RequirePermissions('contacts.read')
  timeline(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: TimelineQuery) {
    return this.contacts.timelineFor(ctx, id, q.page, q.pageSize);
  }

  @Get(':id/duplicates') @RequirePermissions('contacts.read')
  contactDuplicates(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.duplicates(ctx, id);
  }

  @Patch(':id') @RequirePermissions('contacts.write')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContactDto) {
    return this.contacts.update(ctx, id, dto);
  }

  @Delete(':id') @RequirePermissions('contacts.delete')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contacts.remove(ctx, id);
  }

  @Post(':id/consents') @RequirePermissions('consents.write')
  consent(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConsentDto) {
    return this.contacts.recordConsent(ctx, id, dto);
  }
}

@ApiTags('saved views')
@Controller('saved-views')
export class SavedViewsController {
  constructor(private readonly views: SavedViewsService) {}

  @Get()
  list(@Ctx() ctx: RequestContext, @Query('entityType') entityType: string) {
    return this.views.list(ctx, entityType);
  }

  @Post()
  create(@Ctx() ctx: RequestContext, @Body() dto: SavedViewDto) {
    return this.views.create(ctx, dto);
  }

  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.views.remove(ctx, id);
  }
}
