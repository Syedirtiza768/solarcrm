import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig, CONFIG } from '@/config';
import { DeliveryQueue } from './delivery.queue';
import { DeliveryService } from './delivery.service';

export const WORKER_MODE = 'WORKER_MODE';

/** Wires the BullMQ worker to the delivery service; also usable synchronously from tests/scripts. */
@Injectable()
export class DeliveryWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(DeliveryWorker.name);

  constructor(
    private readonly delivery: DeliveryService,
    private readonly queue: DeliveryQueue,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(WORKER_MODE) private readonly workerMode: boolean,
  ) {}

  async onApplicationBootstrap() {
    if (!(this.workerMode || this.cfg.runWorkerInApi)) return;
    await this.queue.startWorker({ deliver: (id) => this.deliverAndChain(id), sweep: () => this.sweep() });
  }

  async deliverAndChain(eventId: string) {
    const outcome = await this.delivery.deliver(eventId);
    if (outcome === 'delivered') {
      const next = await this.delivery.successors(eventId);
      if (next.length) await this.queue.enqueue('', next);
    }
    return outcome;
  }

  async sweep() {
    const reclaimed = await this.delivery.reclaimExpiredLeases();
    const due = await this.delivery.dueEvents();
    if (reclaimed) this.logger.warn(`Reclaimed ${reclaimed} in-flight events with expired leases`);
    for (const e of due) await this.queue.enqueue(e.organization_id, [e.id]);
    return { reclaimed, enqueued: due.length };
  }

  /** Synchronous drain used by tests and the onboarding script: deliver everything due, in order. */
  async drain(maxRounds = 10) {
    const results: Record<string, string> = {};
    for (let i = 0; i < maxRounds; i++) {
      await this.delivery.reclaimExpiredLeases();
      const due = await this.delivery.dueEvents();
      if (!due.length) break;
      for (const e of due) results[e.id] = await this.delivery.deliver(e.id);
    }
    return results;
  }
}
