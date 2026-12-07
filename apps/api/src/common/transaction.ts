import { DataSource, EntityManager } from 'typeorm';

export type AfterCommit = (fn: () => void | Promise<void>) => void;

/**
 * Runs work in a single DB transaction. Callbacks registered with `afterCommit` run only after a
 * successful commit (used to enqueue outbox deliveries without holding the transaction open).
 */
export async function runInTransaction<T>(
  ds: DataSource,
  work: (manager: EntityManager, afterCommit: AfterCommit) => Promise<T>,
): Promise<T> {
  const callbacks: Array<() => void | Promise<void>> = [];
  const result = await ds.transaction((m) => work(m, (fn) => callbacks.push(fn)));
  for (const cb of callbacks) {
    try {
      await cb();
    } catch {
      /* after-commit hooks are best-effort; the outbox sweeper guarantees eventual delivery */
    }
  }
  return result;
}
