import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { API_KEY_SCOPES, IS_PUBLIC, PERMISSIONS, SKIP_CSRF } from '@/common/decorators';
import { safeEqual } from '@/common/crypto';
import { can } from '@/common/request-context';
import { AuthService } from './auth.service';

export const ACCESS_COOKIE = 'sc_access';
export const REFRESH_COOKIE = 'sc_refresh';
export const CSRF_COOKIE = 'sc_csrf';

/**
 * Authenticates every request (unless @Public):
 *  - browser sessions: HTTP-only access cookie
 *  - service integrations: `Authorization: Bearer sk_...` API keys, only on routes marked @AllowApiKey
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    req.requestId = req.headers['x-request-id'] ?? randomUUID();
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const meta = { ip: req.ip, userAgent: req.headers['user-agent'], requestId: req.requestId };

    const header: string | undefined = req.headers.authorization;
    const apiKeyScopes = this.reflector.getAllAndOverride<string[]>(API_KEY_SCOPES, targets);
    if (header?.startsWith('Bearer sk_')) {
      if (!apiKeyScopes?.length) throw new ForbiddenException({ code: 'api_key_not_allowed', message: 'API keys cannot call this endpoint' });
      const ctx = await this.auth.contextFromApiKey(header.slice(7), meta);
      if (!apiKeyScopes.some((s) => ctx.scopes?.includes(s))) throw new ForbiddenException({ code: 'insufficient_scope', message: 'API key lacks the required scope' });
      req.ctx = ctx;
      req.authKind = 'api_key';
      return true;
    }
    const token = req.cookies?.[ACCESS_COOKIE];
    if (!token) throw new UnauthorizedException({ code: 'unauthenticated', message: 'Sign in required' });
    req.ctx = await this.auth.contextFromAccessToken(token, meta);
    req.authKind = 'cookie';
    return true;
  }
}

/** Double-submit CSRF protection for cookie-authenticated, state-changing requests. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    if (req.authKind !== 'cookie') return true;
    if (this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, [context.getHandler(), context.getClass()])) return true;
    const cookie = req.cookies?.[CSRF_COOKIE];
    const header = req.headers['x-csrf-token'];
    if (!cookie || typeof header !== 'string' || !safeEqual(cookie, header))
      throw new ForbiddenException({ code: 'csrf_failed', message: 'Missing or invalid CSRF token' });
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS, [context.getHandler(), context.getClass()]);
    if (!required?.length) return true;
    const req = context.switchToHttp().getRequest();
    if (req.authKind === 'api_key') return true; // scope already checked by AuthGuard
    const missing = required.filter((p) => !can(req.ctx, p));
    if (missing.length) throw new ForbiddenException({ code: 'permission_denied', message: 'You do not have permission to perform this action', details: { missing } });
    return true;
  }
}
