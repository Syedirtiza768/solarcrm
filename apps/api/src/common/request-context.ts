import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export type DataScope = 'own' | 'team' | 'organization';
export type ActorType = 'user' | 'api_key' | 'system' | 'worker' | 'inbound';

export interface RequestContext {
  orgId: string;
  userId: string | null;
  actorType: ActorType;
  permissions: Set<string>;
  dataScope: DataScope;
  teamId: string | null;
  roleKeys: string[];
  requestId?: string;
  ip?: string;
  userAgent?: string;
  /** For api-key actors */
  apiKeyId?: string;
  scopes?: string[];
}

export const Ctx = createParamDecorator((_: unknown, host: ExecutionContext): RequestContext => {
  const req = host.switchToHttp().getRequest();
  return req.ctx;
});

/** Context used by background jobs and internal system actions. Never derived from user input. */
export function systemContext(orgId: string, actorType: ActorType = 'system'): RequestContext {
  return {
    orgId,
    userId: null,
    actorType,
    permissions: new Set(['*']),
    dataScope: 'organization',
    teamId: null,
    roleKeys: ['system'],
  };
}

export function can(ctx: RequestContext, permission: string) {
  return ctx.permissions.has('*') || ctx.permissions.has(permission);
}
