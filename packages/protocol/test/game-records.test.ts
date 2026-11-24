import { expect, it } from 'vitest';
import * as protocol from '../src/index.js';

it('validates archive paging, filters and paired cursors', () => {
  expect(protocol.gameRecordListQuerySchema.parse({})).toEqual({ limit: 25 });
  expect(protocol.gameRecordEventsQuerySchema.parse({})).toEqual({ limit: 100 });
  expect(protocol.gameRecordEventsQuerySchema.parse({ limit: '2', afterOrder: '0', scope: 'visible' })).toEqual({
    limit: 2, afterOrder: 0, scope: 'visible',
  });
  expect(protocol.gameRecordListQuerySchema.safeParse({ afterAt: '5' }).success).toBe(false);
  expect(protocol.gameRecordListQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  expect(protocol.gameRecordListQuerySchema.safeParse({ source: 'private' }).success).toBe(false);
  expect(protocol.gameRecordEventsQuerySchema.safeParse({ scope: 'visible' }).success).toBe(false);
  expect(protocol.gameRecordEventsQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
});
