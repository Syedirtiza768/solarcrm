import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { Observable, Subject, filter, map } from 'rxjs';

export interface RealtimeMessage {
  type: 'notification' | 'integration_event' | 'deal' | 'lead';
  userIds?: string[];
  [k: string]: unknown;
}

/**
 * Server-Sent Events fan-out. Messages are published to Redis so every API instance can
 * forward them to its connected browsers. Falls back to in-process delivery if Redis is down.
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly local = new Subject<{ orgId: string; msg: RealtimeMessage }>();
  private pub?: Redis;
  private sub?: Redis;
  private readonly channel = 'solaros:realtime';

  constructor() {
    if (process.env.NODE_ENV === 'test') return;
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    try {
      this.pub = new Redis(url, { lazyConnect: false, maxRetriesPerRequest: 1 });
      this.sub = new Redis(url, { lazyConnect: false, maxRetriesPerRequest: 1 });
      this.pub.on('error', () => undefined);
      this.sub.on('error', () => undefined);
      void this.sub.subscribe(this.channel).catch(() => undefined);
      this.sub.on('message', (_c, raw) => {
        try {
          this.local.next(JSON.parse(raw));
        } catch {
          /* ignore malformed */
        }
      });
    } catch (e) {
      this.logger.warn(`Realtime Redis unavailable: ${(e as Error).message}`);
    }
  }

  publish(orgId: string, msg: RealtimeMessage) {
    const envelope = { orgId, msg };
    if (this.pub?.status === 'ready') void this.pub.publish(this.channel, JSON.stringify(envelope)).catch(() => this.local.next(envelope));
    else this.local.next(envelope);
  }

  stream(orgId: string, userId: string): Observable<{ data: RealtimeMessage }> {
    return this.local.pipe(
      filter((e) => e.orgId === orgId && (!e.msg.userIds || e.msg.userIds.includes(userId))),
      map((e) => ({ data: { ...e.msg, userIds: undefined } })),
    );
  }

  async onModuleDestroy() {
    await Promise.allSettled([this.pub?.quit(), this.sub?.quit()]);
  }
}
