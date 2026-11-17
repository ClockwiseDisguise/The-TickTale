import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, soloGameOperationSchema } from '../src/index.js';

it('accepts a fixed-player request and rejects simulation impersonation and manual time control', () => {
  const operation = { type: 'request', request: { version: PROTOCOL_VERSION, kind: 'request', requestId: 'r1',
    type: 'chat.send', payload: { roomId: '123456', channel: 'public', body: '我的线索是 1。' } } };
  expect(soloGameOperationSchema.safeParse(operation).success).toBe(true);
  expect(soloGameOperationSchema.safeParse({ ...operation, actorId: 'another-seat' }).success).toBe(false);
  expect(soloGameOperationSchema.safeParse({ type: 'snapshot', actorId: 'another-seat' }).success).toBe(false);
  expect(soloGameOperationSchema.safeParse({ type: 'advance', seconds: 60 }).success).toBe(false);
});

it('accepts only public typing without draft data', () => {
 expect(soloGameOperationSchema.safeParse({type: 'typing', channel: 'public'}).success).toBe(true);
 for (const extra of [{body:'draft'}, {draft:'secret'}, {actorId:'other'}, {channel:'direct'}]) expect(soloGameOperationSchema.safeParse({type:'typing', channel:'public', ...extra}).success).toBe(false);
});
