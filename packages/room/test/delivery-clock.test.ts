import { expect, it } from 'vitest';
import { createDeliveryClock } from '../src/delivery-clock.js';

it.each([undefined, 0, 4000, '', '   '])('rejects an absent batch id or retired numeric anchor (%j)', invalid => {
  const clock = createDeliveryClock({ minSeconds: 0, maxSeconds: 5 }, () => 0,
    () => { throw new Error('invalid batches must not draw'); });
  expect(() => clock.wait(invalid as unknown as string)).toThrow('batchId');
  clock.close();
});

it('publishes zero-delay results directly without drawing random values', async () => {
  const clock = createDeliveryClock({ minSeconds: 0, maxSeconds: 0 }, () => 0, () => { throw new Error('unexpected draw'); });
  const released = clock.wait('result');
  expect(clock.wait('result')).toBe(released);
  await released;
  clock.close();
});

it('keeps the original due point when a pending or released batch is read again', async () => {
  let now = 100;
  let draws = 0;
  const clock = createDeliveryClock({ minSeconds: 1, maxSeconds: 3 }, () => now, () => { draws++; return 0.5; });
  const released = clock.wait('result');
  now = 2_099;
  expect(clock.wait('result')).toBe(released);
  let done = false;
  void released.then(() => { done = true; });
  clock.tick(); await Promise.resolve();
  expect(done).toBe(false);
  now = 2_100; clock.tick(); await released;
  expect(done).toBe(true);
  expect(clock.wait('result')).toBe(released);
  expect(draws).toBe(1);
  clock.close();
});

it('reuses a result batch and cancels a queued publication on close', async () => {
  let draws = 0;
  const clock = createDeliveryClock({ minSeconds: 10, maxSeconds: 30 }, () => 0, () => { draws++; return 0.5; });
  const result = clock.wait('result');
  expect(clock.wait('result')).toBe(result);
  expect(draws).toBe(1);
  const cancelled = expect(result).rejects.toThrow('Delivery cancelled');
  clock.close();
  await cancelled;
});
