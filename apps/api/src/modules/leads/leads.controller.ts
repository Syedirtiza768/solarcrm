import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsNumberString, IsObject, IsOptional, IsString, IsUUID, Matches, Max, Min,
  MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { PageQuery } from '@/common/pagination';
import { Ctx, RequestContext } from '@/common/request-context';
import { LeadsService } from './leads.service';
import { AttributionService } from './attribution.service';

class LeadContactDto {
  @IsString() @MinLength(1) firstName: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @ValidateIf((o) => !!o.email) @IsEmail() email?: string | null;
  @IsOptional() @IsString() phone?: string | null;
}
class LeadPropertyDto {
  @IsOptional() @IsString() street?: string | null;
  @IsOptional() @IsString() city?: string | null;
  @IsOptional() @Matches(/^[A-Za-z]{2}$/) state?: string | null;
  @IsOptional() @Matches(/^\d{5}(-\d{4})?$/, { message: 'zip must be 5 digits' }) zip?: string | null;
  @IsOptional() @IsString() utilityProvider?: string | null;
  @IsOptional() @IsNumberString() avgMonthlyBill?: string | null;
  @IsOptional() @IsIn(['owner', 'renter', 'unknown']) ownershipStatus?: any;
}
class LeadConsentDto {
  @IsIn(['marketing', 'transactional', 'telemarketing', 'autodialer', 'call_recording']) consentType: any;
  @IsIn(['sms', 'email', 'phone', 'all']) channel: any;
  @IsOptional() @IsString() disclosureText?: string;
  @IsOptional() @IsString() disclosureVersion?: string;
  @IsOptional() @IsString() companyName?: string;
  @IsOptional() @IsObject() evidence?: Record<string, unknown>;
}
class CreateLeadDto {
  @ValidateNested() @Type(() => LeadContactDto) contact: LeadContactDto;
  @IsOptional() @ValidateNested() @Type(() => LeadPropertyDto) property?: LeadPropertyDto;
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsString() externalId?: string;
  @IsOptional() @IsString() campaign?: string;
  @IsOptional() @IsObject() utm?: Record<string, string>;
  @IsOptional() @IsISO8601() acquiredAt?: string;
  @IsOptional() @IsNumberString() leadCost?: string;
  @IsOptional() @IsString() acquisitionModel?: any;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) score?: number;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LeadConsentDto) consents?: LeadConsentDto[];
}
class UpdateLeadDto {
  @IsOptional() @IsString() campaign?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) score?: number;
  @IsOptional() @IsNumberString() leadCost?: string;
  @IsOptional() @IsString() acquisitionModel?: any;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsObject() utm?: Record<string, string>;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}
class LeadQuery extends PageQuery {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsString() unassigned?: string;
  @IsOptional() @IsString() awaitingContact?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
}
class AssignDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
  @ValidateIf((o) => o.ownerId !== null) @IsUUID() ownerId: string | null;
}
class AutoAssignDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
}
class AttemptDto {
  @IsIn(['no_answer', 'left_voicemail', 'wrong_number', 'contacted', 'sms_sent', 'email_sent']) outcome: any;
  @IsOptional() @IsIn(['phone', 'sms', 'email']) channel?: any;
  @IsOptional() @IsString() notes?: string;
}
class QualifyDto {
  @IsBoolean() qualified: boolean;
  @IsOptional() @IsString() reason?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) score?: number;
}
class StatusDto {
  @IsIn(['nurture', 'unresponsive', 'contacting', 'duplicate']) status: any;
  @IsOptional() @IsString() reason?: string;
}
class ExternalRefDto {
  @IsUUID() providerId: string;
  @IsString() @MinLength(1) externalId: string;
}
class ProviderDto {
  @IsOptional() @Matches(/^[a-z0-9_]+$/) key?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(['lead_vendor', 'ad_platform', 'internal', 'referral_partner', 'other']) type?: any;
  @IsOptional() @IsString() defaultAcquisitionModel?: any;
  @IsOptional() @IsNumberString() defaultLeadCost?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class SourceDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() channel?: any;
  @IsOptional() @IsUUID() providerId?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class ManualAttributionDto {
  @IsUUID() leadId: string;
  @IsString() @MinLength(3) note: string;
}

@ApiTags('leads')
@Controller()
export class LeadsController {
  constructor(private readonly leads: LeadsService, private readonly attribution: AttributionService) {}

  @Get('leads') @RequirePermissions('leads.read')
  list(@Ctx() ctx: RequestContext, @Query() q: LeadQuery) {
    return this.leads.list(ctx, q);
  }

  @Post('leads') @RequirePermissions('leads.write')
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateLeadDto) {
    return this.leads.create(ctx, dto);
  }

  @Post('leads/import') @RequirePermissions('contacts.import')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  import(@Ctx() ctx: RequestContext, @UploadedFile() file: Express.Multer.File, @Query('dryRun') dryRun?: string, @Query('providerKey') providerKey?: string) {
    if (!file) throw new BadRequestException({ code: 'file_required', message: 'Upload a CSV file in the "file" field' });
    return this.leads.importCsv(ctx, file.buffer, { dryRun: dryRun === 'true', defaultProviderKey: providerKey });
  }

  @Post('leads/assign') @RequirePermissions('leads.assign')
  assign(@Ctx() ctx: RequestContext, @Body() dto: AssignDto) {
    return this.leads.assign(ctx, dto.ids, dto.ownerId);
  }

  @Post('leads/auto-assign') @RequirePermissions('leads.assign')
  autoAssign(@Ctx() ctx: RequestContext, @Body() dto: AutoAssignDto) {
    return this.leads.autoAssign(ctx, dto.ids);
  }

  @Get('leads/:id') @RequirePermissions('leads.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.leads.get(ctx, id);
  }

  @Patch('leads/:id') @RequirePermissions('leads.write')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeadDto) {
    return this.leads.update(ctx, id, dto as any);
  }

  @Post('leads/:id/attempts') @RequirePermissions('leads.write')
  attempt(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AttemptDto) {
    return this.leads.logAttempt(ctx, id, dto);
  }

  @Post('leads/:id/qualify') @RequirePermissions('leads.write')
  qualify(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QualifyDto) {
    return this.leads.qualify(ctx, id, dto);
  }

  @Post('leads/:id/status') @RequirePermissions('leads.write')
  status(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.leads.setStatus(ctx, id, dto.status, dto.reason);
  }

  @Post('leads/:id/external-references') @RequirePermissions('leads.write')
  addRef(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExternalRefDto) {
    return this.leads.addExternalReference(ctx, id, dto);
  }

  @Get('lead-providers')
  providers(@Ctx() ctx: RequestContext) {
    return this.leads.providers(ctx);
  }

  @Post('lead-providers') @RequirePermissions('settings.manage')
  createProvider(@Ctx() ctx: RequestContext, @Body() dto: ProviderDto) {
    return this.leads.upsertProvider(ctx, null, dto as any);
  }

  @Patch('lead-providers/:id') @RequirePermissions('settings.manage')
  updateProvider(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProviderDto) {
    return this.leads.upsertProvider(ctx, id, dto as any);
  }

  @Get('lead-sources')
  sources(@Ctx() ctx: RequestContext) {
    return this.leads.sources(ctx);
  }

  @Post('lead-sources') @RequirePermissions('settings.manage')
  createSource(@Ctx() ctx: RequestContext, @Body() dto: SourceDto) {
    return this.leads.upsertSource(ctx, null, dto as any);
  }

  @Patch('lead-sources/:id') @RequirePermissions('settings.manage')
  updateSource(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SourceDto) {
    return this.leads.upsertSource(ctx, id, dto as any);
  }

  @Get('deals/:id/attribution') @RequirePermissions('deals.read')
  attributionFor(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.attribution.forDeal(ctx, id);
  }

  @Put('deals/:id/attribution') @RequirePermissions('deals.write', 'leads.assign')
  setAttribution(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualAttributionDto) {
    return this.attribution.setManual(ctx, id, dto.leadId, dto.note);
  }
}
