import { ForbiddenException } from '@nestjs/common';
import { SelectQueryBuilder } from 'typeorm';
import { RequestContext } from './request-context';

/**
 * Record-level visibility:
 *  own          → records owned by the user
 *  team         → records owned by anyone on the user's team, plus unassigned records (for distribution)
 *  organization → all records in the tenant
 * Tenant isolation (organization_id) is always applied separately and unconditionally.
 */
export function applyScope<T extends object>(qb: SelectQueryBuilder<T>, ctx: RequestContext, ownerColumn: string) {
  if (ctx.dataScope === 'organization') return qb;
  if (ctx.dataScope === 'team' && ctx.teamId) {
    return qb.andWhere(
      `(${ownerColumn} = :scopeUser OR ${ownerColumn} IS NULL OR ${ownerColumn} IN (SELECT su.id FROM users su WHERE su.team_id = :scopeTeam))`,
      { scopeUser: ctx.userId, scopeTeam: ctx.teamId },
    );
  }
  return qb.andWhere(`${ownerColumn} = :scopeUser`, { scopeUser: ctx.userId });
}

/** Check a single loaded record against the caller's scope. */
export async function assertInScope(
  ctx: RequestContext,
  ownerId: string | null,
  teamOf: (userId: string) => Promise<string | null>,
) {
  if (ctx.dataScope === 'organization') return;
  if (ownerId === ctx.userId) return;
  if (ctx.dataScope === 'team' && ctx.teamId && (ownerId === null || (await teamOf(ownerId)) === ctx.teamId)) return;
  throw new ForbiddenException({ code: 'out_of_scope', message: 'This record is not visible to you' });
}
