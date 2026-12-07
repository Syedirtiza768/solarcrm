import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomUUID } from 'crypto';
import { DataSource, IsNull } from 'typeorm';
import { AppConfig, CONFIG } from '@/config';
import { base32Encode, hashPassword, randomToken, SecretBox, sha256, verifyPassword, verifyTotp } from '@/common/crypto';
import { DataScope, RequestContext } from '@/common/request-context';
import { AuditService } from '@/modules/audit/audit.service';
import { ApiKey, User, UserSession } from './identity.entities';
import { DATA_SCOPE_RANK } from './permissions.catalog';

export interface AccessClaims {
  sub: string;
  org: string;
  sid: string;
  typ: 'access' | 'mfa';
}

interface CachedPrincipal {
  at: number;
  user: { id: string; orgId: string; status: string; teamId: string | null; email: string };
  permissions: Set<string>;
  dataScope: DataScope;
  roleKeys: string[];
}

const PRINCIPAL_TTL_MS = 30_000;
const MAX_FAILED_LOGINS = 8;

@Injectable()
export class AuthService {
  private readonly cache = new Map<string, CachedPrincipal>();

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly jwt: JwtService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly box: SecretBox,
  ) {}

  /** Loads user + effective permissions (union of roles) + widest data scope. Cached briefly. */
  async loadPrincipal(userId: string): Promise<CachedPrincipal | null> {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < PRINCIPAL_TTL_MS) return hit;
    const rows: Array<{ id: string; organization_id: string; status: string; team_id: string | null; email: string; role_key: string | null; data_scope: DataScope | null; permission_key: string | null }> =
      await this.ds.query(
        `SELECT u.id, u.organization_id, u.status, u.team_id, u.email, r.key AS role_key, r.data_scope, rp.permission_key
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           LEFT JOIN roles r ON r.id = ur.role_id AND r.organization_id = u.organization_id
           LEFT JOIN role_permissions rp ON rp.role_id = r.id
          WHERE u.id = $1`,
        [userId],
      );
    if (!rows.length) return null;
    const permissions = new Set<string>();
    const roleKeys = new Set<string>();
    let dataScope: DataScope = 'own';
    for (const r of rows) {
      if (r.permission_key) permissions.add(r.permission_key);
      if (r.role_key) roleKeys.add(r.role_key);
      if (r.data_scope && DATA_SCOPE_RANK[r.data_scope] > DATA_SCOPE_RANK[dataScope]) dataScope = r.data_scope;
    }
    const p: CachedPrincipal = {
      at: Date.now(),
      user: { id: rows[0].id, orgId: rows[0].organization_id, status: rows[0].status, teamId: rows[0].team_id, email: rows[0].email },
      permissions,
      dataScope,
      roleKeys: [...roleKeys],
    };
    this.cache.set(userId, p);
    return p;
  }

  invalidate(userId?: string) {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }

  async contextFromAccessToken(token: string, meta: Partial<RequestContext>): Promise<RequestContext> {
    let claims: AccessClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessClaims>(token);
    } catch {
      throw new UnauthorizedException({ code: 'token_invalid', message: 'Session expired' });
    }
    if (claims.typ !== 'access') throw new UnauthorizedException();
    const p = await this.loadPrincipal(claims.sub);
    if (!p || p.user.status !== 'active' || p.user.orgId !== claims.org) throw new UnauthorizedException({ code: 'user_inactive', message: 'Account disabled' });
    return {
      orgId: p.user.orgId,
      userId: p.user.id,
      actorType: 'user',
      permissions: p.permissions,
      dataScope: p.dataScope,
      teamId: p.user.teamId,
      roleKeys: p.roleKeys,
      ...meta,
    };
  }

  async contextFromApiKey(raw: string, meta: Partial<RequestContext>): Promise<RequestContext> {
    const key = await this.ds.getRepository(ApiKey).findOne({ where: { keyHash: sha256(raw), revokedAt: IsNull() } });
    if (!key || (key.expiresAt && key.expiresAt < new Date())) throw new UnauthorizedException({ code: 'api_key_invalid', message: 'Invalid API key' });
    void this.ds.getRepository(ApiKey).update(key.id, { lastUsedAt: new Date() });
    return {
      orgId: key.organizationId,
      userId: null,
      apiKeyId: key.id,
      actorType: 'api_key',
      permissions: new Set(),
      scopes: key.scopes,
      dataScope: 'organization',
      teamId: null,
      roleKeys: [],
      ...meta,
    };
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.ds
      .getRepository(User)
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('lower(u.email) = lower(:email)', { email: email.trim() })
      .getOne();
    // Constant-ish time: always run a hash verification
    const ok = user ? await verifyPassword(password, user.passwordHash) : await verifyPassword(password, DUMMY_HASH);
    if (!user || user.status !== 'active') throw new UnauthorizedException({ code: 'invalid_credentials', message: 'Invalid email or password' });
    if (user.lockedUntil && user.lockedUntil > new Date())
      throw new ForbiddenException({ code: 'account_locked', message: 'Too many failed attempts. Try again later.' });
    const ctx = { orgId: user.organizationId, userId: user.id, actorType: 'user', permissions: new Set(), dataScope: 'own', teamId: null, roleKeys: [], ...meta } as RequestContext;
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.ds.getRepository(User).update(user.id, {
        failedLoginCount: failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + 15 * 60_000) : null,
      });
      await this.audit.log(null, ctx, 'auth.login_failed', 'user', user.id);
      throw new UnauthorizedException({ code: 'invalid_credentials', message: 'Invalid email or password' });
    }
    await this.ds.getRepository(User).update(user.id, { failedLoginCount: 0, lockedUntil: null });
    if (user.mfaEnabled) {
      const mfaToken = await this.jwt.signAsync({ sub: user.id, org: user.organizationId, sid: 'mfa', typ: 'mfa' } satisfies AccessClaims, { expiresIn: 300 });
      return { mfaRequired: true as const, mfaToken };
    }
    return this.issueSession(user, ctx, meta);
  }

  async completeMfa(mfaToken: string, code: string, meta: { ip?: string; userAgent?: string }) {
    let claims: AccessClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessClaims>(mfaToken);
    } catch {
      throw new UnauthorizedException({ code: 'mfa_expired', message: 'Verification expired, sign in again' });
    }
    if (claims.typ !== 'mfa') throw new UnauthorizedException();
    const user = await this.ds.getRepository(User).createQueryBuilder('u').addSelect('u.mfaSecretEnc').where('u.id = :id', { id: claims.sub }).getOne();
    if (!user?.mfaSecretEnc || !verifyTotp(this.box.decrypt(user.mfaSecretEnc), code))
      throw new UnauthorizedException({ code: 'mfa_invalid', message: 'Invalid verification code' });
    const ctx = { orgId: user.organizationId, userId: user.id, actorType: 'user', ...meta } as RequestContext;
    return this.issueSession(user, ctx, meta);
  }

  private async issueSession(user: User, ctx: RequestContext, meta: { ip?: string; userAgent?: string }, familyId: string = randomUUID()) {
    const refresh = randomToken(32);
    const session = await this.ds.getRepository(UserSession).save({
      organizationId: user.organizationId,
      userId: user.id,
      refreshTokenHash: sha256(refresh),
      familyId,
      expiresAt: new Date(Date.now() + this.cfg.refreshTtlDays * 86400_000),
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      ip: meta.ip ?? null,
    });
    await this.ds.getRepository(User).update(user.id, { lastLoginAt: new Date() });
    await this.audit.log(null, ctx, 'auth.login', 'user', user.id);
    const access = await this.jwt.signAsync({ sub: user.id, org: user.organizationId, sid: session.id, typ: 'access' } satisfies AccessClaims, {
      expiresIn: this.cfg.accessTtl,
    });
    return { mfaRequired: false as const, access, refresh, csrf: randomToken(24) };
  }

  /** Rotates refresh tokens; reuse of an already-rotated token revokes the whole family. */
  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string }) {
    const repo = this.ds.getRepository(UserSession);
    const s = await repo.findOne({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (!s) throw new UnauthorizedException({ code: 'refresh_invalid', message: 'Session expired' });
    if (s.revokedAt || s.rotatedAt) {
      await repo.update({ familyId: s.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
      throw new UnauthorizedException({ code: 'refresh_reused', message: 'Session revoked' });
    }
    if (s.expiresAt < new Date()) throw new UnauthorizedException({ code: 'refresh_expired', message: 'Session expired' });
    const user = await this.ds.getRepository(User).findOneByOrFail({ id: s.userId });
    if (user.status !== 'active') throw new UnauthorizedException();
    await repo.update(s.id, { rotatedAt: new Date() });
    const ctx = { orgId: user.organizationId, userId: user.id, actorType: 'user', ...meta } as RequestContext;
    return this.issueSession(user, ctx, meta, s.familyId);
  }

  async logout(refreshToken?: string) {
    if (!refreshToken) return;
    const s = await this.ds.getRepository(UserSession).findOne({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (s) await this.ds.getRepository(UserSession).update({ familyId: s.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  async me(ctx: RequestContext) {
    const user = await this.ds.getRepository(User).findOne({ where: { id: ctx.userId!, organizationId: ctx.orgId }, relations: { roles: true, team: true } });
    const org = await this.ds.query(`SELECT id, name, slug, timezone FROM organizations WHERE id = $1`, [ctx.orgId]);
    return {
      id: user!.id,
      email: user!.email,
      firstName: user!.firstName,
      lastName: user!.lastName,
      timezone: user!.timezone,
      mfaEnabled: user!.mfaEnabled,
      team: user!.team ? { id: user!.team.id, name: user!.team.name } : null,
      roles: (user!.roles ?? []).map((r) => ({ key: r.key, name: r.name })),
      permissions: [...ctx.permissions].sort(),
      dataScope: ctx.dataScope,
      organization: org[0],
    };
  }

  async changePassword(ctx: RequestContext, current: string, next: string) {
    const user = await this.ds.getRepository(User).createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: ctx.userId }).getOneOrFail();
    if (!(await verifyPassword(current, user.passwordHash))) throw new ForbiddenException({ code: 'invalid_password', message: 'Current password is incorrect' });
    await this.ds.getRepository(User).update(user.id, { passwordHash: await hashPassword(next) });
    await this.ds.getRepository(UserSession).update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() });
    await this.audit.log(null, ctx, 'auth.password_changed', 'user', user.id);
  }

  async beginMfaSetup(ctx: RequestContext) {
    const secret = base32Encode(randomBytes(20));
    await this.ds.getRepository(User).update(ctx.userId!, { mfaSecretEnc: this.box.encrypt(secret), mfaEnabled: false });
    const user = await this.ds.getRepository(User).findOneByOrFail({ id: ctx.userId! });
    return { secret, otpauthUrl: `otpauth://totp/SolarOS:${encodeURIComponent(user.email)}?secret=${secret}&issuer=SolarOS` };
  }

  async confirmMfa(ctx: RequestContext, code: string) {
    const user = await this.ds.getRepository(User).createQueryBuilder('u').addSelect('u.mfaSecretEnc').where('u.id = :id', { id: ctx.userId }).getOneOrFail();
    if (!user.mfaSecretEnc || !verifyTotp(this.box.decrypt(user.mfaSecretEnc), code))
      throw new ForbiddenException({ code: 'mfa_invalid', message: 'Invalid verification code' });
    await this.ds.getRepository(User).update(user.id, { mfaEnabled: true });
    await this.audit.log(null, ctx, 'auth.mfa_enabled', 'user', user.id);
  }

  async disableMfa(ctx: RequestContext, password: string) {
    const user = await this.ds.getRepository(User).createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: ctx.userId }).getOneOrFail();
    if (!(await verifyPassword(password, user.passwordHash))) throw new ForbiddenException({ code: 'invalid_password', message: 'Password is incorrect' });
    await this.ds.getRepository(User).update(user.id, { mfaEnabled: false, mfaSecretEnc: null });
    await this.audit.log(null, ctx, 'auth.mfa_disabled', 'user', user.id);
  }
}

// Hash of a random value; used to equalize timing for unknown emails.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
