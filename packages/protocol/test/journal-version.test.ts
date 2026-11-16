import { expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../src/version.js';
import { clientRequestSchema } from '../src/envelope.js';
it('rejects previous preparation contracts', () => {
  const request = { kind: 'request', requestId: 'delay', type: 'room.setDeliveryDelay', payload: { roomId: '123456', minSeconds: 0, maxSeconds: 0 } };
  expect(clientRequestSchema.safeParse({ ...request, version: PROTOCOL_VERSION }).success).toBe(true);
  expect(clientRequestSchema.safeParse({ ...request, version: 6 }).success).toBe(false);
});
