import { nominateForTest } from './day-test-helpers.js';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createDecisionGateway } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { officialInteractions } from '../../characters/src/interactions/index.js';
import { createGameSession } from '../src/index.js';
import { commandStateMarker } from '../src/command-state.js';
import { createFiveSeatStartRequest, createTestRandom, createTestRegistry } from './test-kit.js';

const ROOM = '100001' as RoomId;
const GAME = 'game-1' as GameId;

const request = () => createFiveSeatStartRequest(GAME);

function session(gateway = createDecisionGateway()) {
  return createGameSession({
    roomId: ROOM,
    gameId: GAME,
    registry: createTestRegistry(),
    random: createTestRandom(),
    gateway,
  });
}

describe('game session', () => {
  it('detects new receipts, reveals and non-journal changes without rereading prior entries', async () => {
    const game = session();
    try {
      await game.start(request());
      const state = structuredClone(game.state);
      const before = commandStateMarker(state);
      const first = state.journal.entries[0]!;
      let reads = 0;
      Object.defineProperty(state.journal.entries, 0, { get() { reads++; return first; } });
      expect(commandStateMarker(state)).toBe(before);
      expect(reads).toBe(0);
      const extra = { ...first, seq: state.journal.entries.length + 1, id: 'additional' };
      state.journal.entries.push(extra);
      const recorded = commandStateMarker(state);
      expect(recorded).not.toBe(before);
      state.journal.revealed = true;
      const revealed = commandStateMarker(state);
      expect(revealed).not.toBe(recorded);
      state.players[0]!.alive = false;
      expect(commandStateMarker(state)).not.toBe(revealed);
    } finally { game.close(); }
  });

  it('retains a provisional publication order through commit and a departed speaker in chat history', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => {
        await ctx.action.run('firstNight', async () => {
          await ctx.choose.player({ prompt: 'choose', candidates: ctx.players });
          await ctx.inform({ type: 'evilNeighborPairs', count: 1 });
        });
        await ctx.storyteller.decide({ type: 'freeform', prompt: 'confirm', schema: { parse: value => value } });
      },
    } });
    const accountId = 'p1' as AccountId;
    const spectator = { accountId: 'watcher' as AccountId, displayName: '离席前', seat: null };
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom(),
      members: [{ accountId, seat: 1 }, spectator] });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    try {
      await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
      game.answer(game.pending[0]!.id, [3]);
      await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
      const history = () => game.seatHistory(1, accountId);
      const choice = history().find(event => event.kind === 'journal' && event.entry.event.type === 'choice.made');
      expect(choice).toBeDefined();
      const received = history().find(event => event.kind === 'role-action');
      expect(received).toMatchObject({ state: 'received', id: 'role-action:1:1:received', roleId: 'washerwoman' });
      const beforeChat = game.seatHistoryHead(1, accountId);
      const chat = game.recordChat({ seq: 1, at: 0, sender: spectator, recipient: { accountId, displayName: '玩家' }, body: '原话' });
      const chatOrder = beforeChat + 1;
      expect(chatOrder).toBeGreaterThan(received!.publishOrder);
      game.syncMembers([{ accountId, seat: 1 }]);
      expect(game.seatHistoryHead(1, accountId)).toBe(beforeChat + 1);
      expect(game.seatHistoryHead(1, accountId)).toBe(history().length);
      game.answer(game.pending[0]!.id, true, true); await night;
      const recovered = history().filter(event => event.kind === 'chat' || event.kind === 'journal' && event.entry.event.type === 'choice.made');
      expect(recovered).toEqual([choice, { ...chat, publishOrder: chatOrder, from: { kind: 'spectator', id: spectator.accountId, name: '离席前' }, to: 1 }]);
      const statuses = history().filter(event => event.kind === 'role-action');
      expect(statuses).toEqual([received, expect.objectContaining({ state: 'completed', id: 'role-action:1:1:completed' })]);
      expect(statuses[1]!.publishOrder).toBeGreaterThan(chatOrder);
      expect(history().filter(event => event.kind === 'role-action')).toEqual(statuses);
      expect(game.seatHistory(2, 'p2' as AccountId).some(event => event.kind === 'chat' || event.kind === 'role-action')).toBe(false);
    } finally { game.close(); await night.catch(() => {}); }
  });

  it('publishes applied poison to the storyteller before the next night action finishes without exposing private state to players', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'poisoner', team: 'minion', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
      const target = await ctx.choose.player({ prompt: 'poison target', candidates: ctx.players });
      await ctx.update(draft => { draft.effects.create({ target, kind: 'poisoned' }); });
    } } });
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 2, hooks: { onFirstNight: async ctx => {
      await ctx.choose.player({ prompt: 'next action', candidates: ctx.players });
    } } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request());
    const visibleBefore = game.seatHistory(2, 'p2' as AccountId);
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    try {
      await expect.poll(() => game.pending[0]?.ownerSeat).toBe(4);
      game.answer(game.pending[0]!.id, [2]);
      await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
      const host = game.snapshot({ kind: 'storyteller' });
      expect(host.busy).toBe(true);
      expect(host.view?.kind === 'storyteller' && host.view.players[1]!.status.poisoned).toBe(true);
      const player = game.snapshot({ kind: 'player', seat: 2 });
      expect(player.view!.players[1]).not.toHaveProperty('status');
      expect(game.seatHistory(2, 'p2' as AccountId)).toEqual(visibleBefore);
      expect(game.snapshot({ kind: 'spectator' }).view!.players[1]).not.toHaveProperty('status');
      game.answer(game.pending[0]!.id, [3]);
      await night;
    } finally { game.close(); await night.catch(() => {}); }
  });
  it('keeps a nested death-trigger choice owned by its recipient while public life stays alive', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'librarian', team: 'townsfolk', hooks: { onDeath: async ctx => {
      const chosen = await ctx.choose.player({ prompt: 'private choice', candidates: ctx.players });
      await ctx.inform({ type: 'playerRole', player: { seat: chosen.seat }, role: 'imp' });
    } } });
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: async ctx => { await ctx.kill(ctx.players[1]!); } } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request()); const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    expect(game.snapshot({ kind: 'player', seat: 2 }).actions).toEqual([expect.objectContaining({ actorSeat: 2, roleId: 'librarian', state: 'choosing' })]);
    expect(game.snapshot({ kind: 'player', seat: 2 }).view!.players[1]!.alive).toBe(true);
    game.answer(game.pending[0]!.id, [5]); await night;
    expect(game.snapshot({ kind: 'player', seat: 2 }).actions[0]).toMatchObject({ targets: [5] }); game.close();
  });
  it('delivers a changed identity while preserving earlier own action labels', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
      await ctx.choose.player({ prompt: 'choose', candidates: ctx.players }); await ctx.changeRole(ctx.self, 'monk'); await ctx.informPlayer(ctx.self, { type: 'identity', role: 'monk', alignment: 'good' });
    } } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request()); const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1); game.answer(game.pending[0]!.id, [2]); await night;
    expect(game.knownIdentity(1)?.role).toBe('monk');
    expect(game.snapshot({ kind: 'player', seat: 1 }).actions[0]!.roleId).toBe('washerwoman'); game.close();
  });
  it('recovers submitted choices and authoritative queue without exposing future actions', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: {
      onSetup: () => ({ role: 'monk', alignment: 'good' }),
      onFirstNight: async ctx => { await ctx.choose.player({ prompt: 'choose', candidates: ctx.players });
        await ctx.storyteller.decide({ type: 'freeform', prompt: 'confirm', schema: { parse: value => value } }); },
    } });
    registry.register({ id: 'librarian', team: 'townsfolk', firstNightOrder: 2, hooks: { onFirstNight: async () => {} } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    expect(game.snapshot({ kind: 'player', seat: 2 }).actions).toEqual([]);
    expect(game.snapshot({ kind: 'storyteller' }).actions).toContainEqual(expect.objectContaining({ actorSeat: 2, state: 'queued' }));
    game.answer(game.pending[0]!.id, [3]);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    expect(game.snapshot({ kind: 'player', seat: 1 }).actions).toEqual([expect.objectContaining({ actorSeat: 1, roleId: 'monk', targets: [3], state: 'submitted' })]);
    expect(game.snapshot({ kind: 'player', seat: 2 }).actions).toEqual([]);
    expect(game.snapshot({ kind: 'storyteller' }).actions).toContainEqual(expect.objectContaining({ roleId: 'washerwoman', targets: [3] }));
    game.answer(game.pending[0]!.id, true, true); await night;
    expect(game.snapshot({ kind: 'player', seat: 1 }).actions[0]).toMatchObject({ targets: [3], state: 'completed' });
    game.close();
  });
  it('omits nested lifecycle truth from night receipts and freezes authorized source labels', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => {
        await ctx.kill(ctx.players[2]!);
        await ctx.simulate('monk', ['test']).inform({ type: 'playerRole', player: { seat: 3 }, role: 'investigator' });
        await ctx.inform({ type: 'demonAmongTwo', players: [{ seat: 3 }, { seat: 4 }], yes: false });
        await ctx.informPlayer(ctx.players[1]!, { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 4 }] });
        await ctx.choose.player({ prompt: 'hold night', candidates: ctx.players });
      },
    } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    const learns = game.journalPage({ kind: 'player', seat: 1 }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries.filter(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability');
    expect(JSON.stringify(learns.map(entry => entry.event))).not.toContain('alive');
    expect(learns[0]!.event).toMatchObject({ displayRole: 'monk' });
    game.rememberIdentity(1, { role: 'imp', alignment: 'evil' });
    expect(game.journalPage({ kind: 'player', seat: 1 }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries.find(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability')!.event).toMatchObject({ displayRole: 'monk' });
    expect(game.journalPage({ kind: 'player', seat: 2 }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries.find(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'evilRecognition')!.event).not.toHaveProperty('displayRole');
    expect(game.journalPage({ kind: 'storyteller' }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries.find(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability')!.event).toMatchObject({ actualMessage: { player: { seat: 3 } } });
    expect(game.snapshot({ kind: 'player', seat: 1 }).view!.players[2]!.alive).toBe(true);
    game.answer(game.pending[0]!.id, [2]); await night; game.close();
  });
  it('uses the configured night deadline without resetting it on refresh and hands expired choices to the storyteller', async () => {
    let now = 1000;
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: {
      onFirstNight: async ctx => { await ctx.choose.player({ prompt: '选择玩家', candidates: ctx.players }); },
    } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom(), now: () => now,
      times: { night: 20, chat: 90, nomination: 20, debate: 25, vote: 10 } });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    const id = game.pending[0]!.id;
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions[0]).toMatchObject({ deadline: 21000, canAnswer: true });
    expect(game.snapshot({ kind: 'storyteller' }).decisions[0]).toMatchObject({ canAnswer: false, delegated: false });
    now = 10000;
    game.setTime('night', 30);
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions[0]!.deadline).toBe(21000);
    now = 20999;
    expect(() => game.answer(id, [2], true)).toThrowError(expect.objectContaining({ code: 'forbidden' }));
    expect(() => game.abandon(id, true)).toThrowError(expect.objectContaining({ code: 'forbidden' }));
    expect(game.pending[0]!.id).toBe(id);
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions[0]!.canAnswer).toBe(true);
    now = 21000;
    expect(game.snapshot({ kind: 'storyteller' }).decisions[0]).toMatchObject({ canAnswer: true, delegated: true });
    game.tick();
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions[0]).toMatchObject({ canAnswer: false, delegated: true });
    expect(() => game.answer(id, [2])).toThrow();
    expect(() => game.abandon(id)).toThrow();
    game.answer(id, [2], true);
    await night;
    game.close();
  });
  it('projects player-owned choices with the dealt identity and keeps the true source for the storyteller', async () => {
    const registry = createTestRegistry();
    registry.register({ id: 'washerwoman', team: 'townsfolk', firstNightOrder: 1, hooks: {
      onSetup: () => ({ role: 'monk', alignment: 'good' }),
      onFirstNight: async ctx => { await ctx.choose.player({ prompt: '选择玩家', candidates: ctx.players }); },
    } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request());
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions[0]!.decision.question).toMatchObject({ roleId: 'monk' });
    expect(game.snapshot({ kind: 'storyteller' }).decisions[0]!.decision.question).toMatchObject({ roleId: 'washerwoman' });
    expect(game.snapshot({ kind: 'player', seat: 2 }).decisions).toEqual([]);
    game.answer(game.pending[0]!.id, [2]);
    await night;
    game.close();
  });
  it('deals identities and waits for the storyteller to enter the first night', async () => {
    const registry = createTestRegistry();
    const nights: number[] = [];
    registry.register({ id: 'imp', team: 'demon', firstNightOrder: 14, hooks: {
      onFirstNight: async ctx => { nights.push(ctx.self.seat); },
    } });
    const game = createGameSession({ roomId: ROOM, gameId: GAME, registry, random: createTestRandom() });
    await game.start(request());
    expect(game.lifecycle).toBe('ready');
    expect(game.knownIdentity(5)).toEqual({ role: 'imp', alignment: 'evil' });
    expect(nights).toEqual([]);
    await expect(game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' })).rejects.toThrow();
    await expect(game.dispatch({ type: 'enterNight' }, { kind: 'player', seat: 5 })).rejects.toThrow();
    await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    expect(game.lifecycle).toBe('running');
    expect(nights).toEqual([5]);
    await expect(game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' })).rejects.toThrow();
    expect(nights).toEqual([5]);
    game.close();
  });
  it('rejects commands before the first night has finished', async () => {
    const game = session();
    expect(() => game.state).toThrow('game has not started');
    await expect(game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' }))
      .rejects.toThrow('game has not started');
  });

  it('projects the knowledge snapshot delivered at deal time without falling back to the real role', async () => {
    const game = session();
    await game.start(request());

    // 发牌时引擎把所有座位的认知身份都送达了，普通角色就是真实角色。
    expect(game.knownIdentity(1)).toEqual({ role: 'washerwoman', alignment: 'good' });
    expect(game.knownIdentity(2)).toEqual({ role: 'librarian', alignment: 'good' });
    expect(game.knownIdentity(4)).toEqual({ role: 'poisoner', alignment: 'evil' });

    game.rememberIdentity(1, { role: 'monk', alignment: 'good' });
    expect(game.knownIdentity(1)).toEqual({ role: 'monk', alignment: 'good' });
    expect(game.project({ kind: 'player', seat: 1 })).toMatchObject({
      kind: 'player',
      self: { seat: 1, identity: { role: 'monk', alignment: 'good' } },
    });
    expect(game.project({ kind: 'player', seat: 2 })).toMatchObject({
      kind: 'player',
      self: { seat: 2, identity: { role: 'librarian', alignment: 'good' } },
    });
    expect(game.project({ kind: 'storyteller' })).toMatchObject({
      kind: 'storyteller',
      players: expect.arrayContaining([expect.objectContaining({ seat: 1, role: 'washerwoman' })]),
    });
  });

  it('delivers onSetup overrides to the owning seat before the first night', async () => {
    const registry = createTestRegistry();
    registry.register({
      id: 'test-disguised',
      team: 'townsfolk',
      hooks: {
        onSetup: async () => ({ role: 'monk', alignment: 'good' }),
      },
    });
    const game = createGameSession({
      roomId: ROOM,
      gameId: GAME,
      registry,
      random: createTestRandom(),
      gateway: createDecisionGateway(),
    });
    await game.start({
      ...request(),
      script: {
        roles: ['washerwoman', 'librarian', 'test-disguised', 'poisoner', 'imp'],
        minPlayers: 5,
        maxPlayers: 5,
      },
      seats: [
        { seat: 1, role: 'washerwoman' },
        { seat: 2, role: 'librarian' },
        { seat: 3, role: 'test-disguised' },
        { seat: 4, role: 'poisoner' },
        { seat: 5, role: 'imp' },
      ],
    });

    expect(game.knownIdentity(3)).toEqual({ role: 'monk', alignment: 'good' });
    expect(game.state.players.find((player) => player.seat === 3)!.role).toBe('test-disguised');
    expect(game.project({ kind: 'player', seat: 3 })).toMatchObject({
      kind: 'player',
      self: { seat: 3, identity: { role: 'monk', alignment: 'good' } },
    });
  });

  it('closes the day when a nomination is interrupted by an immediate execution', async () => {
    const registry = createTestRegistry();
    registry.register({
      id: 'virgin',
      team: 'townsfolk',
      hooks: {
        onNomination: async (ctx, event) =>
          event.nominee.seat === ctx.self.seat
            ? { immediateExecution: event.nominator }
            : undefined,
      },
    });
    const game = createGameSession({
      roomId: ROOM,
      gameId: GAME,
      registry,
      random: createTestRandom(),
      gateway: createDecisionGateway(),
    });
    await game.start({
      gameId: GAME,
      script: {
        roles: ['washerwoman', 'virgin', 'librarian', 'poisoner', 'imp'],
        minPlayers: 5,
        maxPlayers: 5,
      },
      seats: [
        { seat: 1, role: 'washerwoman' },
        { seat: 2, role: 'virgin' },
        { seat: 3, role: 'librarian' },
        { seat: 4, role: 'poisoner' },
        { seat: 5, role: 'imp' },
      ],
      options: { spectatorVisibility: 'public' },
    });
    await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
    await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
    const result = await nominateForTest(game, { type: 'nominate', nominee: 2 }, { kind: 'player', seat: 1 });

    expect(result).toMatchObject({
      checkpoints: [{ trigger: 'execution' }],
    });
    // 提名者当场被处决并关闭提名；白天仍等说书人手动收尾。
    expect(game.state.players.find((player) => player.seat === 1)!.alive).toBe(false);
    expect(game.state.dayState.executedToday).toBe(true);
    expect(game.state.dayState.dayEnded).toBe(false);
    expect(game.snapshot({ kind: 'storyteller' })).toMatchObject({
      dayStage: 'complete',
      voting: null,
    });

    // 说书人手动入夜：会话自动补 endDay，处决后的白天不会被卡住。
    await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    expect(game.state.phase).toBe('night');
    game.close();
  });

  it('runs exactly one start and closes its gateway on close', async () => {
    const gateway = createDecisionGateway();
    const game = session(gateway);
    await game.start(request());
    await expect(game.start(request())).rejects.toThrow('already started');

    const decision = gateway.open({
      kind: 'storyteller',
      question: { prompt: '选一个' },
      parse: (answer: unknown) => String(answer),
    });
    decision.catch(() => undefined);
    expect(game.pending).toHaveLength(1);
    expect(game.closed).toBe(false);

    game.close();
    expect(game.closed).toBe(true);
    expect(game.pending).toEqual([]);
    await expect(decision).rejects.toThrow('abandoned');
  });
});

it('publishes the frozen script rule list to everyone even when neither character is in play', async () => {
  const registry = { ...createTestRegistry(), interactions: officialInteractions };
  const gameId = 'rules-game' as GameId;
  const game = createGameSession({ roomId: 'rules-room' as RoomId, gameId, registry, random: createTestRandom(), manualProgression: true });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  // Metadata selection is based on the entire script; stub registration needs no hidden ability.
  registry.register({ id: 'sage', team: 'townsfolk', hooks: {} });
  registry.register({ id: 'recluse', team: 'outsider', hooks: {} });
  try {
    await game.start({
      gameId, script: { roles: [...roles, 'sage', 'recluse'], minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' },
    });
    const player = game.snapshot({ kind: 'player', seat: 1 }).interactionRules;
    const spectator = game.snapshot({ kind: 'spectator' }).interactionRules;
    const storyteller = game.snapshot({ kind: 'storyteller' }).interactionRules;
    expect(player).toEqual(spectator);
    expect(player).toEqual(storyteller);
    expect(player).toMatchObject({ version: officialInteractions.version, rules: [{ id: 'recluse-sage' }] });
    expect(JSON.stringify(player)).not.toContain('active');
    expect(JSON.stringify(player)).not.toContain('seat');
  } finally {
    game.close();
  }
});
