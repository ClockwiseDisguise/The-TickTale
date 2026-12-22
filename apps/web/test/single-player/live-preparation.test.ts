// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { LiveDraft, SimulationOperation, SimulationState } from '@ticktale/protocol';
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { SimulationSession } from '../../src/features/single-player/session';
import { HttpFailure } from '../../src/shared/network';
import { networkSnapshot, room, setup } from '../fixtures/snapshots';

const draft: LiveDraft = {
  seatCount: 7, seatIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'],
  script: { ...setup.script, name: '已保存的剧本', maxPlayers: 7, roles: [...setup.script.roles, 'monk'] },
  times: { night: 45, chat: 180, nomination: 30, debate: 60, vote: 5 },
  rolePresets: [{ seat: 2, role: 'imp' }],
};
function live(version: number, liveDraft = draft): SimulationState {
  const snapshot = networkSnapshot();
  // 角色目录与保存的七人剧本一致，确保恶魔有三个场外善良角色可选。
  snapshot.roles = [...snapshot.roles, { id: 'monk', name: '僧侣', icon: 'Monk', team: 'townsfolk', enabled: true }];
  return {
    id: 'sim', mode: 'live-storytelling', hostId: 'host', actors: [], tasks: [], clockNow: 1, snapshot,
    liveDraft, liveSave: { id: 'slot', version, name: '周三', scriptName: '已保存的剧本', seatCount: 7, phase: '准备中', finished: false, createdAt: 1, updatedAt: 1 },
  };
}

it('loads preparation from the server, saves edits together and skips unchanged polls and tab storage', async () => {
  let state = live(1);
  const writes: LiveDraft[] = [];
  const session = new SimulationSession(state, async (_, op) => {
    if (op.type === 'prepare') {
      writes.push(op.draft);
      state = live(2, op.draft);
    }
    return { state };
  });
  const adapter = createRemoteAdapter(room, undefined, {
    liveStorytelling: true, connectionFactory: session.connectionFactory('host'),
    readPreparation: session.readPreparation, savePreparation: session.savePreparation,
  });
  adapter.subscribe(() => {});
  await session.refresh();
  expect(adapter.getSnapshot()).toMatchObject({ script: { name: draft.script!.name }, times: { chat: 180 } });
  expect(writes).toHaveLength(0);
  adapter.dispatch({ type: 'time', key: 'chat', value: 120 });
  adapter.dispatch({ type: 'preset', id: '1', text: 'Washerwoman' });
  await session.flushPreparation();
  await session.refresh();
  expect(writes).toEqual([{ ...draft, times: { ...draft.times, chat: 120 }, rolePresets: [{ seat: 1, role: 'washerwoman' }, ...draft.rolePresets] }]);
  expect(sessionStorage.length).toBe(0);
  adapter.dispose?.();
  session.dispose();
});

it('uses each acknowledged version for queued edits, room requests, slot updates and restart', async () => {
  const calls: SimulationOperation[] = [];
  const session = new SimulationSession(live(1), async (_, op) => {
    calls.push(op);
    return { state: live(calls.length + 1) };
  });
  session.savePreparation({ ...draft, rolePresets: [] });
  const rename = session.live({ type: 'rename', memberId: 'p1', name: '甲' });
  const connection = session.connectionFactory('host')(room.id, () => {}, () => {}, () => {});
  const request = connection.request({ type: 'room.addSeat', payload: { roomId: room.id } });
  const slot = session.runLiveSave(async () => ({ state: live(5) }), true);
  await Promise.all([rename, request, slot, session.restart()]);
  expect(calls).toMatchObject([
    { type: 'prepare', expectedVersion: 1 }, { type: 'rename', expectedVersion: 2 },
    { type: 'request', expectedVersion: 3 }, { type: 'restart', expectedVersion: 5 },
  ]);
  session.dispose();
});

it.each(['poll', 'write', 'inactive delete', 'remote switch'])('blocks old editors after a conflict detected by %s', async source => {
  const transport = vi.fn(async () => {
    if (source === 'write') throw new HttpFailure('版本冲突', 409, 'version-conflict');
    if (source === 'remote switch') throw new HttpFailure('对局不存在', 404, 'room-not-found');
    return { state: live(2) };
  });
  const session = new SimulationSession(live(1), transport);
  if (source === 'poll' || source === 'remote switch') await expect(session.refresh()).rejects.toThrow('重新加载');
  if (source === 'inactive delete') await expect(session.runLiveSave(transport)).rejects.toThrow('重新加载');
  session.savePreparation({ ...draft, rolePresets: [] });
  await expect(session.flushPreparation()).rejects.toThrow('重新加载');
  await expect(session.restart()).rejects.toThrow('重新加载');
  expect(session.getSnapshot().error).toContain('重新加载');
  expect(transport).toHaveBeenCalledTimes(1);
  session.dispose();
});

it('drains the newest unsent edit after leaving during an in-flight save', async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const transport = vi.fn(async () => { await wait; return { state: live(2) }; });
  const session = new SimulationSession(live(1), transport);
  session.savePreparation({ ...draft, rolePresets: [] });
  await Promise.resolve();
  session.savePreparation(draft);
  session.dispose();
  release();
  await vi.waitFor(() => expect(transport).toHaveBeenLastCalledWith('sim', { type: 'prepare', draft, expectedVersion: 2 }));
});
