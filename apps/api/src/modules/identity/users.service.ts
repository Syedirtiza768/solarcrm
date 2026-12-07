import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { hashPassword, randomToken, sha256 } from '@/common/crypto';
import { RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { ApiKey, Role, Team, Territory, User, UserSession } from './identity.entities';
import { AuthService } from './auth.service';
import { PERMISSIONS } from './permissions.catalog';

export interface UpsertUserInput {
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  timezone?: string;
  teamId?: string | null;
  territoryId?: string | null;
  roleKeys?: string[];
  status?: 'active' | 'disabled';
  receivesLeads?: boolean;
  password?: string;
}

@Injectable()
export class UsersService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly audit: AuditService, private readonly auth: AuthService) {}

  async list(ctx: RequestContext) {
    const users = await this.ds.getRepository(User).find({
      where: { organizationId: ctx.orgId },
      relations: { roles: true, team: true, territory: true },
      order: { firstName: 'ASC' },
    });
    return users.map((u) => this.present(u));
  }

  present(u: User) {
    return {
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      fullName: `${u.firstName} ${u.lastName}`,
      phone: u.phone,
      timezone: u.timezone,
      status: u.status,
      receivesLeads: u.receivesLeads,
      mfaEnabled: u.mfaEnabled,
      lastLoginAt: u.lastLoginAt,
      team: u.team ? { id: u.team.id, name: u.team.name } : null,
      territory: u.territory ? { id: u.territory.id, name: u.territory.name } : null,
      roles: (u.roles ?? []).map((r) => ({ key: r.key, name: r.name })),
    };
  }

  private async rolesFor(ctx: RequestContext, keys: string[]) {
    const roles = await this.ds.getRepository(Role).find({ where: { organizationId: ctx.orgId, key: In(keys) } });
    if (roles.length !== new Set(keys).size) throw new BadRequestException({ code: 'invalid_role', message: 'Unknown role' });
    if (roles.some((r) => r.key === 'platform_admin') && !ctx.permissions.has('platform.admin'))
      throw new BadRequestException({ code: 'invalid_role', message: 'Only platform administrators can grant that role' });
    return roles;
  }

  async create(ctx: RequestContext, input: UpsertUserInput) {
    if (!input.email || !input.firstName || !input.password) throw new BadRequestException('email, firstName and password are required');
    const exists = await this.ds.getRepository(User).exists({ where: { email: input.email.toLowerCase() } });
    if (exists) throw new ConflictException({ code: 'email_taken', message: 'A user with this email already exists' });
    await this.assertRefs(ctx, input);
    const roles = await this.rolesFor(ctx, input.roleKeys?.length ? input.roleKeys : ['read_only']);
    const user = this.ds.getRepository(User).create({
      organizationId: ctx.orgId,
      email: input.email.toLowerCase(),
      passwordHash: await hashPassword(input.password),
      firstName: input.firstName,
      lastName: input.lastName ?? '',
      phone: input.phone ?? null,
      timezone: input.timezone ?? 'America/New_York',
      teamId: input.teamId ?? null,
      territoryId: input.territoryId ?? null,
      receivesLeads: input.receivesLeads ?? false,
      status: 'active',
      roles,
    });
    await this.ds.getRepository(User).save(user);
    await this.audit.log(null, ctx, 'user.created', 'user', user.id, null, { email: user.email, roles: roles.map((r) => r.key) });
    return this.get(ctx, user.id);
  }

  async get(ctx: RequestContext, id: string) {
    const u = await this.ds.getRepository(User).findOne({ where: { id, organizationId: ctx.orgId }, relations: { roles: true, team: true, territory: true } });
    if (!u) throw new NotFoundException();
    return this.present(u);
  }

  private async assertRefs(ctx: RequestContext, input: UpsertUserInput) {
    if (input.teamId && !(await this.ds.getRepository(Team).exists({ where: { id: input.teamId, organizationId: ctx.orgId } })))
      throw new BadRequestException({ code: 'invalid_team', message: 'Unknown team' });
    if (input.territoryId && !(await this.ds.getRepository(Territory).exists({ where: { id: input.territoryId, organizationId: ctx.orgId } })))
      throw new BadRequestException({ code: 'invalid_territory', message: 'Unknown territory' });
  }

  async update(ctx: RequestContext, id: string, input: UpsertUserInput) {
    const repo = this.ds.getRepository(User);
    const u = await repo.findOne({ where: { id, organizationId: ctx.orgId }, relations: { roles: true } });
    if (!u) throw new NotFoundException();
    await this.assertRefs(ctx, input);
    const before = this.present(u);
    if (input.firstName !== undefined) u.firstName = input.firstName;
    if (input.lastName !== undefined) u.lastName = input.lastName;
    if (input.phone !== undefined) u.phone = input.phone;
    if (input.timezone !== undefined) u.timezone = input.timezone;
    if (input.teamId !== undefined) u.teamId = input.teamId;
    if (input.territoryId !== undefined) u.territoryId = input.territoryId;
    if (input.receivesLeads !== undefined) u.receivesLeads = input.receivesLeads;
    if (input.status !== undefined) {
      if (id === ctx.userId && input.status === 'disabled') throw new BadRequestException('You cannot disable your own account');
      u.status = input.status;
    }
    if (input.roleKeys) {
      if (!ctx.permissions.has('roles.manage')) throw new BadRequestException({ code: 'permission_denied', message: 'roles.manage required to change roles' });
      u.roles = await this.rolesFor(ctx, input.roleKeys);
    }
    if (input.password) u.passwordHash = await hashPassword(input.password);
    await repo.save(u);
    if (input.status === 'disabled' || input.password) await this.ds.getRepository(UserSession).update({ userId: u.id }, { revokedAt: new Date() });
    this.auth.invalidate(u.id);
    const after = await this.get(ctx, id);
    await this.audit.log(null, ctx, input.roleKeys ? 'user.roles_changed' : 'user.updated', 'user', id, before, after);
    return after;
  }

  roles(ctx: RequestContext) {
    return this.ds.getRepository(Role).find({ where: { organizationId: ctx.orgId }, relations: { permissions: true }, order: { name: 'ASC' } }).then((rs) =>
      rs.map((r) => ({ ...r, permissions: (r.permissions ?? []).map((p) => p.key).sort() })),
    );
  }

  permissionCatalog() {
    return Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description, module: key.split('.')[0] }));
  }

  async setRolePermissions(ctx: RequestContext, roleId: string, keys: string[]) {
    const role = await this.ds.getRepository(Role).findOne({ where: { id: roleId, organizationId: ctx.orgId }, relations: { permissions: true } });
    if (!role) throw new NotFoundException();
    if (role.key === 'platform_admin') throw new BadRequestException('Platform administrator permissions are fixed');
    const unknown = keys.filter((k) => !PERMISSIONS[k]);
    if (unknown.length) throw new BadRequestException({ code: 'invalid_permission', message: 'Unknown permissions', details: unknown });
    if (keys.includes('platform.admin')) throw new BadRequestException('platform.admin cannot be granted here');
    const before = (role.permissions ?? []).map((p) => p.key).sort();
    role.permissions = keys.map((key) => ({ key }) as any);
    await this.ds.getRepository(Role).save(role);
    this.auth.invalidate();
    await this.audit.log(null, ctx, 'role.permissions_changed', 'role', role.id, { permissions: before }, { permissions: [...keys].sort() });
    return { ok: true };
  }

  // ---- Teams & territories ----
  teams(ctx: RequestContext) {
    return this.ds.query(
      `SELECT t.id, t.name, t.manager_id AS "managerId", count(u.id)::int AS "memberCount"
         FROM teams t LEFT JOIN users u ON u.team_id = t.id AND u.status = 'active'
        WHERE t.organization_id = $1 GROUP BY t.id ORDER BY t.name`,
      [ctx.orgId],
    );
  }

  async upsertTeam(ctx: RequestContext, id: string | null, input: { name: string; managerId?: string | null }) {
    const repo = this.ds.getRepository(Team);
    const t = id ? await repo.findOne({ where: { id, organizationId: ctx.orgId } }) : repo.create({ organizationId: ctx.orgId });
    if (!t) throw new NotFoundException();
    t.name = input.name;
    if (input.managerId !== undefined) t.managerId = input.managerId;
    await repo.save(t);
    await this.audit.log(null, ctx, id ? 'team.updated' : 'team.created', 'team', t.id, null, input);
    return t;
  }

  territories(ctx: RequestContext) {
    return this.ds.getRepository(Territory).find({ where: { organizationId: ctx.orgId }, order: { name: 'ASC' } });
  }

  async upsertTerritory(ctx: RequestContext, id: string | null, input: { name: string; states?: string[]; zipPrefixes?: string[]; teamId?: string | null }) {
    const repo = this.ds.getRepository(Territory);
    const t = id ? await repo.findOne({ where: { id, organizationId: ctx.orgId } }) : repo.create({ organizationId: ctx.orgId });
    if (!t) throw new NotFoundException();
    t.name = input.name;
    if (input.states) t.states = input.states.map((s) => s.toUpperCase());
    if (input.zipPrefixes) t.zipPrefixes = input.zipPrefixes.map((z) => z.trim()).filter(Boolean);
    if (input.teamId !== undefined) t.teamId = input.teamId;
    await repo.save(t);
    await this.audit.log(null, ctx, id ? 'territory.updated' : 'territory.created', 'territory', t.id, null, input);
    return t;
  }

  // ---- Service API keys ----
  apiKeys(ctx: RequestContext) {
    return this.ds.getRepository(ApiKey).find({ where: { organizationId: ctx.orgId }, order: { createdAt: 'DESC' } });
  }

  async createApiKey(ctx: RequestContext, input: { name: string; scopes: string[]; connectionId?: string | null; expiresInDays?: number }) {
    const allowed = ['solcertain.deals.read'];
    if (!input.scopes.length || input.scopes.some((s) => !allowed.includes(s)))
      throw new BadRequestException({ code: 'invalid_scope', message: `Allowed scopes: ${allowed.join(', ')}` });
    const raw = `sk_${randomToken(32)}`;
    const key = await this.ds.getRepository(ApiKey).save({
      organizationId: ctx.orgId,
      name: input.name,
      prefix: raw.slice(0, 10),
      keyHash: sha256(raw),
      scopes: input.scopes,
      connectionId: input.connectionId ?? null,
      expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86400_000) : null,
      createdById: ctx.userId,
    });
    await this.audit.log(null, ctx, 'api_key.created', 'api_key', key.id, null, { name: key.name, scopes: key.scopes, prefix: key.prefix });
    return { ...key, keyHash: undefined, secret: raw };
  }

  async revokeApiKey(ctx: RequestContext, id: string) {
    const r = await this.ds.getRepository(ApiKey).update({ id, organizationId: ctx.orgId }, { revokedAt: new Date() });
    if (!r.affected) throw new NotFoundException();
    await this.audit.log(null, ctx, 'api_key.revoked', 'api_key', id);
    return { ok: true };
  }
}
