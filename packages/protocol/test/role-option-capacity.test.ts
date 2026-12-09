import { expect, it } from 'vitest';
import { snapshotSchema, decisionSchema, grimoireFormSchema, informationFormSchema } from '../src/index.js';
import { createOfficialRegistry } from '../../characters/src/registry.js';

const ids = Array.from({ length: 117 }, (_, index) => index === 0 ? 'drunk' : `role${index}`);
const catalogue = ids.map(id => ({ id, name: id, enabled: true, team: 'townsfolk' as const, icon: id }));

it('官方角色目录及其完整镇民候选集可通过协议校验',()=>{
  const registry=createOfficialRegistry(),expanded=registry.all(),townsfolk=registry.byTeam('townsfolk').map(role=>role.id);
  expect(townsfolk.length).toBeGreaterThan(30);
  expect(snapshotSchema.shape.roles.safeParse(expanded.map(role=>({id:role.id,name:role.id,enabled:true,team:role.team,icon:role.id}))).success).toBe(true);
  expect(decisionSchema.safeParse({id:'wide-pair',kind:'storyteller',type:'pairInformation',prompt:'角色信息',canAnswer:true,candidates:[1,2],min:1,max:1,roles:townsfolk,pairs:[{first:1,second:2,roles:townsfolk}],allowNone:false}).success).toBe(true);
});

it('快照承载扩展后的117个可用角色，同时保留列表大小边界', () => {
  expect(snapshotSchema.shape.roles.safeParse(catalogue).success).toBe(true);
  expect(snapshotSchema.shape.roles.safeParse(Array.from({ length: 201 }, () => catalogue[0]!)).success).toBe(false);
});

it('玩家角色选择、说书人信息与魔典共用完整剧本角色范围', () => {
  expect(decisionSchema.safeParse({ id: 'choice', kind: 'choose', type: 'chooseRole', prompt: '选择角色', ownerSeat: 1, canAnswer: true, candidates: [], min: 1, max: 1, roles: ids, pairs: [], allowNone: false }).success).toBe(true);
  expect(decisionSchema.safeParse({ id: 'pair', kind: 'storyteller', type: 'pairInformation', prompt: '角色信息', canAnswer: true, candidates: [1, 2], min: 1, max: 1, roles: ids, pairs: [{ first: 1, second: 2, roles: ids }], allowNone: false }).success).toBe(true);
  expect(informationFormSchema.safeParse({ type: 'information', editable: true, targets: [2], value: { type: 'playerRole', player: { seat: 2 }, role: ids[1] }, shape: 'role', field: 'role', roles: ids }).success).toBe(true);
  expect(grimoireFormSchema.safeParse({ type: 'grimoire', editable: true, roles: ids, perceivedRoles: ids, perceptionRoles:{drunk:ids}, players: [{ seat: 1, role: 'drunk', perceivedRole: ids[1], alignment: 'good', alive: true, drunk: true, poisoned: false, deadVoteAvailable: false }] }).success).toBe(true);
});
