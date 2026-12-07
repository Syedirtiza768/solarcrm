import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsObject, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { PipelinesService } from './pipelines.service';

class StageDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) probability?: number;
  @IsOptional() @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsObject() requirements?: Record<string, unknown>;
}
class NewStageDto extends StageDto {
  @IsString() declare name: string;
}

@ApiTags('pipelines')
@Controller()
export class PipelinesController {
  constructor(private readonly pipelines: PipelinesService) {}

  @Get('pipelines')
  list(@Ctx() ctx: RequestContext) {
    return this.pipelines.list(ctx);
  }

  @Post('pipelines/:id/stages') @RequirePermissions('pipelines.manage')
  createStage(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NewStageDto) {
    return this.pipelines.createStage(ctx, id, dto as any);
  }

  @Patch('pipeline-stages/:id') @RequirePermissions('pipelines.manage')
  updateStage(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StageDto) {
    return this.pipelines.updateStage(ctx, id, dto as any);
  }

  @Get('project-stages')
  projectStages(@Ctx() ctx: RequestContext) {
    return this.pipelines.projectStages(ctx);
  }
}
