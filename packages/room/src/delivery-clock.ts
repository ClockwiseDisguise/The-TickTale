import { RoomError } from './errors.js';

export interface DeliveryDelay {
  readonly minSeconds: number;
  readonly maxSeconds: number;
}

export const DEFAULT_DELIVERY_DELAY: Readonly<DeliveryDelay> = Object.freeze({ minSeconds: 0, maxSeconds: 0 });

export function assertDeliveryDelay(delay: DeliveryDelay): void {
  if (!Number.isSafeInteger(delay.minSeconds) || !Number.isSafeInteger(delay.maxSeconds)
    || delay.minSeconds < 0 || delay.minSeconds > delay.maxSeconds
    || delay.maxSeconds > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    throw new RoomError('invalid-configuration', '裁决结果随机延迟范围无效');
  }
}

/** Schedules one publication per logical result, independently of the adjudication provider. */
export function createDeliveryClock(delay: DeliveryDelay, now: () => number, random = Math.random) {
  assertDeliveryDelay(delay);
  const min = delay.minSeconds * 1000;
  const max = delay.maxSeconds * 1000;
  interface Publication {
    readonly readyAt: number;
    readonly dueAt: number;
    readonly released: Promise<void>;
    resolve(): void;
    reject(error: Error): void;
  }
  const waiting = new Set<Publication>();
  const batches = new Map<string, Publication>();
  let closed = false;

  return {
    wait(batchId: string): Promise<void> {
      if (typeof batchId !== 'string' || batchId.trim().length === 0) {
        throw new TypeError('batchId must be a nonempty string');
      }
      if (closed) return Promise.reject(new Error('Delivery cancelled'));
      if (batches.has(batchId)) return batches.get(batchId)!.released;
      const readyAt = now();
      const extra = min === max ? min : min + Math.floor(random() * (max - min + 1));
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const released = new Promise<void>((done, cancel) => { resolve = done; reject = cancel; });
      const publication: Publication = { readyAt, dueAt: readyAt + extra, released, resolve, reject };
      batches.set(batchId, publication);
      if (extra === 0) resolve();
      else waiting.add(publication);
      return released;
    },
    tick() {
      for (const publication of waiting) {
        if (publication.dueAt <= now()) { waiting.delete(publication); publication.resolve(); }
      }
    },
    close() {
      closed = true;
      for (const publication of waiting) publication.reject(new Error('Delivery cancelled'));
      waiting.clear();
      batches.clear();
    },
  };
}
