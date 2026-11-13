import { expect, it } from 'vitest';
import * as protocol from '../src/index.js';
import { journalEntrySchema } from '@ticktale/core';

const entry = { id: 'j1', seq: 1, day: 0, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: 2 }, actorSeat: 5, event: { type: 'information.received', recipientSeat: 2, channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } } };
it('uses protocol v5 and exposes only canonical journal pages', () => {
  expect(protocol.PROTOCOL_VERSION).toBe(5);
  expect(protocol).toHaveProperty('journalPageSchema');
  expect(protocol).not.toHaveProperty('logSchema');
  const page = { entries: [entry], head: 1, epoch: 'game:seat2', hasMore: false };
  expect(protocol.journalPageSchema.parse(page)).toEqual(page);
  expect(protocol.journalPageSchema.shape.entries.element).toBe(journalEntrySchema);
});
it('rejects repeated chronological or delivery positions even with distinct ids', () => {
  const page = { entries: [entry, { ...entry, id: 'other-id' }], head: 2, epoch: 'game:seat2', hasMore: false };
  expect(protocol.journalPageSchema.safeParse(page).success).toBe(false);
});
it('rejects old version, removed request, unknown events and extra payload fields', () => {
  const request = { version: 5, kind: 'request', requestId: 'journal', type: 'session.journal', payload: { roomId: '100001', afterOffset: 0, epoch: 'game:seat2' } };
  expect(protocol.clientRequestSchema.safeParse(request).success).toBe(true);
  for (const changed of [{ version: 4 }, { type: 'session.log' }, { payload: { ...request.payload, limit: 500 } }, { payload: { roomId: '100001', afterOffset: 0 } }]) {
    expect(protocol.clientRequestSchema.safeParse({ ...request, ...changed }).success).toBe(false);
  }
  for (const changed of [{ event: { type: 'newAbilityEvent' } }, { event: { ...entry.event, secret: true } }, { audience: { kind: 'seat', seat: 5 } }, { category: 'ruling' }]) {
    expect(journalEntrySchema.safeParse({ ...entry, ...changed }).success).toBe(false);
  }
});
