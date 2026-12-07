import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';
import { RequirePermissions } from '@/common/decorators';
import { Ctx, RequestContext } from '@/common/request-context';
import { UsersService } from './users.service';

class CreateUserDto {
  @IsEmail() email: string;
  @IsString() firstName: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() territoryId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) roleKeys?: string[];
  @IsOptional() @IsBoolean() receivesLeads?: boolean;
  @IsString() @MinLength(12) password: string;
}
class UpdateUserDto {
  @IsOptional() @IsString() firstName?: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsString() phone?: string | null;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsUUID() teamId?: string | null;
  @IsOptional() @IsUUID() territoryId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) roleKeys?: string[];
  @IsOptional() @IsIn(['active', 'disabled']) status?: 'active' | 'disabled';
  @IsOptional() @IsBoolean() receivesLeads?: boolean;
  @IsOptional() @IsString() @MinLength(12) password?: string;
}
class TeamDto {
  @IsString() name: string;
  @IsOptional() @IsUUID() managerId?: string | null;
}
class TerritoryDto {
  @IsString() name: string;
  @IsOptional() @IsArray() @IsString({ each: true }) states?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) zipPrefixes?: string[];
  @IsOptional() @IsUUID() teamId?: string | null;
}
class RolePermissionsDto {
  @IsArray() @IsString({ each: true }) permissions: string[];
}
class ApiKeyDto {
  @IsString() name: string;
  @IsArray() @IsString({ each: true }) scopes: string[];
  @IsOptional() @IsUUID() connectionId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(730) expiresInDays?: number;
}

@ApiTags('users')
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users') @RequirePermissions('users.read')
  list(@Ctx() ctx: RequestContext) {
    return this.users.list(ctx);
  }

  /** Lightweight list for owner pickers; available to anyone who can read CRM records. */
  @Get('users/directory')
  async directory(@Ctx() ctx: RequestContext) {
    const all = await this.users.list(ctx);
    return all.filter((u) => u.status === 'active').map((u) => ({ id: u.id, fullName: u.fullName, email: u.email, teamId: u.team?.id ?? null }));
  }

  @Post('users') @RequirePermissions('users.manage')
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateUserDto) {
    return this.users.create(ctx, dto);
  }

  @Get('users/:id') @RequirePermissions('users.read')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(ctx, id);
  }

  @Patch('users/:id') @RequirePermissions('users.manage')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.users.update(ctx, id, dto);
  }

  @Get('roles') @RequirePermissions('users.read')
  roles(@Ctx() ctx: RequestContext) {
    return this.users.roles(ctx);
  }

  @Get('permissions') @RequirePermissions('users.read')
  permissions() {
    return this.users.permissionCatalog();
  }

  @Put('roles/:id/permissions') @RequirePermissions('roles.manage')
  setRolePermissions(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RolePermissionsDto) {
    return this.users.setRolePermissions(ctx, id, dto.permissions);
  }

  @Get('teams')
  teams(@Ctx() ctx: RequestContext) {
    return this.users.teams(ctx);
  }

  @Post('teams') @RequirePermissions('users.manage')
  createTeam(@Ctx() ctx: RequestContext, @Body() dto: TeamDto) {
    return this.users.upsertTeam(ctx, null, dto);
  }

  @Patch('teams/:id') @RequirePermissions('users.manage')
  updateTeam(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TeamDto) {
    return this.users.upsertTeam(ctx, id, dto);
  }

  @Get('territories')
  territories(@Ctx() ctx: RequestContext) {
    return this.users.territories(ctx);
  }

  @Post('territories') @RequirePermissions('users.manage')
  createTerritory(@Ctx() ctx: RequestContext, @Body() dto: TerritoryDto) {
    return this.users.upsertTerritory(ctx, null, dto);
  }

  @Patch('territories/:id') @RequirePermissions('users.manage')
  updateTerritory(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TerritoryDto) {
    return this.users.upsertTerritory(ctx, id, dto);
  }

  @Get('api-keys') @RequirePermissions('integrations.credentials')
  async apiKeys(@Ctx() ctx: RequestContext) {
    const keys = await this.users.apiKeys(ctx);
    return keys.map(({ keyHash: _h, ...k }) => k);
  }

  @Post('api-keys') @RequirePermissions('integrations.credentials')
  createApiKey(@Ctx() ctx: RequestContext, @Body() dto: ApiKeyDto) {
    return this.users.createApiKey(ctx, dto);
  }

  @Delete('api-keys/:id') @RequirePermissions('integrations.credentials')
  revokeApiKey(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.revokeApiKey(ctx, id);
  }
}
