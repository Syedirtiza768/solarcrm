import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Min, ValidateIf } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { IdempotencyInterceptor } from '@/common/idempotency.interceptor';
import { PageQuery } from '@/common/pagination';
import { Ctx, RequestContext } from '@/common/request-context';
import { ProjectsService } from './projects.service';

class ProjectQuery extends PageQuery {
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsUUID() coordinatorId?: string;
  @IsOptional() @IsString() status?: string;
}
class UpdateProjectDto {
  @IsOptional() @ValidateIf((o) => o.coordinatorId !== null) @IsUUID() coordinatorId?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsBoolean() hoaRequired?: boolean | null;
  @IsOptional() @IsISO8601() siteSurveyAt?: string | null;
  @IsOptional() @IsISO8601() installScheduledAt?: string | null;
  @IsOptional() @IsInt() @Min(1) installedSystemWatts?: number;
}
class ProjectTransitionDto {
  @IsUUID() stageId: string;
  @IsOptional() @IsString() note?: string;
}
class InstallDto {
  @IsISO8601() installedAt: string;
  /** As-built DC watts; defaults to the signed contract size */
  @IsOptional() @IsInt() @Min(1) installedSystemWatts?: number;
  @IsOptional() @IsString() note?: string;
}
class MilestoneDto {
  @IsString() name: string;
  @IsOptional() @IsString() key?: string;
  @IsOptional() @IsISO8601() dueAt?: string;
}

@ApiTags('projects')
@Controller()
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get('projects') @RequirePermissions('projects.read')
  list(@Ctx() ctx: RequestContext, @Query() q: ProjectQuery) {
    return this.projects.list(ctx, q);
  }

  @Get('projects/:id') @RequirePermissions('projects.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(ctx, id);
  }

  @Patch('projects/:id') @RequirePermissions('projects.write')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(ctx, id, dto as any);
  }

  @Post('projects/:id/transition') @RequirePermissions('projects.write') @HttpCode(200)
  transition(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProjectTransitionDto) {
    return this.projects.transition(ctx, id, dto);
  }

  @Post('projects/:id/confirm-installation') @RequirePermissions('projects.confirm_installation') @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  confirm(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InstallDto) {
    return this.projects.confirmInstallation(ctx, id, dto);
  }

  @Post('projects/:id/milestones') @RequirePermissions('projects.write')
  milestone(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MilestoneDto) {
    return this.projects.addMilestone(ctx, id, dto);
  }

  @Post('project-milestones/:id/complete') @RequirePermissions('projects.write') @HttpCode(200)
  complete(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.completeMilestone(ctx, id);
  }
}
