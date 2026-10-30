// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { settleDemoVote } from './vote-helpers';
import { isStoryteller } from '../src/features/game/model';
import type { GameAdapter, NightAction } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'night-information', title: '夜晚信息测试', viewer: 'storyteller', demo: true, mode: 'created', profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
beforeEach(() => sessionStorage.clear());
function hostState(adapter: GameAdapter) { const state = adapter.getSnapshot(); if (!isStoryteller(state)) throw new Error('Expected storyteller'); return state; }
function active(adapter: GameAdapter) { return hostState(adapter).queue.find(action => ['active', 'delegated'].includes(action.status)); }
function setup(roles: string[]) {
  const adapter = createDemoAdapter(room);
  adapter.dispatch({ type: 'script', id: 'tb' });
  while (hostState(adapter).seats.length < roles.length) adapter.dispatch({ type: 'addSeat' });
  adapter.dispatch({ type: 'fill' });
  hostState(adapter).seats.forEach((seat, index) => adapter.dispatch({ type: 'preset', id: seat.id, text: roles[index] }));
  adapter.dispatch({ type: 'distribute' }); return adapter;
}
function advance(adapter: GameAdapter, roleId: string): NightAction {
  for (let index = 0; index < 30; index++) {
    const action = active(adapter); if (!action) break;
    if (action.roleId === roleId) return action;
    adapter.dispatch({ type: action.stage === 'information' ? 'ack' : 'skip' });
  }
  throw new Error(`No active ${roleId}`);
}
function playerView(adapter: GameAdapter, actorId: string) {
  const playerId = hostState(adapter).seats.find(seat => seat.id === actorId)!.playerId!;
  sessionStorage.setItem(`ticktale.game.v3:${room.id}:player:${playerId}`, sessionStorage.getItem(`ticktale.game.v3:${room.id}:storyteller:host`)!);
  return createDemoAdapter({ ...room, viewer: 'player', profile: { ...room.profile, id: playerId } });
}
function submitAsPlayer(adapter: GameAdapter, ids: string[]) {
  const action = active(adapter)!;
  const player = playerView(adapter, action.actorId);
  player.dispatch({ type: 'submitAction', actionId: action.id, ids });
  const playerId = hostState(adapter).seats.find(seat => seat.id === action.actorId)!.playerId!;
  sessionStorage.setItem(`ticktale.game.v3:${room.id}:storyteller:host`, sessionStorage.getItem(`ticktale.game.v3:${room.id}:player:${playerId}`)!);
  return createDemoAdapter(room);
}
function enabled(action: NightAction) { return action.answerChoice?.options.filter(option => option.enabled).map(option => option.id); }
function finishNight(adapter: GameAdapter) {
  for (let index = 0; active(adapter) && index < 30; index++) adapter.dispatch({ type: active(adapter)!.stage === 'information' ? 'ack' : 'skip' });
  adapter.dispatch({ type: 'dawn' });
}
function execute(adapter: GameAdapter, targetId?: string, dies = true) {
  adapter.dispatch({ type: 'nominations' });
  if (targetId) {
    adapter.dispatch({ type: 'demoNominate', actorId: hostState(adapter).seats[0]!.id, id: targetId });
    adapter.dispatch({ type: 'startVote' });
    for (const _ of hostState(adapter).seats) settleDemoVote(adapter, true);
  }
  adapter.dispatch({ type: 'endNominations' }); adapter.dispatch({ type: 'execute', yes: dies });
  adapter.dispatch({ type: 'night' });
}

it.each([
  ['Librarian', ['Librarian', 'Empath', 'Monk', 'Saint', 'Poisoner', 'Imp'], 3, 4, 'Saint'],
  ['Investigator', ['Investigator', 'Empath', 'Monk', 'Poisoner', 'Imp'], 3, 4, 'Poisoner'],
] as const)('%s uses two players and its permitted category, with private delivery', (roleId, roles, first, second, character) => {
  const adapter = setup([...roles]); const action = advance(adapter, roleId); const seats = hostState(adapter).seats;
  adapter.dispatch({ type: 'selectInformation', key: 'player1', id: seats[first]!.id });
  adapter.dispatch({ type: 'selectInformation', key: 'player2', id: seats[second]!.id });
  expect(active(adapter)?.informationChoice?.eligibleRoles).toEqual([character]);
  expect(() => adapter.dispatch({ type: 'selectInformation', key: 'role', id: 'Monk' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', key: 'role', id: character });
  expect(playerView(adapter, action.actorId).getSnapshot().nightInformation).toEqual([]);
  expect(playerView(adapter, action.actorId).getSnapshot().myAction).not.toHaveProperty('informationChoice');
  adapter.dispatch({ type: 'resolve', actionId: action.id });
  expect(playerView(adapter, action.actorId).getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: roleId, roleId: character, playerIds: [seats[first]!.id, seats[second]!.id] });
  expect(playerView(adapter, seats[second]!.id).getSnapshot().nightInformation).toEqual([]);
});

it('lets the librarian send the supplied no-outsiders result without fabricating a role', () => {
  const adapter = setup(['Librarian', 'Empath', 'Monk', 'Poisoner', 'Imp']); advance(adapter, 'Librarian');
  expect(active(adapter)?.informationChoice?.allowNone).toBe(true);
  adapter.dispatch({ type: 'selectInformation', key: 'none', yes: true }); adapter.dispatch({ type: 'resolve' });
  const info = playerView(adapter, hostState(adapter).seats[0]!.id).getSnapshot().nightInformation?.[0];
  expect(info).toMatchObject({ playerIds: [], empty: true, text: '没有外来者在场。' });
  expect(info?.roleId).toBeUndefined();
});

it('requires an explicit permitted empath number and revalidates after state changes', () => {
  const adapter = setup(['Empath', 'Monk', 'Slayer', 'Poisoner', 'Imp']); const action = advance(adapter, 'Empath');
  expect(enabled(action)).toEqual(['1']);
  expect(() => adapter.dispatch({ type: 'resolve' })).toThrow();
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: '0' })).toThrow();
  adapter.dispatch({ type: 'selectAnswer', id: '1' });
  const player = playerView(adapter, action.actorId);
  expect(player.getSnapshot().myAction).not.toHaveProperty('answerChoice');
  expect(player.getSnapshot().myAction).not.toHaveProperty('answerId');
  expect(() => player.dispatch({ type: 'selectAnswer', id: '1' })).toThrow();
  adapter.dispatch({ type: 'changeState', id: action.actorId, key: 'poisoned' });
  expect(enabled(active(adapter)!)).toEqual(['0', '1', '2']);
  adapter.dispatch({ type: 'selectAnswer', id: '0' });
  adapter.dispatch({ type: 'changeState', id: action.actorId, key: 'poisoned' });
  expect(active(adapter)?.answerChoice?.ready).toBe(false);
  expect(() => adapter.dispatch({ type: 'resolve' })).toThrow();
  adapter.dispatch({ type: 'selectAnswer', id: '1' }); adapter.dispatch({ type: 'resolve' });
  expect(playerView(adapter, action.actorId).getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: 'Empath', value: 1 });
});

it('sends a zero empath result as real information', () => {
  const adapter = setup(['Monk', 'Empath', 'Slayer', 'Poisoner', 'Imp']); const action = advance(adapter, 'Empath');
  expect(enabled(action)).toEqual(['0']);
  adapter.dispatch({ type: 'selectAnswer', id: '0' }); adapter.dispatch({ type: 'resolve' });
  expect(playerView(adapter, action.actorId).getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: 'Empath', value: 0 });
});

it('sends a false fortune-teller result and keeps the unchosen setup player private', () => {
  let adapter = setup(['Fortuneteller', 'Empath', 'Monk', 'Poisoner', 'Imp']); const seats = hostState(adapter).seats;
  advance(adapter, 'Fortuneteller'); adapter.dispatch({ type: 'selectAnswer', id: seats[1]!.id }); adapter.dispatch({ type: 'resolve' });
  adapter = submitAsPlayer(adapter, [seats[0]!.id, seats[2]!.id]);
  expect(enabled(active(adapter)!)).toEqual(['no']);
  adapter.dispatch({ type: 'selectAnswer', id: 'no' }); adapter.dispatch({ type: 'resolve' });
  expect(playerView(adapter, seats[0]!.id).getSnapshot().nightInformation?.[0]).toMatchObject({ value: false, playerIds: [seats[0]!.id, seats[2]!.id] });
});

it('places a private red-herring setup immediately before first-night fortune telling and retains it next night', () => {
  let adapter = setup(['Fortuneteller', 'Empath', 'Monk', 'Poisoner', 'Imp']); const state = hostState(adapter); const seats = state.seats;
  const at = state.queue.findIndex(action => action.roleId === 'Fortuneteller' && !action.setup);
  expect(state.queue[at - 1]).toMatchObject({ roleId: 'Fortuneteller', setup: 'redHerring' });
  const setupAction = advance(adapter, 'Fortuneteller');
  expect(playerView(adapter, setupAction.actorId).getSnapshot().myAction).toBeUndefined();
  expect(() => adapter.dispatch({ type: 'skip' })).toThrow();
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: seats[4]!.id })).toThrow();
  adapter.dispatch({ type: 'selectAnswer', id: seats[1]!.id }); adapter.dispatch({ type: 'resolve' });
  expect(active(adapter)).toMatchObject({ roleId: 'Fortuneteller', stage: 'choose' });
  expect(playerView(adapter, setupAction.actorId).getSnapshot().nightInformation).toEqual([]);
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: 'yes', actionId: setupAction.id })).toThrow('过期');
  adapter = submitAsPlayer(adapter, [seats[1]!.id, seats[2]!.id]);
  expect(enabled(active(adapter)!)).toEqual(['yes']);
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: 'no' })).toThrow();
  adapter.dispatch({ type: 'selectAnswer', id: 'yes' }); adapter.dispatch({ type: 'resolve' });
  const own = playerView(adapter, setupAction.actorId).getSnapshot();
  expect(own.nightInformation?.[0]).toMatchObject({ sourceRoleId: 'Fortuneteller', playerIds: [seats[1]!.id, seats[2]!.id], value: true });
  expect(JSON.stringify(own)).not.toContain('redHerring');
  finishNight(adapter); execute(adapter);
  expect(hostState(adapter).queue.some(action => action.setup)).toBe(false);
  advance(adapter, 'Fortuneteller');
  adapter = submitAsPlayer(adapter, [seats[1]!.id, seats[2]!.id]);
  expect(enabled(active(adapter)!)).toEqual(['yes']);
});

it.each([true, false])('undertaker acts from night two and reports actual execution death (%s)', dies => {
  const adapter = setup(['Undertaker', 'Empath', 'Monk', 'Poisoner', 'Imp']);
  expect(hostState(adapter).queue.some(action => action.roleId === 'Undertaker')).toBe(false);
  const seats = hostState(adapter).seats; finishNight(adapter); execute(adapter, seats[1]!.id, dies);
  const action = advance(adapter, 'Undertaker');
  expect(hostState(adapter).round).toBe(2);
  expect(enabled(action)).toEqual([dies ? 'Empath' : 'none']);
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: 'Imp' })).toThrow();
  adapter.dispatch({ type: 'selectAnswer', id: dies ? 'Empath' : 'none' }); adapter.dispatch({ type: 'resolve' });
  const info = playerView(adapter, action.actorId).getSnapshot().nightInformation?.[0];
  expect(info).toMatchObject({ sourceRoleId: 'Undertaker', round: 2, ...(dies ? { roleId: 'Empath' } : { empty: true }) });
});

it('rejects stale and paused answer commands', () => {
  const adapter = setup(['Empath', 'Monk', 'Slayer', 'Poisoner', 'Imp']); advance(adapter, 'Empath');
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: '1', actionId: 'old' })).toThrow('过期');
  adapter.dispatch({ type: 'toggleConnection' });
  expect(() => adapter.dispatch({ type: 'selectAnswer', id: '1' })).toThrow('暂停');
});

it.each(['choose', 'decision'])('restores an older fortune-teller %s action by inserting the missing private setup once', stage => {
  let adapter = setup(['Fortuneteller', 'Empath', 'Monk', 'Poisoner', 'Imp']); const seats = hostState(adapter).seats;
  advance(adapter, 'Fortuneteller'); adapter.dispatch({ type: 'selectAnswer', id: seats[1]!.id }); adapter.dispatch({ type: 'resolve' });
  if (stage === 'decision') adapter = submitAsPlayer(adapter, [seats[1]!.id, seats[2]!.id]);
  const storageKey = `ticktale.game.v3:${room.id}:storyteller:host`;
  const old = JSON.parse(sessionStorage.getItem(storageKey)!);
  delete old.redHerrings; old.queue = old.queue.filter((action: NightAction) => !action.setup);
  sessionStorage.setItem(storageKey, JSON.stringify(old));
  let restored = createDemoAdapter(room);
  expect(active(restored)).toMatchObject({ setup: 'redHerring', stage: 'decision' });
  expect(hostState(createDemoAdapter(room)).queue.filter(action => action.setup)).toHaveLength(1);
  restored.dispatch({ type: 'selectAnswer', id: seats[1]!.id }); restored.dispatch({ type: 'resolve' });
  expect(active(restored)?.stage).toBe(stage);
  if (stage === 'choose') restored = submitAsPlayer(restored, [seats[1]!.id, seats[2]!.id]);
  expect(enabled(active(restored)!)).toEqual(['yes']);
});

it('preserves a pending legacy information result as a receipt without duplicate delivery', () => {
  const adapter = setup(['Empath', 'Monk', 'Slayer', 'Poisoner', 'Imp']); const action = advance(adapter, 'Empath');
  adapter.dispatch({ type: 'selectAnswer', id: '1' }); adapter.dispatch({ type: 'resolve' });
  const storageKey = `ticktale.game.v3:${room.id}:storyteller:host`;
  const old = JSON.parse(sessionStorage.getItem(storageKey)!); delete old.nightInformation;
  sessionStorage.setItem(storageKey, JSON.stringify(old));
  let restored = createDemoAdapter(room);
  expect(playerView(restored, action.actorId).getSnapshot().nightInformation).toHaveLength(1);
  expect(playerView(restored, action.actorId).getSnapshot().nightInformation?.[0]?.text).toBe(old.queue.find((item: NightAction) => item.id === action.id).result);
  expect(playerView(createDemoAdapter(room), action.actorId).getSnapshot().nightInformation).toHaveLength(1);
});

it('does not block the queue on setup for a fortune teller who died earlier that night', () => {
  let adapter = setup(['Fortuneteller', 'Empath', 'Monk', 'Poisoner', 'Imp']);
  adapter.dispatch({ type: 'changeState', id: hostState(adapter).seats[0]!.id, key: 'alive' });
  finishNight(adapter);
  expect(hostState(adapter).queue.filter(action => action.roleId === 'Fortuneteller').every(action => action.status === 'skipped')).toBe(true);
});
