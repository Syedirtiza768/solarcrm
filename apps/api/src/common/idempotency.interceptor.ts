import { CallHandler, ConflictException, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Observable, catchError, concatMap, from, map, of, switchMap, throwError } from 'rxjs';
import { DataSource } from 'typeorm';
import { IdempotencyKey } from '@/modules/integrations/integration.entities';

/**
 * Optional `Idempotency-Key` header for sensitive business actions. A replay with the same key and
 * body returns the original response; the same key with a different body is rejected (409).
 * Business actions are additionally idempotent by design (row locks + unique constraints).
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const key: string | undefined = req.headers['idempotency-key'];
    if (!key || req.method !== 'POST' || !req.ctx) return next.handle();
    if (key.length > 200) throw new ConflictException({ code: 'invalid_idempotency_key', message: 'Idempotency-Key too long' });
    const route = `${req.method} ${req.route?.path ?? req.path}:${JSON.stringify(req.params ?? {})}`;
    const requestHash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');
    const repo = this.ds.getRepository(IdempotencyKey);
    return from(repo.findOne({ where: { organizationId: req.ctx.orgId, key, route } })).pipe(
      switchMap((existing) => {
        if (existing) {
          if (existing.requestHash !== requestHash)
            throw new ConflictException({ code: 'idempotency_conflict', message: 'Idempotency-Key was already used with a different request' });
          if (existing.responseStatus != null) {
            context.switchToHttp().getResponse().status(existing.responseStatus).setHeader('Idempotent-Replay', 'true');
            return of(existing.responseBody);
          }
          throw new ConflictException({ code: 'idempotency_in_progress', message: 'A request with this Idempotency-Key is still in progress' });
        }
        return from(
          repo
            .createQueryBuilder()
            .insert()
            .values({ organizationId: req.ctx.orgId, key, route, userId: req.ctx.userId, requestHash, expiresAt: new Date(Date.now() + 24 * 3600_000) })
            .orIgnore()
            .execute(),
        ).pipe(
          switchMap((ins) => {
            if (!ins.identifiers.length || !ins.identifiers[0]) throw new ConflictException({ code: 'idempotency_in_progress', message: 'Concurrent request with the same Idempotency-Key' });
            return next.handle().pipe(
              concatMap((body) =>
                from(
                  repo.update(
                    { organizationId: req.ctx.orgId, key, route },
                    { responseStatus: Reflect.getMetadata('__httpCode__', context.getHandler()) ?? (req.method === 'POST' ? 201 : 200), responseBody: body as any },
                  ),
                ).pipe(map(() => body)),
              ),
              catchError((err) => from(repo.delete({ organizationId: req.ctx.orgId, key, route })).pipe(switchMap(() => throwError(() => err)))),
            );
          }),
        );
      }),
    );
  }
}
