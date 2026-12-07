import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import { Public, RequirePermissions } from '@/common/decorators';
import { PageQuery } from '@/common/pagination';
import { can, Ctx, RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { Attachment } from './activity.entities';
import { ActivitiesService } from './activities.service';
import { CustomFieldsService } from './custom-fields.service';
import { StorageService } from './storage.service';

class LinksDto {
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() dealId?: string;
  @IsOptional() @IsUUID() propertyId?: string;
  @IsOptional() @IsUUID() projectId?: string;
}
class NoteDto extends LinksDto {
  @IsString() @MinLength(1) body: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
}
class NoteUpdateDto {
  @IsOptional() @IsString() body?: string;
  @IsOptional() @IsBoolean() pinned?: boolean;
}
class TaskDto extends LinksDto {
  @IsString() @MinLength(1) title: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(['todo', 'call', 'follow_up', 'remediation', 'appointment_prep', 'review']) type?: any;
  @IsOptional() @IsIn(['low', 'normal', 'high', 'urgent']) priority?: any;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsISO8601() dueAt?: string;
}
class TaskUpdateDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(['low', 'normal', 'high', 'urgent']) priority?: any;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsIn(['open', 'in_progress', 'done', 'cancelled']) status?: any;
  @IsOptional() @IsISO8601() dueAt?: string | null;
}
class TaskQuery extends PageQuery {
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsUUID() dealId?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsIn(['overdue', 'today']) due?: string;
  @IsOptional() @IsString() mine?: string;
}
class AppointmentDto extends LinksDto {
  @IsIn(['consultation_in_home', 'consultation_virtual', 'site_survey', 'installation', 'service']) type: any;
  @IsISO8601() startsAt: string;
  @IsISO8601() endsAt: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @IsString() location?: string;
  @IsOptional() @IsString() notes?: string;
}
class AppointmentUpdateDto {
  @IsOptional() @IsIn(['scheduled', 'confirmed', 'completed', 'no_show', 'cancelled']) status?: any;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @IsString() notes?: string;
}
class AppointmentQuery {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @IsUUID() dealId?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsString() status?: string;
}
class TimelineQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize = 50;
}
class CustomFieldDto {
  @IsOptional() @IsIn(['contact', 'lead', 'deal', 'property']) entityType?: any;
  @IsOptional() @IsString() key?: string;
  @IsOptional() @IsString() label?: string;
  @IsOptional() @IsIn(['text', 'number', 'date', 'boolean', 'select']) fieldType?: any;
  @IsOptional() @IsArray() @IsString({ each: true }) options?: string[];
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsInt() position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

const ALLOWED_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'text/csv', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];
const ENTITY_PERM: Record<string, string> = { contact: 'contacts.write', lead: 'leads.write', deal: 'deals.write', property: 'properties.write', project: 'projects.write', contract: 'contracts.write' };
const ENTITY_TABLE: Record<string, string> = { contact: 'contacts', lead: 'leads', deal: 'deals', property: 'properties', project: 'solar_projects', contract: 'contracts' };

@ApiTags('activities')
@Controller()
export class ActivitiesController {
  constructor(
    private readonly svc: ActivitiesService,
    private readonly customFields: CustomFieldsService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  @Get('deals/:id/timeline') @RequirePermissions('deals.read')
  dealTimeline(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: TimelineQuery) {
    return this.svc.dealTimeline(ctx, id, q.page, q.pageSize);
  }

  @Get('notes')
  notes(@Ctx() ctx: RequestContext, @Query() q: LinksDto) {
    return this.svc.notes(ctx, q);
  }

  @Post('notes')
  addNote(@Ctx() ctx: RequestContext, @Body() dto: NoteDto) {
    if (!can(ctx, 'contacts.write') && !can(ctx, 'deals.write') && !can(ctx, 'projects.write')) throw new ForbiddenException();
    return this.svc.addNote(ctx, dto);
  }

  @Patch('notes/:id')
  updateNote(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteUpdateDto) {
    return this.svc.updateNote(ctx, id, dto);
  }

  @Get('tasks') @RequirePermissions('tasks.read')
  tasks(@Ctx() ctx: RequestContext, @Query() q: TaskQuery) {
    return this.svc.tasks(ctx, q);
  }

  @Post('tasks') @RequirePermissions('tasks.write')
  createTask(@Ctx() ctx: RequestContext, @Body() dto: TaskDto) {
    return this.svc.createTask(ctx, dto);
  }

  @Patch('tasks/:id') @RequirePermissions('tasks.write')
  updateTask(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskUpdateDto) {
    return this.svc.updateTask(ctx, id, dto);
  }

  @Get('appointments') @RequirePermissions('appointments.read')
  appointments(@Ctx() ctx: RequestContext, @Query() q: AppointmentQuery) {
    return this.svc.appointments(ctx, q);
  }

  @Post('appointments') @RequirePermissions('appointments.write')
  schedule(@Ctx() ctx: RequestContext, @Body() dto: AppointmentDto) {
    return this.svc.scheduleAppointment(ctx, dto);
  }

  @Patch('appointments/:id') @RequirePermissions('appointments.write')
  updateAppointment(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AppointmentUpdateDto) {
    return this.svc.updateAppointment(ctx, id, dto);
  }

  @Get('custom-fields')
  listFields(@Ctx() ctx: RequestContext, @Query('entityType') entityType?: any) {
    return this.customFields.list(ctx, entityType);
  }

  @Post('custom-fields') @RequirePermissions('custom_fields.manage')
  createField(@Ctx() ctx: RequestContext, @Body() dto: CustomFieldDto) {
    return this.customFields.upsert(ctx, null, dto);
  }

  @Patch('custom-fields/:id') @RequirePermissions('custom_fields.manage')
  updateField(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomFieldDto) {
    return this.customFields.upsert(ctx, id, dto);
  }

  // ---------------------------------------------------------------- attachments
  @Post('attachments/:entityType/:entityId')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  async upload(@Ctx() ctx: RequestContext, @Param('entityType') entityType: string, @Param('entityId', ParseUUIDPipe) entityId: string, @UploadedFile() file: Express.Multer.File) {
    if (!ENTITY_PERM[entityType]) throw new BadRequestException('Unsupported entity type');
    if (!can(ctx, ENTITY_PERM[entityType])) throw new ForbiddenException();
    if (!file) throw new BadRequestException({ code: 'file_required', message: 'Upload a file in the "file" field' });
    if (!ALLOWED_TYPES.includes(file.mimetype)) throw new BadRequestException({ code: 'file_type', message: 'File type not allowed' });
    const [row] = await this.ds.query(`SELECT 1 FROM ${ENTITY_TABLE[entityType]} WHERE id = $1 AND organization_id = $2`, [entityId, ctx.orgId]);
    if (!row) throw new NotFoundException();
    const { key, checksum } = await this.storage.put(ctx.orgId, file.originalname, file.mimetype, file.buffer);
    const a = await this.ds.getRepository(Attachment).save({
      organizationId: ctx.orgId, entityType: entityType as any, entityId, fileName: file.originalname.slice(0, 200), contentType: file.mimetype, sizeBytes: file.size, storageKey: key, checksumSha256: checksum, uploadedById: ctx.userId,
    });
    await this.audit.log(null, ctx, 'attachment.uploaded', entityType, entityId, null, { fileName: a.fileName, size: a.sizeBytes });
    return a;
  }

  // must be registered before attachments/:entityType/:entityId (route order matters)
  @Get('attachments/:id/url')
  async url(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    const a = await this.ds.getRepository(Attachment).findOne({ where: { id, organizationId: ctx.orgId } });
    if (!a) throw new NotFoundException();
    return { url: await this.storage.signedUrl(ctx.orgId, a.storageKey, a.fileName), expiresInSeconds: 300 };
  }

  @Get('attachments/:entityType/:entityId')
  list(@Ctx() ctx: RequestContext, @Param('entityType') entityType: string, @Param('entityId', ParseUUIDPipe) entityId: string) {
    return this.ds.getRepository(Attachment).find({ where: { organizationId: ctx.orgId, entityType: entityType as any, entityId }, order: { createdAt: 'DESC' } });
  }

  @Public()
  @Get('files/download')
  async download(@Query('key') key: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    if (!key || !this.storage.verifyLocal(key, Number(exp), sig)) throw new ForbiddenException({ code: 'invalid_signature', message: 'Link expired or invalid' });
    const a = await this.ds.getRepository(Attachment).findOne({ where: { storageKey: key } });
    if (!a) throw new NotFoundException();
    res.setHeader('Content-Type', a.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${a.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(await this.storage.readLocal(key));
  }
}
