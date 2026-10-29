// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { isStoryteller } from '../src/features/game/model';
import type { GameAdapter } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'night-targets-setup', title: '夜间流程', viewer: 'storyteller', demo: true, mode: 'created', profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
const key = (viewer: string, id: string) => `ticktale.game.v3:${room.id}:${viewer}:${id}`;
beforeEach(() => sessionStorage.clear());
function host(adapter: GameAdapter) { const state = adapter.getSnapshot(); if (!isStoryteller(state)) throw new Error('Expected storyteller'); return state; }
function active(adapter: GameAdapter) { return host(adapter).queue.find(item => ['active', 'delegated'].includes(item.status)); }
function setup(roles: string[], distribute = true) {
  const adapter = createDemoAdapter(room); adapter.dispatch({ type: 'script', id: 'tb' });
  while (host(adapter).seats.length < roles.length) adapter.dispatch({ type: 'addSeat' });
  adapter.dispatch({ type: 'fill' });
  host(adapter).seats.forEach((seat, i) => adapter.dispatch({ type: 'preset', id: seat.id, text: roles[i] }));
  if (distribute) adapter.dispatch({ type: 'distribute' });
  return adapter;
}
function advance(adapter: GameAdapter, roleId: string) {
  for (let i = 0; i < 30; i++) { const action = active(adapter); if (!action) break; if (action.roleId === roleId) return action; adapter.dispatch({ type: action.stage === 'information' ? 'ack' : 'skip' }); }
  throw new Error(`Missing ${roleId}`);
}
function player(adapter: GameAdapter, seatId: string) {
  const id = host(adapter).seats.find(item => item.id === seatId)!.playerId!;
  sessionStorage.setItem(key('player', id), sessionStorage.getItem(key('storyteller', 'host'))!);
  return { adapter: createDemoAdapter({ ...room, viewer: 'player', profile: { ...room.profile, id } }), id };
}
function returnToHost(id: string) { sessionStorage.setItem(key('storyteller', 'host'), sessionStorage.getItem(key('player', id))!); return createDemoAdapter(room); }

it.each(['Poisoner', 'Butler', 'Monk'])('%s submits one target and completes without a storyteller verdict', roleId => {
  let adapter = setup(['Monk', 'Empath', 'Chef', 'Butler', 'Poisoner', 'Imp']);
  if (roleId === 'Monk') {
    adapter.dispatch({ type: 'demoDawn' }); adapter.dispatch({ type: 'nominations' }); adapter.dispatch({ type: 'endNominations' }); adapter.dispatch({ type: 'execute', yes: false }); adapter.dispatch({ type: 'night' });
  }
  const action = advance(adapter, roleId); const target = host(adapter).seats.find(item => item.id !== action.actorId)!;
  const view = player(adapter, action.actorId);
  expect(() => view.adapter.dispatch({ type: 'submitAction', actionId: action.id, ids: [] })).toThrow();
  if (roleId !== 'Poisoner') expect(() => view.adapter.dispatch({ type: 'submitAction', actionId: action.id, ids: [action.actorId] })).toThrow();
  view.adapter.dispatch({ type: 'submitAction', actionId: action.id, ids: [target.id] });
  expect(view.adapter.getSnapshot().myAction?.id).not.toBe(action.id);
  adapter = returnToHost(view.id);
  expect(host(adapter).queue.find(item => item.id === action.id)).toMatchObject({ targets: [target.id], status: 'done', stage: 'complete' });
  expect(host(adapter).logs.some(log => log.text.includes(target.name!) && log.text.includes('目标'))).toBe(true);
  expect(host(adapter).logs.filter(log => log.public).some(log => log.text.includes('目标'))).toBe(false);
  if (roleId === 'Poisoner') expect(host(adapter).secretSeats.find(item => item.id === target.id)?.poisoned).toBe(true);
});

it('requires the storyteller to configure an eligible drunk perception before distribution', () => {
  const adapter = setup(['Drunk', 'Monk', 'Empath', 'Chef', 'Poisoner', 'Imp'], false); const id = host(adapter).seats[0]!.id;
  expect(host(adapter).checklist.every(item => item.done)).toBe(false);
  expect(() => adapter.dispatch({ type: 'distribute' })).toThrow();
  expect(() => adapter.dispatch({ type: 'presetDrunkRole', id, text: 'Imp' })).toThrow();
  expect(() => adapter.dispatch({ type: 'presetDrunkRole', id, text: 'Monk' })).toThrow();
  adapter.dispatch({ type: 'presetDrunkRole', id, text: 'Washerwoman' });
  expect(host(adapter).secretSeats[0]).toMatchObject({ presetRole: 'Drunk', presetPerceivedRole: 'Washerwoman' });
  expect(host(adapter).checklist.every(item => item.done)).toBe(true);
  adapter.dispatch({ type: 'distribute' });
  expect(host(adapter).secretSeats[0]).toMatchObject({ trueRole: 'Drunk', perceivedRole: 'Washerwoman' });
  const view = player(adapter, id).adapter;
  expect(view.getSnapshot().myRole?.roleId).toBe('Washerwoman');
  expect(JSON.stringify(view.getSnapshot())).not.toMatch(/Drunk|presetPerceivedRole|drunkRoleChoices|trueRole/);
  expect(() => adapter.dispatch({ type: 'presetDrunkRole', id, text: 'Slayer' })).toThrow();
});

it('preserves existing presets and drunk perception when adding a blank seat, including after reload', () => {
  const adapter = setup(['Drunk', 'Monk', 'Empath', 'Chef', 'Poisoner', 'Imp'], false);
  adapter.dispatch({ type: 'presetDrunkRole', id: 's1', text: 'Washerwoman' });
  const before = host(adapter);
  adapter.dispatch({ type: 'addSeat' });
  const after = host(adapter);
  expect(after.seats).toHaveLength(7);
  expect(after.seats.slice(0, 6)).toEqual(before.seats);
  expect(after.secretSeats.slice(0, 6)).toEqual(before.secretSeats);
  expect(after.seats[6]).toMatchObject({ number: 7, playerId: undefined });
  expect(after.secretSeats[6]?.presetRole).toBeUndefined();
  expect(after.secretSeats[6]?.presetPerceivedRole).toBeUndefined();
  expect(after.distribution?.current).toEqual({ townsfolk: 3, outsider: 1, minion: 1, demon: 1 });
  expect(after.distribution?.target).toEqual({ townsfolk: 5, outsider: 0, minion: 1, demon: 1 });
  expect(() => adapter.dispatch({ type: 'distribute' })).toThrow();
  const restored = createDemoAdapter(room);
  expect(host(restored).secretSeats.slice(0, 6)).toEqual(before.secretSeats);
  expect(() => restored.dispatch({ type: 'preset', id: after.seats[6]!.id, text: 'Monk' })).toThrow('已经分配');
});

it('invalidates a drunk perception when it becomes an in-play role', () => {
  const adapter = setup(['Drunk', 'Monk', 'Empath', 'Chef', 'Poisoner', 'Imp'], false); const seats = host(adapter).seats;
  adapter.dispatch({ type: 'presetDrunkRole', id: seats[0]!.id, text: 'Washerwoman' });
  adapter.dispatch({ type: 'preset', id: seats[1]!.id, text: 'Washerwoman' });
  expect(host(adapter).secretSeats[0]).not.toHaveProperty('presetPerceivedRole', 'Washerwoman');
  expect(host(adapter).checklist.every(item => item.done)).toBe(false);
  expect(() => adapter.dispatch({ type: 'distribute' })).toThrow();
});

it('sends the first-night recognition to every minion before revealing minions to the demon', () => {
  const adapter = setup(['Monk', 'Empath', 'Chef', 'Slayer', 'Mayor', 'Soldier', 'Virgin', 'Poisoner', 'Spy', 'Imp']);
  const seats = host(adapter).seats; const minions = seats.slice(7, 9).map(item => item.id); const demonId = seats[9]!.id;
  expect(host(adapter).queue.slice(0, 3).map(item => item.roleId)).toEqual(['__minions', '__demon', '__bluffs']);
  expect(active(adapter)?.recognition).toMatchObject({ recipientIds: minions, playerIds: [demonId] });
  for (const id of [...minions, demonId]) expect(player(adapter, id).adapter.getSnapshot().nightInformation).toEqual([]);
  const firstId = active(adapter)!.id;
  adapter.dispatch({ type: 'resolve', actionId: firstId });
  for (const id of minions) expect(player(adapter, id).adapter.getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: '__minions', playerIds: [demonId] });
  expect(player(adapter, demonId).adapter.getSnapshot().nightInformation).toEqual([]);
  expect(active(adapter)?.recognition).toMatchObject({ recipientIds: [demonId], playerIds: minions });
  expect(() => adapter.dispatch({ type: 'resolve', actionId: firstId })).toThrow('过期');
  adapter.dispatch({ type: 'resolve' });
  expect(player(adapter, demonId).adapter.getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: '__demon', playerIds: minions });
  expect(player(adapter, seats[0]!.id).adapter.getSnapshot().nightInformation).toEqual([]);
  const bluffs = active(adapter)!;
  adapter.dispatch({ type: 'submitAction', ids: [], roleIds: bluffs.eligibleRoles.slice(0, 3) }); adapter.dispatch({ type: 'resolve' });
  expect(player(adapter, demonId).adapter.getSnapshot().nightInformation?.[1]).toMatchObject({ sourceRoleId: '__bluffs', roleIds: bluffs.eligibleRoles.slice(0, 3) });
});

it('also queues mutual recognition for a five-player first night', () => {
  const adapter = setup(['Monk', 'Empath', 'Chef', 'Poisoner', 'Imp']);
  expect(active(adapter)?.roleId).toBe('__minions');
});

it('finishes a restored legacy direct-target decision instead of waiting for a removed verdict control', () => {
  const adapter = setup(['Monk', 'Empath', 'Chef', 'Poisoner', 'Imp']); const action = advance(adapter, 'Poisoner');
  const saved = JSON.parse(sessionStorage.getItem(key('storyteller', 'host'))!);
  Object.assign(saved.queue.find((item: { id: string }) => item.id === action.id), { stage: 'decision', targets: [action.actorId], deadline: undefined });
  sessionStorage.setItem(key('storyteller', 'host'), JSON.stringify(saved));
  const restored = createDemoAdapter(room);
  expect(host(restored).queue.find(item => item.id === action.id)?.status).toBe('done');
  expect(host(restored).secretSeats.find(item => item.id === action.actorId)?.poisoned).toBe(true);
  expect(host(restored).logs.find(log => log.text.includes('目标'))?.text).not.toContain('未生效');
});

it('restores an old combined demon action as recognition followed by the preserved bluff selection', () => {
  setup(['Monk', 'Empath', 'Chef', 'Poisoner', 'Imp']);
  const saved = JSON.parse(sessionStorage.getItem(key('storyteller', 'host'))!);
  saved.queue = saved.queue.filter((item: { roleId: string }) => item.roleId !== '__bluffs');
  Object.assign(saved.queue[0], { status: 'done', stage: 'complete' });
  Object.assign(saved.queue[1], { status: 'active', mode: 'M3', stage: 'choose', roleCount: 3, eligibleRoles: ['Washerwoman', 'Librarian', 'Investigator'], roleTargets: ['Washerwoman', 'Librarian', 'Investigator'] });
  sessionStorage.setItem(key('storyteller', 'host'), JSON.stringify(saved));
  const restored = createDemoAdapter(room);
  expect(active(restored)).toMatchObject({ roleId: '__demon', stage: 'decision' });
  restored.dispatch({ type: 'resolve' });
  expect(active(restored)).toMatchObject({ roleId: '__bluffs', stage: 'choose', roleTargets: ['Washerwoman', 'Librarian', 'Investigator'] });
  expect(player(restored, host(restored).seats[4]!.id).adapter.getSnapshot().nightInformation).toHaveLength(1);
  const again = createDemoAdapter(room);
  expect(host(again).queue.filter(item => item.roleId === '__demon')).toHaveLength(1);
});

it('adds missing recognition to an older small first-night snapshot without losing its pending action', () => {
  setup(['Monk', 'Empath', 'Chef', 'Poisoner', 'Imp']);
  const saved = JSON.parse(sessionStorage.getItem(key('storyteller', 'host'))!);
  saved.queue = saved.queue.filter((item: { roleId: string }) => !item.roleId.startsWith('__'));
  saved.queue[0].status = 'active'; const pendingId = saved.queue[0].id;
  sessionStorage.setItem(key('storyteller', 'host'), JSON.stringify(saved));
  const restored = createDemoAdapter(room);
  expect(host(restored).queue.slice(0, 3).map(item => item.roleId)).toEqual(['__minions', '__demon', '__bluffs']);
  expect(active(restored)?.roleId).toBe('__minions');
  expect(host(restored).queue.find(item => item.id === pendingId)).toMatchObject({ status: 'waiting', stage: 'choose' });
  expect(host(createDemoAdapter(room)).queue.filter(item => item.roleId === '__minions')).toHaveLength(1);
});

it('refreshes legacy bluff permissions and rejects a drunk cognitive role', () => {
  const adapter = setup(['Drunk', 'Monk', 'Empath', 'Chef', 'Poisoner', 'Imp'], false);
  adapter.dispatch({ type: 'presetDrunkRole', id: host(adapter).seats[0]!.id, text: 'Washerwoman' }); adapter.dispatch({ type: 'distribute' });
  const saved = JSON.parse(sessionStorage.getItem(key('storyteller', 'host'))!);
  saved.queue = saved.queue.filter((item: { roleId: string }) => item.roleId !== '__bluffs');
  Object.assign(saved.queue[0], { status: 'done', stage: 'complete' });
  Object.assign(saved.queue[1], { status: 'active', mode: 'M3', stage: 'decision', roleCount: 3, eligibleRoles: ['Washerwoman', 'Librarian', 'Investigator'], roleTargets: ['Washerwoman', 'Librarian', 'Investigator'] });
  sessionStorage.setItem(key('storyteller', 'host'), JSON.stringify(saved));
  const restored = createDemoAdapter(room); restored.dispatch({ type: 'resolve' });
  const bluffs = active(restored)!;
  expect(bluffs.eligibleRoles).not.toContain('Washerwoman');
  expect(bluffs.roleTargets).not.toContain('Washerwoman');
  expect(bluffs.stage).toBe('choose');
});
