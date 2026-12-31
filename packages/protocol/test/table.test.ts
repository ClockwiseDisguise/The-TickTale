import { expect, it } from 'vitest';
import { PROTOCOL_VERSION, clientRequestSchema, roomViewSchema } from '../src/index.js';

it('校验旅行者和传奇的类别、阵营及操作范围', () => {
  const accepts = (action: object) => clientRequestSchema.safeParse({
    version: PROTOCOL_VERSION, kind: 'request', requestId: 'test', type: 'room.tableAction',
    payload: { roomId: '123456', action },
  }).success;
  const admit = { kind: 'admit', role: 'judge', alignment: 'good', after: 2, accountId: 'guest' };
  expect(accepts(admit)).toBe(true);
  expect(accepts({ kind: 'fabled', roles: ['angel'] })).toBe(true);
  for (const action of [
    { ...admit, role: 'angel' }, { ...admit, alignment: 'unknown' }, { ...admit, seat: 6 },
    { kind: 'request', accountId: 'other' }, { kind: 'fabled', roles: ['judge'] },
    { kind: 'fabled', roles: ['angel', 'angel'] }, { kind: 'support', seat: 0, support: true },
  ]) expect(accepts(action)).toBe(false);
});

it('允许不连续的旅行者座号并要求座序、成员和身份一致', () => {
  const traveler = { seat: 7, id: 'traveler-1', accountId: 'guest', name: '旅客', role: 'judge' };
  const room = {
    id: '123456', title: '圆桌', status: 'playing', hostId: 'host', seatCount: 5,
    storyteller: { kind: 'human', accountId: 'host' }, memberLimit: 10, spectatorVisibility: 'public',
    members: [{ accountId: 'host', displayName: '说书人', seat: null, joinedAt: 1 },
      { accountId: 'guest', displayName: '旅客', seat: 7, joinedAt: 1 }],
    createdAt: 1, updatedAt: 2, version: 1,
  };
  const extras = { order: [1, 2, 7, 3, 4, 5], travelers: [traveler], fabled: ['angel'] };
  const exile = { seat: 7, proposer: 0, supporters: [1, 2], threshold: 3 };
  expect(roomViewSchema.parse({ ...room, extras: { ...extras, exile } }).extras?.order).toEqual(extras.order);
  expect(roomViewSchema.safeParse(room).success).toBe(false);
  for (const patch of [
    { order: [1, 2, 3, 4, 5] }, { order: [1, 2, 7, 3, 4, 7] }, { order: [1, 2, 8, 3, 4, 5] },
    { travelers: [{ ...traveler, accountId: 'other' }] }, { nextSeat: 7 }, { exile: { ...exile, supporters: [1, 1] } },
  ]) expect(roomViewSchema.safeParse({ ...room, extras: { ...extras, ...patch } }).success).toBe(false);
});
