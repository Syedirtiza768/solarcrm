import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNumberString, IsObject, IsOptional, IsString, IsUUID, Matches, Min } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { PageQuery } from '@/common/pagination';
import { Ctx, RequestContext } from '@/common/request-context';
import { PropertiesService } from './properties.service';

export class PropertyDto {
  @IsOptional() @IsString() street?: string | null;
  @IsOptional() @IsString() unit?: string | null;
  @IsOptional() @IsString() city?: string | null;
  @IsOptional() @Matches(/^[A-Za-z]{2}$/) state?: string | null;
  @IsOptional() @Matches(/^\d{5}(-\d{4})?$/, { message: 'zip must be 5 digits or ZIP+4' }) zip?: string | null;
  @IsOptional() @IsString() county?: string | null;
  @IsOptional() @IsNumberString() latitude?: string | null;
  @IsOptional() @IsNumberString() longitude?: string | null;
  @IsOptional() @IsIn(['single_family', 'multi_family', 'townhome', 'condo', 'mobile', 'commercial', 'other']) propertyType?: any;
  @IsOptional() @IsIn(['owner', 'renter', 'unknown']) ownershipStatus?: any;
  @IsOptional() @IsString() utilityProvider?: string | null;
  @IsOptional() @IsNumberString() avgMonthlyBill?: string | null;
  @IsOptional() @IsInt() @Min(0) annualKwh?: number | null;
  @IsOptional() @IsIn(['none', 'existing', 'unknown']) existingSolar?: any;
  @IsOptional() @IsIn(['excellent', 'good', 'fair', 'poor', 'unknown']) roofCondition?: any;
  @IsOptional() @IsString() roofType?: string | null;
  @IsOptional() @IsIn(['none', 'light', 'moderate', 'heavy', 'unknown']) shading?: any;
  @IsOptional() @IsBoolean() hasHoa?: boolean | null;
  @IsOptional() @IsString() hoaName?: string | null;
  @IsOptional() @IsUUID() territoryId?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class CreatePropertyDto extends PropertyDto {
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsIn(['owner', 'co_owner', 'tenant', 'other']) relationship?: any;
}

class LinkDto {
  @IsUUID() contactId: string;
  @IsIn(['owner', 'co_owner', 'tenant', 'other']) relationship: any;
}

class PropertyQuery extends PageQuery {
  @IsOptional() @IsString() state?: string;
  @IsOptional() @IsUUID() territoryId?: string;
}

@ApiTags('properties')
@Controller('properties')
export class PropertiesController {
  constructor(private readonly props: PropertiesService) {}

  @Get() @RequirePermissions('properties.read')
  list(@Ctx() ctx: RequestContext, @Query() q: PropertyQuery) {
    return this.props.list(ctx, q);
  }

  @Post() @RequirePermissions('properties.write')
  create(@Ctx() ctx: RequestContext, @Body() dto: CreatePropertyDto) {
    return this.props.create(ctx, dto as any);
  }

  @Get(':id') @RequirePermissions('properties.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.props.get(ctx, id);
  }

  @Patch(':id') @RequirePermissions('properties.write')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PropertyDto) {
    return this.props.update(ctx, id, dto as any);
  }

  @Post(':id/contacts') @RequirePermissions('properties.write')
  link(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LinkDto) {
    return this.props.link(ctx, id, dto.contactId, dto.relationship);
  }
}
