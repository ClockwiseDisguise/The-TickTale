import { expect, it } from 'vitest';
import * as protocol from '../src/index.js';

it('rejects old versions, removed journal requests and client-owned page sizing', () => {
  const request = { version: protocol.PROTOCOL_VERSION, kind: 'request', requestId: 'journal', type: 'session.journal', payload: { roomId: '100001', afterOffset: 0, epoch: 'game:seat2' } };
  expect(protocol.clientRequestSchema.safeParse(request).success).toBe(true);
  for (const changed of [{ version: 6 }, { type: 'session.log' }, { payload: { ...request.payload, limit: 500 } }, { payload: { roomId: '100001', afterOffset: 0 } }]) {
    expect(protocol.clientRequestSchema.safeParse({ ...request, ...changed }).success).toBe(false);
  }
});

it('rejects repeated chronological positions even with distinct entry ids', () => {
  const entry = { id: 'j1', seq: 1, day: 1, phase: 'day', category: 'process', audience: { kind: 'public' }, event: { type: 'game.started' } };
  expect(protocol.journalPageSchema.safeParse({
    entries: [entry, { ...entry, id: 'j2' }], head: 2, epoch: 'game:public', hasMore: false,
  }).success).toBe(false);
});

it('rejects unknown, secret or inconsistently addressed entries at the journal transport boundary', () => {
  const entry = { id: 'j1', seq: 1, day: 0, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: 2 },
    event: { type: 'information.received', recipientSeat: 2, channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } } };
  const page = (change: object) => ({ entries: [{ ...entry, ...change }], head: 1, epoch: 'game:seat2', hasMore: false });
  expect(protocol.journalPageSchema.safeParse(page({})).success).toBe(true);
  for (const change of [
    { event: { type: 'newAbilityEvent' } }, { event: { ...entry.event, secret: true } },
    { audience: { kind: 'seat', seat: 5 } }, { category: 'ruling' },
  ]) expect(protocol.journalPageSchema.safeParse(page(change)).success).toBe(false);
});
