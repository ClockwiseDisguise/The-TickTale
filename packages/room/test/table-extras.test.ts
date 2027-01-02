import { describe, expect, it, onTestFinished } from 'vitest';
import { tableRoles, type AccountId, type RoomId, type TableAction } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '../src/index.js';
import {
  createTestRegistry, createTestGameIds, createTestRandom, createTestRoomKeyHasher, setTestPreset, startTestGame, TEST_SCRIPT,
} from './test-kit.js';
import { createCharacterRegistry } from '../../characters/src/registry.js';
import { nominateInRoomForTest, reviewDeclarationInRoomForTest } from './day-test-helpers.js';

const host = 'host' as AccountId;
const user = (n: number) => ('player' + n) as AccountId;
const key = 'Secret-42';

async function prepare(count = 5, withAbilities = false) {
  const registry = withAbilities ? createCharacterRegistry(createTestRegistry().all()) : createTestRegistry();
  if (!withAbilities) for (const { id, category } of tableRoles) if (category === 'traveler') registry.register({ id, team: category, hooks: {} });
  let now = 1000;
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), now: () => now, roomId: () => '400001' as RoomId,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(), registry,
    random: createTestRandom(7), gameId: createTestGameIds(),
  });
  onTestFinished(() => manager.dispose());
  const { id } = await manager.create({ accountId: host, displayName: '主持' }, {
    title: '旅行者入座', roomKey: key, seatCount: count,
  });
  const join = (n: number) => manager.join(id, { accountId: user(n), displayName: '玩家' + n }, key);
  const act = (action: TableAction, actor = host) => manager.tableAction(id, actor, action);
  const admit = (n: number, role: string, after = 1, alignment: 'good' | 'evil' = 'good') =>
    act({ kind: 'admit', accountId: user(n), after, role, alignment });
  const start = async () => {
    const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
    if (count === 15) {
      for (const team of ['townsfolk', 'townsfolk', 'townsfolk', 'townsfolk', 'townsfolk', 'townsfolk',
        'outsider', 'outsider', 'minion', 'minion'] as const) {
        const role = team + '-' + roles.length;
        roles.push(role);
        registry.register({ id: role, team, hooks: {} });
      }
    }
    await manager.setScript(id, host, { ...TEST_SCRIPT, roles: [...new Set([...TEST_SCRIPT.roles, ...roles, 'slayer', 'gossip'])] });
    for (const [index, role] of roles.entries()) {
      await join(index + 1);
      await manager.sit(id, user(index + 1), index + 1);
      setTestPreset(manager, id, index + 1, role);
    }
    await startTestGame(manager, id, host).completed;
    await manager.dispatch(id, host, { type: 'enterNight' }).completed;
    await manager.dispatch(id, host, { type: 'enterDay' }).completed;
  };
  function elapse(milliseconds: number) {
    now += milliseconds;
    manager.tick();
  }
  return { manager, id, join, act, admit, start, elapse, registry };
}

describe('独立旅行者与传奇席位', () => {
  it('15+5 支持相邻旅行者，调位不重编号，编辑不改变阵营，玩家看不到他人阵营', async () => {
    const { manager, id, join, act, admit, start } = await prepare(15);
    const roles = ['thief', 'beggar', 'gunslinger', 'matron', 'scapegoat'];
    for (const [i, role] of roles.entries()) {
      await join(16 + i);
      await admit(16 + i, role, 15 + i, 'evil');
    }
    const table = (await act({ kind: 'fabled', roles: ['angel', 'sentinel'] })).extras!;
    expect(table.order).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(table.nextSeat).toBeUndefined();
    const first = table.travelers[0]!.id;
    const moved = await act({ kind: 'move', id: first, after: 3 });
    expect(moved.extras?.order.slice(2, 5)).toEqual([3, 16, 4]);
    const edited = await act({ kind: 'edit', id: first, role: 'bureaucrat' });
    expect(edited.extras?.travelers[0]).toMatchObject({ seat: 16, role: 'bureaucrat', alignment: 'evil' });
    const publicView = (await manager.get(id, user(17))).extras!;
    expect(publicView.travelers[0]).not.toHaveProperty('alignment');
    expect(publicView.travelers[1]?.alignment).toBe('evil');
    expect(publicView.fabled).toEqual(['angel', 'sentinel']);
    expect(publicView.requests).toBeUndefined();
    await expect(act({ kind: 'depart', id: first }, user(17))).rejects.toMatchObject({ code: 'forbidden' });
    await join(21);
    await expect(admit(21, 'thief')).rejects.toMatchObject({ code: 'room-full' });
    await start();
    const board = await manager.getGameView(id, host);
    expect(board.players.map(p => p.seat)).toEqual(moved.extras?.order);
    expect(board.players).toHaveLength(20);
    expect((await manager.getSetup(id, host)).seatCount).toBe(15);
  });

  it('准备期间增删普通座位保留旅行者锚点，也能撤回申请', async () => {
    const { manager, id, join, act, admit } = await prepare(6);
    await join(7);
    await join(8);
    const old = (await admit(7, 'thief', 3)).extras!.travelers[0]!;
    await act({ kind: 'request' }, user(8));
    await act({ kind: 'withdraw' }, user(8));
    await manager.removeSeat(id, host, 1);
    const smaller = (await manager.get(id, host)).extras!;
    expect(smaller).toMatchObject({ requests: [], order: [1, 2, 6, 3, 4, 5], travelers: [{ seat: 6, id: old.id }] });
    await manager.setSeatCount(id, host, 8);
    const bigger = (await manager.get(id, host)).extras!;
    expect(bigger).toMatchObject({ order: [1, 2, 9, 3, 4, 5, 6, 7, 8], travelers: [{ seat: 9, id: old.id }] });
  });

  it('仅剩两名普通玩家时，存活旅行者不阻碍邪恶阵营获胜', async () => {
    const { manager, id, join, admit, start } = await prepare();
    await join(6);
    await admit(6, 'gunslinger');
    await start();
    for (const target of [1, 2, 3]) await manager.dispatch(id, host, { type: 'storytellerKill', target }).completed;
    const result = await manager.getGameView(id, host);
    expect(result.verdict).toMatchObject({ winner: 'evil', reason: 'two-players-left' });
  });

  it('女舍监按插入后的相邻关系限制玩家私聊，离席后恢复', async () => {
    const { manager, id, join, act, admit, start } = await prepare();
    await join(6);
    const first = (await admit(6, 'matron', 1)).extras!.travelers[0]!;
    await start();
    const whisper = (n: number) => manager.chatSend(id, user(1), { kind: 'direct', peerAccountId: user(n) }, '私聊');
    await expect(whisper(2)).rejects.toMatchObject({ code: 'forbidden' });
    await whisper(6);
    await whisper(5);
    await act({ kind: 'depart', id: first.id });
    await whisper(2);
  });

  it('首夜仅邪恶旅行者获知恶魔。离席后的新成员复用座号时，两种回看都隔离', async () => {
    const { manager, id, join, act, admit, start, registry } = await prepare();
    registry.register({ id: 'thief', team: 'traveler', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.choose.player({ prompt: '选择目标', candidates: ctx.players }); },
    } });
    await join(6);
    const first = (await admit(6, 'thief', 2, 'evil')).extras!.travelers[0]!;
    const entering = start();
    await expect.poll(async () => (await manager.get(id, host)).status).toBe('playing');
    await expect.poll(async () => (await manager.pendingDecisions(id, host)).length).toBe(1);
    await join(7);
    await act({ kind: 'request' }, user(7));
    await expect(admit(7, 'gunslinger')).rejects.toMatchObject({ code: 'game-busy' });
    await act({ kind: 'withdraw' }, user(7));
    const [decision] = await manager.pendingDecisions(id, user(6));
    await manager.answerDecision(id, user(6), decision!.id, [4]);
    await entering;
    expect((await manager.getGameView(id, host)).players.map(p => p.seat)).toEqual([1, 2, 6, 3, 4, 5]);
    const old = await manager.getGameSnapshot(id, user(6));
    expect(JSON.stringify((await manager.getGameView(id, user(6))).journal)).toContain('teamRecognition');
    expect(JSON.stringify((await manager.getGameView(id, user(2))).journal)).not.toContain('teamRecognition');
    expect(old.actions.some(action => action.targets.includes(4))).toBe(true);
    await manager.dispatch(id, host, { type: 'storytellerKill', target: 6 }).completed;
    await act({ kind: 'depart', id: first.id });
    await manager.leave(id, user(6));
    await expect(admit(7, 'gunslinger')).rejects.toMatchObject({ code: 'role-conflict' });
    await act({ kind: 'request' }, user(7));
    const next = (await admit(7, 'gunslinger')).extras!.travelers[0]!;
    expect(next.id).not.toBe(first.id);
    expect(next.seat).toBe(6);
    const latest = await manager.getGameSnapshot(id, user(7));
    expect(latest.journalEpoch).not.toBe(old.journalEpoch);
    expect(latest.actions).toEqual([]);
    expect(JSON.stringify(latest.actionCards)).not.toContain('thief');
    expect(latest.view?.players.find(p => p.seat === 6)?.alive).toBe(true);
    expect((await manager.getGameSnapshot(id, host)).actions.some(action => action.targets.includes(4))).toBe(true);
    const page = await manager.getGameJournal(id, user(7), 0, latest.journalEpoch, 500);
    const view = await manager.getGameView(id, user(7));
    expect(view).toMatchObject({ self: { identity: { role: 'gunslinger', alignment: 'good' } } });
    for (const entries of [page.entries, view.journal]) {
      expect(JSON.stringify(entries)).not.toContain('teamRecognition');
      expect(JSON.stringify(entries)).not.toContain('"role":"thief"');
    }
  });

  it('夜间预约等待整次行动结束，后续行动看到新座位，旅行者只补排尚未到达的夜序', async () => {
    const { manager, id, join, act, start, registry } = await prepare();
    const seen: number[][] = [];
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 10, hooks: {
      onFirstNight: async ctx => {
        await ctx.choose.player({ prompt: '第一步', candidates: ctx.players });
        await ctx.choose.player({ prompt: '第二步', candidates: ctx.players });
      },
      onNightResolve: async ctx => { seen.push(ctx.players.map(p => p.seat)); },
    } });
    for (const [role, order] of [['thief', 11], ['bureaucrat', 9]] as const) {
      registry.register({ id: role, team: 'traveler', firstNightOrder: order, hooks: {
        onFirstNight: async ctx => { await ctx.choose.player({ prompt: '旅行者行动', candidates: ctx.players }); },
      } });
    }
    registry.register({ id: 'librarian', team: 'townsfolk', firstNightOrder: 12, hooks: {
      onFirstNight: async ctx => { seen.push(ctx.players.map(p => p.seat)); },
    } });
    const entering = start();
    const pending = async (n: number) => (await manager.pendingDecisions(id, user(n)))[0];
    await expect.poll(async () => (await manager.get(id, host)).extras?.canReserveTraveler).toBe(true);
    for (const n of [6, 7, 8]) { await join(n); await act({ kind: 'request' }, user(n)); }
    const reserve = (n: number, role: string, actor = host) => act({
      kind: 'admit', afterAction: true, role, alignment: 'evil', after: n - 5, accountId: user(n),
    }, actor);
    await expect(reserve(6, 'thief', user(6))).rejects.toMatchObject({ code: 'forbidden' });
    const booked = (await reserve(6, 'thief')).extras!;
    expect(booked).toMatchObject({ locked: true, travelers: [], order: [1, 2, 3, 4, 5], nextSeat: 7,
      reservations: [{ seat: 6, role: 'thief', after: 1 }] });
    await expect(reserve(7, 'thief')).rejects.toMatchObject({ code: 'invalid-role-assignment' });
    await reserve(7, 'bureaucrat');
    await reserve(8, 'beggar');
    await act({ kind: 'withdraw' }, user(8));
    expect((await manager.get(id, user(2))).extras).not.toHaveProperty('reservations');
    const first = (await pending(1))!;
    await manager.answerDecision(id, user(1), first.id, [2]);
    await expect.poll(async () => (await pending(1))?.id).toBeTruthy();
    expect((await manager.get(id, host)).extras?.travelers).toEqual([]);
    await manager.answerDecision(id, user(1), (await pending(1))!.id, [3]);
    await expect.poll(async () => (await pending(6))?.id).toBeTruthy();
    expect(seen).toEqual([[1, 2, 3, 4, 5]]);
    const order = [1, 6, 2, 7, 3, 4, 5];
    expect((await manager.get(id, host)).extras).toMatchObject({ order, requests: [] });
    const view = await manager.getGameView(id, user(6));
    expect(view.players.map(p => p.seat)).toEqual(order);
    expect(view).toMatchObject({ self: { identity: { role: 'thief', alignment: 'evil' } } });
    expect(JSON.stringify(view.journal)).toContain('teamRecognition');
    expect(JSON.stringify((await manager.getGameView(id, user(2))).journal)).not.toContain('teamRecognition');
    await manager.answerDecision(id, user(6), (await pending(6))!.id, [7]);
    await entering;
    expect(seen[1]).toEqual(order);
    expect((await manager.get(id, host)).extras?.reservations).toBeUndefined();
  });

  it('提名后可申请，表决期间不改变座次。投票沿实际顺时针座次进行', async () => {
    const { manager, id, join, act, admit, start } = await prepare();
    await join(6);
    await admit(6, 'gunslinger', 2);
    await start();
    await manager.dispatch(id, host, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, id, host, user(1), 2);
    const vote = manager.dispatch(id, host, { type: 'startVote' });
    await vote.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(id, host)).voting?.order).toEqual([6, 3, 4, 5, 1, 2]);
    await join(7);
    expect((await act({ kind: 'request' }, user(7))).extras?.requested).toBe(true);
    expect((await manager.get(id, host)).extras?.requests).toEqual([user(7)]);
    await expect(admit(7, 'thief')).rejects.toMatchObject({ code: 'game-busy' });
    await expect(act({ kind: 'admit', afterAction: true, role: 'thief', accountId: user(7), after: 1,
      alignment: 'good' })).rejects.toMatchObject({ code: 'game-busy' });
    const voting = (await manager.getGameSnapshot(id, host)).voting!;
    for (const seat of voting.order) {
      await manager.setVote(id, user(seat), voting.id, false, true);
      await manager.advanceVote(id, host, voting.id);
    }
    await vote.completed;
    expect((await admit(7, 'thief', 6)).extras?.order).toEqual([1, 2, 6, 7, 3, 4, 5]);
  });

  it.each(['beggar', 'voudon'])('%s 的投票资格、票数与公开门槛在房间和引擎一致', async role => {
    const { manager, id, join, admit, start, elapse } = await prepare(5, true);
    await join(6);
    await admit(6, role, 2);
    await start();
    await manager.dispatch(id, host, { type: 'storytellerKill', target: 3 }).completed;
    if (role === 'beggar') {
      expect((await manager.getGameSnapshot(id, user(6))).dayPolicy?.maxVotesPerNomination).toBe(0);
      const gift = manager.dispatch(id, user(3), { type: 'publicClaim', intentId: 'donate-token',
        claim: { type: 'custom', tag: role, text: '6' } });
      await gift.accepted;
      await reviewDeclarationInRoomForTest(manager, id, host);
      await expect.poll(async () => (await manager.getGameSnapshot(id, host)).declarationPresentation?.stage).toBe('revealing');
      elapse(2250);
      await gift.completed;
      expect((await manager.getGameSnapshot(id, user(6))).dayPolicy?.maxVotesPerNomination).toBe(1);
    }
    await manager.dispatch(id, host, { type: 'nominations' }).completed;
    await nominateInRoomForTest(manager, id, host, user(1), 2);
    const vote = manager.dispatch(id, host, { type: 'startVote' });
    await vote.accepted;
    await expect.poll(async () => (await manager.getGameSnapshot(id, host)).voting?.order).toBeDefined();
    const voting = (await manager.getGameSnapshot(id, host)).voting!;
    expect(voting.order).toEqual(role === 'beggar' ? [6, 3, 4, 5, 1, 2] : [6, 3]);
    expect(voting.threshold).toBe(role === 'beggar' ? 3 : 1);
    for (const seat of voting.order) {
      await manager.setVote(id, user(seat), voting.id, seat === (role === 'beggar' ? 6 : 3), false);
      await manager.advanceVote(id, host, voting.id);
    }
    await vote.completed;
    const outcome = await manager.getGameView(id, host);
    expect(outcome.dayState.nominations.at(-1)).toMatchObject({ votes: 1 });
    const owner = outcome.players.find(p => p.seat === (role === 'beggar' ? 6 : 3));
    expect(owner).toMatchObject({ votes: role === 'beggar' ? 0 : 1 });
  });

  it('流放表决暂停白天倒计时。流放未通过时，今天不能重复发起', async () => {
    const { manager, id, join, act, admit, start, elapse } = await prepare();
    await join(6);
    const traveler = (await admit(6, 'scapegoat')).extras!.travelers[0]!;
    await start();
    const initial = await manager.getGameSnapshot(id, host);
    await act({ kind: 'exile', id: traveler.id }, user(1));
    elapse(300000);
    await act({ kind: 'settleExile' });
    const next = await manager.getGameSnapshot(id, host);
    expect(next.dayStage).toBe('chat');
    expect(next.phaseDeadline).toBe(initial.phaseDeadline! + 300000);
    await expect(act({ kind: 'exile', id: traveler.id }, user(2))).rejects.toThrow('今天已');
  });

  it('死亡玩家可发起和支持流放，不能代投，不消耗死票和处决', async () => {
    const { manager, id, join, act, admit, start } = await prepare();
    await join(6);
    const traveler = (await admit(6, 'gunslinger')).extras!.travelers[0]!;
    await start();
    await manager.dispatch(id, host, { type: 'storytellerKill', target: 3 }).completed;
    const poll = await act({ kind: 'exile', id: traveler.id }, user(3));
    expect(poll.extras?.exile).toMatchObject({ threshold: 3, seat: 6 });
    await expect(act({ kind: 'support', seat: 1, support: true }, user(3))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(manager.dispatch(id, host, { type: 'nominations' }).completed).rejects.toMatchObject({ code: 'game-busy' });
    for (const n of [1, 2, 3]) await act({ kind: 'support', support: true }, user(n));
    await act({ kind: 'settleExile' });
    const view = await manager.getGameView(id, host);
    expect(view.players.find(p => p.seat === 6)?.alive).toBe(false);
    expect(view.players.find(p => p.seat === 3)).toMatchObject({ votes: 1 });
    expect(view.dayState.nominations).toHaveLength(0);
    await manager.dispatch(id, host, { type: 'nominations' }).completed;
  });
});
