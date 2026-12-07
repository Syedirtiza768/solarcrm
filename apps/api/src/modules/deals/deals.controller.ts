import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNumberString, IsObject, IsOptional, IsString, IsUUID, Max, Min, MinLength, ValidateIf } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { IdempotencyInterceptor } from '@/common/idempotency.interceptor';
import { PageQuery } from '@/common/pagination';
import { Ctx, RequestContext } from '@/common/request-context';
import { DealsService } from './deals.service';

const FINANCING = ['cash', 'loan', 'lease', 'ppa', 'pace', 'other'];

class DealDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @ValidateIf((o) => o.propertyId !== null) @IsUUID() propertyId?: string | null;
  @IsOptional() @ValidateIf((o) => o.ownerId !== null) @IsUUID() ownerId?: string | null;
  @IsOptional() @IsUUID() pipelineId?: string;
  @IsOptional() @IsString() stageKey?: string;
  @IsOptional() @ValidateIf((o) => o.estimatedSystemSizeWatts !== null) @IsInt() @Min(1) estimatedSystemSizeWatts?: number | null;
  @IsOptional() @ValidateIf((o) => o.estimatedValue !== null) @IsNumberString() estimatedValue?: string | null;
  @IsOptional() @IsIn([...FINANCING, null]) financingType?: any;
  @IsOptional() @IsString() financingPartner?: string | null;
  @IsOptional() @IsBoolean() includesBattery?: boolean;
  @IsOptional() @IsString() expectedCloseDate?: string | null;
  @IsOptional() @ValidateIf((o) => o.probabilityOverride !== null) @IsInt() @Min(0) @Max(100) probabilityOverride?: number | null;
  @IsOptional() @IsString() lossReason?: string | null;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class DealQuery extends PageQuery {
  @IsOptional() @IsUUID() pipelineId?: string;
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @IsString() integrationStatus?: string;
  @IsOptional() @IsISO8601() closedFrom?: string;
  @IsOptional() @IsISO8601() closedTo?: string;
}

class TransitionDto {
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsString() stageKey?: string;
  @IsOptional() @IsString() reason?: string;
  @IsOptional() @IsISO8601() closedAt?: string;
  @IsOptional() @IsISO8601() cancelledAt?: string;
}
class CloseWonDto {
  @IsOptional() @IsISO8601() closedAt?: string;
}
class CancelDto {
  @IsString() @MinLength(3) reason: string;
  @IsOptional() @IsISO8601() cancelledAt?: string;
}
class ContractDto {
  @IsOptional() @ValidateIf((o) => o.systemSizeWatts !== null) @IsInt() @Min(1) systemSizeWatts?: number | null;
  @IsOptional() @ValidateIf((o) => o.contractValue !== null) @IsNumberString() contractValue?: string | null;
  @IsOptional() @IsIn([...FINANCING, null]) financingType?: any;
  @IsOptional() @IsString() financingPartner?: string | null;
  @IsOptional() @IsBoolean() includesBattery?: boolean;
  @IsOptional() @IsInt() @Min(0) batteryCount?: number | null;
  @IsOptional() @IsInt() @Min(0) panelCount?: number | null;
  @IsOptional() @IsString() moduleModel?: string | null;
  @IsOptional() @IsString() inverterModel?: string | null;
  @IsOptional() @IsString() notes?: string | null;
}
class SignDto {
  @IsOptional() @IsISO8601() signedAt?: string;
}
class VoidDto {
  @IsString() @MinLength(3) reason: string;
}
class ContractQuery extends PageQuery {
  @IsOptional() @IsString() status?: string;
}

@ApiTags('deals')
@Controller()
export class DealsController {
  constructor(private readonly deals: DealsService) {}

  @Get('deals') @RequirePermissions('deals.read')
  list(@Ctx() ctx: RequestContext, @Query() q: DealQuery) {
    return this.deals.list(ctx, q);
  }

  @Get('deals/board') @RequirePermissions('deals.read')
  board(@Ctx() ctx: RequestContext, @Query() q: DealQuery) {
    return this.deals.board(ctx, q);
  }

  @Post('deals') @RequirePermissions('deals.write')
  create(@Ctx() ctx: RequestContext, @Body() dto: DealDto) {
    return this.deals.create(ctx, dto);
  }

  @Post('leads/:id/convert') @RequirePermissions('leads.convert', 'deals.write')
  @UseInterceptors(IdempotencyInterceptor)
  convert(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DealDto) {
    return this.deals.convertLead(ctx, id, dto);
  }

  @Get('deals/:id') @RequirePermissions('deals.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.deals.get(ctx, id);
  }

  @Patch('deals/:id') @RequirePermissions('deals.write')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DealDto) {
    return this.deals.update(ctx, id, dto);
  }

  @Delete('deals/:id') @RequirePermissions('deals.delete')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.deals.remove(ctx, id);
  }

  @Post('deals/:id/transition') @RequirePermissions('deals.transition') @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({ summary: 'Move to a stage. Closed Won / Cancelled targets are routed to their business actions.' })
  transition(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransitionDto) {
    return this.deals.transition(ctx, id, dto);
  }

  @Post('deals/:id/close-won') @RequirePermissions('deals.close_won') @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({ summary: 'Formal Closed Won event. Idempotent; only the first close is billable to lead partners.' })
  closeWon(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseWonDto) {
    return this.deals.closeWon(ctx, id, dto);
  }

  @Post('deals/:id/cancel') @RequirePermissions('deals.cancel') @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({ summary: 'Cancel a closed deal. Partner cancellation events are only produced inside the partner window.' })
  cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.deals.cancel(ctx, id, dto);
  }

  @Get('contracts') @RequirePermissions('contracts.read')
  contracts(@Ctx() ctx: RequestContext, @Query() q: ContractQuery) {
    return this.deals.contracts(ctx, q);
  }

  @Post('deals/:id/contracts') @RequirePermissions('contracts.write')
  createContract(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractDto) {
    return this.deals.createContract(ctx, id, dto);
  }

  @Patch('contracts/:id') @RequirePermissions('contracts.write')
  updateContract(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractDto) {
    return this.deals.updateContract(ctx, id, dto);
  }

  @Post('contracts/:id/sign') @RequirePermissions('contracts.write') @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  sign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SignDto) {
    return this.deals.signContract(ctx, id, dto);
  }

  @Post('contracts/:id/amend') @RequirePermissions('contracts.write')
  amend(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractDto) {
    return this.deals.amendContract(ctx, id, dto);
  }

  @Post('contracts/:id/void') @RequirePermissions('contracts.write') @HttpCode(200)
  void(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidDto) {
    return this.deals.voidContract(ctx, id, dto.reason);
  }
}
