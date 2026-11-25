import { createDecisionGateway } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createStorytellerControl } from '../src/storyteller-control.js';

it.each(['accepted', 'rejected', 'unknown', 'cancelled'] as const)('reports %s against the originating gateway decision', async expected => {
  const gateway = createDecisionGateway({ onSettled() { if (expected === 'unknown') throw Error('observer lost acknowledgement'); } });
  const opened = gateway.open({ kind: 'storyteller', question: 'test', parse: value => {
    if (expected === 'rejected') throw Error('domain gate rejected');
    return value;
  } }).catch(() => {});
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  let reported!: (status: string) => void;
  const observed = new Promise<string>(resolve => { reported = resolve; });
  const control = createStorytellerControl(gateway, async (_decision, register) => {
    register!(reported);
    await pending;
    return 'answer';
  }, () => {});
  control.setMode('automated');
  control.pump();
  await Promise.resolve();
  if (expected === 'cancelled') control.setMode('human');
  complete();
  expect(await observed).toBe(expected);
  control.dispose();
  gateway.close();
  await opened;
});
