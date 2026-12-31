// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { snapshotSchema, type SnapshotDto } from '@ticktale/protocol';
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { isStoryteller } from '../../src/features/game/model';
import { networkSnapshot, room } from '../fixtures/snapshots';

const traveler = { id: 'traveler-8', seat: 9, role: 'judge', name: '远客', accountId: 'guest' };
const order = [1, 2, 9, 3, 4, 5, 6, 7];
function fixture(account = 'host') {
  const data = networkSnapshot();
  data.room.extras = { order, fabled: ['angel'], travelers: [
    account === 'p1' ? traveler : { ...traveler, alignment: 'evil' },
  ] };
  data.room.members.push({ seat: 9, joinedAt: 1, displayName: traveler.name, accountId: traveler.accountId });
  if (account !== 'host') delete data.configuration;
  const request = vi.fn().mockResolvedValue({ accepted: true });
  let receive!: (snapshot: SnapshotDto) => void;
  const adapter = createRemoteAdapter({ ...room, profile: { ...room.profile, id: account } }, undefined, {
    connectionFactory: (_, update, status) => {
      receive = update;
      status('connected');
      return { request, dispose() {} };
    },
  });
  adapter.subscribe(() => {});
  const refresh = () => receive(snapshotSchema.parse(data));
  refresh();
  const start = (seat: number) => {
    data.room.status = 'playing';
    data.game = {
      id: 'g1', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1,
      players: order.map(seat => ({ seat, alive: true })), actions: [], decisions: [],
      self: { seat, role: seat === 9 ? 'judge' : 'washerwoman', alignment: seat === 9 ? 'evil' : 'good' },
      journalHead: 0, journalEpoch: 'g1:seat' + seat, nominations: [], voting: null,
      pendingExecution: null, executionResolved: false, verdict: null,
    };
    return data.game;
  };
  return { adapter, request, data, refresh, start };
}

afterEach(() => sessionStorage.clear());

it('大厅按顺时针显示旅行者，配置仍只含普通座位', async () => {
  const { adapter, request, data, refresh } = fixture();
  const snapshot = adapter.getSnapshot();
  expect(snapshot.seats.map(s => s.number)).toEqual(order);
  expect(snapshot.seats[2]).toMatchObject({ number: 9, id: traveler.id, publicRole: 'judge', playerId: 'guest' });
  if (!isStoryteller(snapshot)) throw new Error('Expected storyteller');
  expect(snapshot.secretSeats[2]).toMatchObject({ id: traveler.id, trueRole: 'judge', trueFaction: 'evil' });
  expect(snapshot.presetCandidates).toHaveLength(7);
  const action = { kind: 'move' as const, id: traveler.id, after: 5 };
  await adapter.dispatch({ type: 'tableAction', action });
  expect(request).toHaveBeenCalledWith({ type: 'room.tableAction', payload: { roomId: room.id, action } });
  data.room.extras!.order = [1, 2, 3, 4, 5, 9, 6, 7];
  refresh();
  expect(adapter.getSnapshot().seats[5]?.id).toBe(traveler.id);
  adapter.dispose?.();
});

it('切换哨兵后立即刷新配角候选，保留说书人的预设', async () => {
  const { adapter, data, refresh } = fixture();
  const candidates = () => adapter.getSnapshot().presetCandidates?.find(row => row.seat === 1)?.roles;
  expect(candidates()).not.toContain('Butler');
  data.room.extras!.fabled = ['sentinel'];
  refresh();
  expect(candidates()).toContain('Butler');
  await adapter.dispatch({ type: 'preset', id: '1', text: 'Butler' });
  expect(adapter.getSnapshot().distribution?.target?.outsider).toBe(1);
  data.room.extras!.fabled = [];
  refresh();
  expect(adapter.getSnapshot().distribution).toMatchObject({ target: { outsider: 0 }, current: { outsider: 1 } });
  adapter.dispose?.();
});

it('旅行者以稳定标识投票和提名，提交的座号来自当前对局', async () => {
  const { adapter, request, refresh, start } = fixture('guest');
  const game = start(9);
  game.manualProgression = true;
  game.voting = { id: 'vote', order, nominator: 9, nominee: 1, deadline: 1000, cursor: 1,
    ballots: [{ seat: 9, raised: true }] };
  refresh();
  const snapshot = adapter.getSnapshot();
  expect(snapshot.selfSeatId).toBe(traveler.id);
  expect(snapshot.nomination?.actorId).toBe(traveler.id);
  expect(snapshot.nomination?.order[2]).toBe(traveler.id);
  expect(snapshot.nomination?.hands?.[traveler.id]?.raised).toBe(true);
  await adapter.dispatch({ type: 'vote', voterId: traveler.id, voteTargetId: '1', yes: false });
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ type: 'vote.set' }));
  game.voting = null;
  refresh();
  await adapter.dispatch({ type: 'nominate', actorId: traveler.id, id: '1' });
  expect(request).toHaveBeenCalledWith({ type: 'game.command', payload: { roomId: room.id, command: { type: 'nominate', nominee: 1 } } });
  adapter.dispose?.();
});

it('公开房间允许等待入座的旁观者离开，不能带着旅行者座位直接离开', async () => {
  const { adapter, request, data, refresh, start } = fixture('guest');
  const game = start(9);
  refresh();
  expect(() => adapter.dispatch({ type: 'leave' })).toThrow('对局进行中不能离开房间');
  delete game.self;
  game.players = game.players.filter(player => player.seat !== traveler.seat);
  data.room.members.find(member => member.accountId === traveler.accountId)!.seat = null;
  data.room.extras = { travelers: [], fabled: [], order: order.filter(seat => seat !== traveler.seat), canRequest: true };
  refresh();
  await adapter.dispatch({ type: 'leave' });
  expect(request).toHaveBeenCalledWith({ type: 'room.leave', payload: { roomId: room.id } });
  adapter.dispose?.();
});

it('普通玩家选中旅行者时使用真实座号，失效标识不会落到其他人', async () => {
  const { adapter, request, refresh, start } = fixture('p1');
  const game = start(1);
  game.phase = 'night';
  game.decisions = [{ id: 'pick', kind: 'choose', type: 'choosePlayer', prompt: '请选择', ownerSeat: 1,
    canAnswer: true, min: 1, max: 1, roles: [], pairs: [], allowNone: false, candidates: [2, 9] }];
  refresh();
  expect(adapter.getSnapshot().myAction?.eligiblePlayers).toEqual(['2', traveler.id]);
  expect(adapter.getSnapshot().extras?.travelers[0]).not.toHaveProperty('alignment');
  expect(() => adapter.dispatch({ type: 'submitAction', ids: ['traveler-old'] })).toThrow();
  await adapter.dispatch({ type: 'submitAction', ids: [traveler.id] });
  expect(request).toHaveBeenCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'pick', answer: [9] } });
  adapter.dispose?.();
});
