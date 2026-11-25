import { expect, it } from 'vitest';
import { llmRequestListQuerySchema } from '../src/index.js';

it('validates bounded filtered trace pages and paired timestamp/attempt cursors', () => {
  expect(llmRequestListQuerySchema.parse({})).toEqual({ limit: 25 });
  const filters = { gameId: 'g', actorId: 'a', actorKind: 'storyteller', roleId: 'imp', task: 'storyteller', model: 'm', status: 'failed' };
  expect(llmRequestListQuerySchema.parse({ ...filters, seat: '2', limit: '100', startedFrom: '0', startedTo: '9',
    afterStartedAt: '4', afterAttemptId: 'attempt' })).toEqual({ ...filters, seat: 2, limit: 100, startedFrom: 0, startedTo: 9,
    afterStartedAt: 4, afterAttemptId: 'attempt' });
  for (const query of [{ limit: '0' }, { limit: '101' }, { afterAttemptId: 'a' }, { afterStartedAt: '0' },
    { startedFrom: '3', startedTo: '2' }, { seat: '0' }, { actorKind: 'human' }, { unexpected: 'value' }]) {
    expect(llmRequestListQuerySchema.safeParse(query).success).toBe(false);
  }
});
