import { expect, it } from 'vitest';
import { snapshotSchema, decisionSchema, grimoireFormSchema, informationFormSchema } from '../src/index.js';

const ids = Array.from({ length: 49 }, (_, index) => index === 0 ? 'drunk' : `role${index}`);
const catalogue = ids.map(id => ({ id, name: id, enabled: true, team: 'townsfolk' as const, icon: id }));

it('快照承载扩展后的49个可用角色，同时保留列表大小边界', () => {
  expect(snapshotSchema.shape.roles.safeParse(catalogue).success).toBe(true);
  expect(snapshotSchema.shape.roles.safeParse(Array.from({ length: 101 }, () => catalogue[0]!)).success).toBe(false);
});

it('玩家角色选择、说书人信息与魔典共用完整剧本角色范围', () => {
  expect(decisionSchema.safeParse({ id: 'choice', kind: 'choose', type: 'chooseRole', prompt: '选择角色', ownerSeat: 1, canAnswer: true, candidates: [], min: 1, max: 1, roles: ids, pairs: [], allowNone: false }).success).toBe(true);
  expect(informationFormSchema.safeParse({ type: 'information', editable: true, targets: [2], value: { type: 'playerRole', player: { seat: 2 }, role: ids[1] }, shape: 'role', field: 'role', roles: ids }).success).toBe(true);
  expect(grimoireFormSchema.safeParse({ type: 'grimoire', editable: true, roles: ids, perceivedRoles: ids, players: [{ seat: 1, role: 'drunk', perceivedRole: ids[1], alignment: 'good', alive: true, drunk: true, poisoned: false, deadVoteAvailable: false }] }).success).toBe(true);
});
