// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { isStoryteller } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'washerwoman-test', title: '洗衣妇测试', viewer: 'storyteller', demo: true, mode: 'created', profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
beforeEach(() => sessionStorage.clear());
function setup() {
  const adapter = createDemoAdapter(room);
  adapter.dispatch({ type: 'script', id: 'tb' });
  adapter.dispatch({ type: 'fill' });
  ['Washerwoman', 'Empath', 'Monk', 'Poisoner', 'Imp'].forEach((id, i) => adapter.dispatch({ type: 'preset', id: `s${i + 1}`, text: id }));
  adapter.dispatch({ type: 'distribute' });
  while (active(adapter)?.roleId !== 'Washerwoman') adapter.dispatch({ type: 'skip' });
  return adapter;
}
function active(adapter: ReturnType<typeof createDemoAdapter>) {
  const snapshot = adapter.getSnapshot();
  return isStoryteller(snapshot) ? snapshot.queue.find(item => item.status === 'active') : snapshot.myAction;
}
function playerView(player = 'demo-1') {
  sessionStorage.setItem(`ticktale.game.v3:${room.id}:player:${player}`, sessionStorage.getItem(`ticktale.game.v3:${room.id}:storyteller:host`)!);
  return createDemoAdapter({ ...room, viewer: 'player', profile: { ...room.profile, id: player } });
}

it('returns dependent choices and only sends a complete, permitted pair and role', () => {
  const adapter = setup();
  expect(active(adapter)?.informationChoice?.ready).toBe(false);
  expect(() => adapter.dispatch({ type: 'resolve' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', key: 'player1', id: 's2' });
  expect(active(adapter)?.informationChoice?.eligiblePlayers[1]).not.toContain('s2');
  expect(() => adapter.dispatch({ type: 'selectInformation', key: 'player2', id: 's2' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', key: 'player2', id: 's4' });
  expect(active(adapter)?.informationChoice?.eligibleRoles).toEqual(['Empath']);
  expect(() => adapter.dispatch({ type: 'selectInformation', key: 'role', id: 'Monk' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', key: 'role', id: 'Empath' });
  expect(active(adapter)?.informationChoice?.ready).toBe(true);
  const before = playerView().getSnapshot();
  expect(before.nightInformation).toEqual([]);
  expect(before.myAction).not.toHaveProperty('informationChoice');
  expect(before.myAction?.targets).toEqual([]);
  expect(before.myAction?.eligibleRoles).toEqual([]);
  adapter.dispatch({ type: 'resolve', actionId: active(adapter)!.id });
  const received = playerView().getSnapshot();
  expect(received.nightInformation?.[0]).toMatchObject({ playerIds: ['s2', 's4'], roleId: 'Empath', sourceRoleId: 'Washerwoman' });
  expect(received.nightInformation?.[0]?.text).toContain('中有一人是共情者');
  expect(playerView('demo-2').getSnapshot().nightInformation).toEqual([]);
  expect(() => adapter.dispatch({ type: 'resolve' })).toThrow();
  adapter.dispatch({ type: 'tick', now: Date.now() + 999999 });
  expect(playerView().getSnapshot().nightInformation).toHaveLength(1);
});

it('rejects player edits, stale selections and changes while disconnected', () => {
  const adapter = setup();
  expect(() => playerView().dispatch({ type: 'selectInformation', key: 'player1', id: 's2' })).toThrow();
  expect(() => adapter.dispatch({ type: 'selectInformation', actionId: 'old', key: 'player1', id: 's2' })).toThrow();
  adapter.dispatch({ type: 'toggleConnection' });
  expect(() => adapter.dispatch({ type: 'selectInformation', key: 'player1', id: 's2' })).toThrow();
});

it('recomputes demo permissions when the storyteller changes the actor state', () => {
  const adapter = setup();
  adapter.dispatch({ type: 'changeState', id: 's1', key: 'poisoned' });
  adapter.dispatch({ type: 'selectInformation', key: 'player1', id: 's4' });
  adapter.dispatch({ type: 'selectInformation', key: 'player2', id: 's5' });
  adapter.dispatch({ type: 'selectInformation', key: 'role', id: 'Monk' });
  expect(active(adapter)?.informationChoice?.ready).toBe(true);
  adapter.dispatch({ type: 'changeState', id: 's1', key: 'poisoned' });
  expect(active(adapter)?.informationChoice?.ready).toBe(false);
  expect(() => adapter.dispatch({ type: 'resolve' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', key: 'player1', id: '' });
  expect(active(adapter)?.informationChoice?.eligiblePlayers[0]).toContain('s3');
});
