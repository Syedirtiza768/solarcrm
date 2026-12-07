import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { AppConfig, CONFIG } from '@/config';

export const DELIVERY_QUEUE = 'integration-delivery';

function connectionFromUrl(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    password: u.password || undefined,
    username: u.username || undefined,
    db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

/**
 * Thin BullMQ wrapper. The database (integration_events) is the source of truth; queue jobs are
 * only wake-up signals, so losing a job never loses an event — the sweeper re-enqueues due events.
 */
@Injectable()
export class DeliveryQueue implements OnApplicationShutdown {
  private readonly logger = new Logger(DeliveryQueue.name);
  private queue?: Queue;
  private worker?: Worker;
  /** When disabled (tests), enqueue is a no-op and tests drive DeliveryService directly. */
  disabled = process.env.NODE_ENV === 'test';

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  private getQueue() {
    if (!this.queue) {
      this.queue = new Queue(DELIVERY_QUEUE, { connection: connectionFromUrl(this.cfg.redisUrl) });
      this.queue.on('error', (e) => this.logger.warn(`queue error: ${e.message}`));
    }
    return this.queue;
  }

  async enqueue(orgId: string, eventIds: string[]) {
    if (this.disabled || !eventIds.length) return;
    try {
      await this.getQueue().addBulk(
        eventIds.map((id) => ({
          name: 'deliver',
          data: { eventId: id, organizationId: orgId },
          // one job per event at a time; BullMQ ignores adds for an existing job id
          opts: { jobId: `deliver-${id}-${Date.now() >> 12}`, removeOnComplete: 1000, removeOnFail: 5000, attempts: 1 },
        })),
      );
    } catch (e) {
      this.logger.warn(`enqueue failed (sweeper will pick up): ${(e as Error).message}`);
    }
  }

  async startWorker(handlers: { deliver: (eventId: string) => Promise<unknown>; sweep: () => Promise<unknown> }) {
    if (this.disabled) return;
    const connection = connectionFromUrl(this.cfg.redisUrl);
    this.worker = new Worker(
      DELIVERY_QUEUE,
      async (job) => {
        if (job.name === 'sweep') return handlers.sweep();
        if (job.name === 'deliver') return handlers.deliver(job.data.eventId);
      },
      { connection, concurrency: 8 },
    );
    this.worker.on('failed', (job, err) => this.logger.error({ msg: 'delivery job failed', jobId: job?.id, err: err.message }));
    this.worker.on('error', (e) => this.logger.warn(`worker error: ${e.message}`));
    await this.getQueue().upsertJobScheduler('outbox-sweeper', { every: this.cfg.delivery.sweepIntervalMs }, { name: 'sweep', opts: { removeOnComplete: 50, removeOnFail: 50 } });
    this.logger.log(`Delivery worker started (sweep every ${this.cfg.delivery.sweepIntervalMs}ms)`);
  }

  async onApplicationShutdown() {
    await Promise.allSettled([this.worker?.close(), this.queue?.close()]);
  }
}
