import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsInt, IsISO8601, IsNumberString, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { RevenueService } from './revenue.service';

class ReconQuery {
  @IsOptional() @IsString() providerKey?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsString() status?: string;
}
class ReconDto {
  @IsOptional() @IsString() invoiceNumber?: string | null;
  @IsOptional() @IsNumberString() invoicedAmount?: string | null;
  @IsOptional() @IsDateString() invoicedOn?: string | null;
  @IsOptional() @IsNumberString() clawbackAmount?: string | null;
  @IsOptional() @IsDateString() clawbackOn?: string | null;
  @IsOptional() @IsIn(['unreconciled', 'matched', 'discrepancy', 'disputed', 'resolved']) status?: any;
  @IsOptional() @IsString() notes?: string | null;
}
class AgreementDto {
  @IsOptional() @IsUUID() providerId?: string;
  @IsOptional() @IsUUID() connectionId?: string | null;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(['unconfigured', 'per_watt', 'per_installed_watt', 'percent_of_contract', 'flat_fee']) pricingModel?: any;
  @IsOptional() @IsNumberString() rate?: string | null;
  @IsOptional() @IsNumberString() flatFee?: string | null;
  @IsOptional() @IsNumberString() minRate?: string | null;
  @IsOptional() @IsInt() @Min(0) eligibleMinWatts?: number | null;
  @IsOptional() @IsInt() @Min(0) eligibleMaxWatts?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(365) clawbackWindowDays?: number;
  @IsOptional() @IsDateString() effectiveFrom?: string | null;
  @IsOptional() @IsDateString() effectiveTo?: string | null;
  @IsOptional() @IsString() notes?: string | null;
}

@ApiTags('revenue')
@Controller()
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  @Get('reconciliation') @RequirePermissions('reconciliation.read')
  async report(@Ctx() ctx: RequestContext, @Query() q: ReconQuery) {
    const rows = await this.revenue.report(ctx, q);
    return { summary: this.revenue.summarize(rows), rows };
  }

  @Get('reconciliation/export.csv') @RequirePermissions('reconciliation.read')
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="solcertain-reconciliation.csv"')
  export(@Ctx() ctx: RequestContext, @Query() q: ReconQuery) {
    return this.revenue.exportCsv(ctx, q);
  }

  @Put('reconciliation/:revenueShareRecordId') @RequirePermissions('reconciliation.write')
  upsert(@Ctx() ctx: RequestContext, @Param('revenueShareRecordId', ParseUUIDPipe) id: string, @Body() dto: ReconDto) {
    return this.revenue.upsertReconciliation(ctx, id, dto as any);
  }

  @Get('partner-agreements') @RequirePermissions('reconciliation.read')
  agreements(@Ctx() ctx: RequestContext) {
    return this.revenue.agreements(ctx);
  }

  @Post('partner-agreements') @RequirePermissions('reconciliation.write')
  createAgreement(@Ctx() ctx: RequestContext, @Body() dto: AgreementDto) {
    return this.revenue.upsertAgreement(ctx, null, dto as any);
  }

  @Patch('partner-agreements/:id') @RequirePermissions('reconciliation.write')
  updateAgreement(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AgreementDto) {
    return this.revenue.upsertAgreement(ctx, id, dto as any);
  }
}
