import { expect, it } from 'vitest';
import type { CharacterPlugin, GameId, RoomId } from '@ticktale/core';
import { actionCardSchema, roleActionSchema } from '@ticktale/protocol';
import { officialCharacters, createOfficialRegistry } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
it.each([false, true])('pairs and informs both twins in one scheduled first-night decision (deferred=%s)', async deferred => {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'twin-queue' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['soldier', 'mayor', 'fool', deferred ? 'monk' : 'eviltwin', deferred ? 'kazali' : 'imp'];
  const started = game.start({ gameId: game.gameId,
    script: { roles: [...new Set([...roles, 'eviltwin', 'chef', 'empath', 'knight'])], minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  let night: Promise<unknown> | undefined;
  const next = async () => {
    await expect.poll(() => game.pending.length).toBe(1);
    return game.pending[0]!;
  };
  try {
    await expect.poll(() => game.pending.length ? 'blocked' : game.snapshot(host).lifecycle).toBe('ready');
    await started;
    expect(game.snapshot(host).actionCards?.filter(card => card.displayRoleId === 'eviltwin')
      .map(card => card.viewer === 'storyteller' && card.storytellerDetails.questionType)).toEqual(deferred ? [] : ['initialIdentity']);
    night = game.dispatch({ type: 'enterNight' }, host);
    if (deferred) {
      game.answer((await next()).id, [4]);
      game.answer((await next()).id, 'eviltwin');
      game.answer((await next()).id, { confirmed: true }, true);
    }
    const decision = await next();
    const current = game.snapshot(host).actionCards!.find(card => card.decisionId === decision.id)!;
    const slots = game.snapshot(host).actions.filter(action => action.roleId === 'eviltwin' && !action.setup);
    expect(slots).toEqual([expect.objectContaining({ actorSeat: 4, state: 'running' })]);
    expect(actionCardSchema.parse(current)).toMatchObject({ displayRoleId: 'eviltwin', actorSeat: 4,
      groupId: slots[0]!.id, storytellerDetails: { questionType: 'choosePlayer' } });
    expect(current).not.toHaveProperty('storytellerDetails.preparation');
    game.answer(decision.id, [1], true);
    await expect.poll(() => game.state.journal.entries.flatMap(({ event }) =>
      event.type === 'information.received' && event.actualMessage.type === 'playerRole'
        ? [[event.recipientSeat, event.actualMessage.player.seat, event.actualMessage.role]] : []
    )).toEqual([[4, 1, 'soldier'], [1, 4, 'eviltwin']]);
    await night;
    const cards = game.snapshot(host).actionCards!;
    expect(cards.find(card => card.cardId === current.cardId)).toMatchObject({ content: { seats: [1] } });
    expect(game.pending).toHaveLength(0);
  } finally {
    game.close();
    await Promise.allSettled([started, night]);
  }
});

it.each([
  ['lycanthrope', 'mayor', 'fool', 'eviltwin', 'imp'],
  ['villageidiot', 'villageidiot', 'fool', 'boffin', 'imp'],
  ['alchemist', 'mayor', 'fool', 'boffin', 'imp'],
  ['puzzlemaster', 'mayor', 'fool', 'soldier', 'eviltwin', 'imp'],
])('finishes dealing without a role action for %s and its peers', async (...roles) => {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'deal-only' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom() });
  const start = game.start({ gameId: game.gameId, script: { roles: [...new Set([...roles, 'poisoner', 'chef'])], minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  let night: Promise<unknown> | undefined;
  try {
    await expect.poll(() => game.pending.length ? 'blocked' : game.snapshot(host).lifecycle).toBe('ready');
    await start;
    expect(game.pending).toEqual([]);
    night = game.dispatch({ type: 'enterNight' }, host);
    await expect.poll(() => game.pending.length).toBe(1);
    const first = roles[0] === 'alchemist' ? 'boffin' : roles[0];
    expect(game.snapshot(host).actionCards?.find(card => card.decisionId === game.pending[0]!.id))
      .toMatchObject({ displayRoleId: first, phaseKey: 'N1' });
  } finally { game.close(); await Promise.allSettled([start, night]); }
});

it('waits for a borrowed ability’s own first-night slot after an Alchemist chooses it', async () => {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'borrowed-twin' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['alchemist', 'mayor', 'fool', 'barber', 'goblin', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles: [...roles, 'eviltwin'], minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending.length).toBe(1);
    game.answer(game.pending[0]!.id, 'eviltwin', true);
    await expect.poll(() => game.pending.length).toBe(1);
    const snapshot = game.snapshot(host);
    const slot = snapshot.actions.find(action => action.roleId === 'eviltwin' && action.state === 'running');
    expect(slot).toMatchObject({ actorSeat: 1 });
    expect(snapshot.actionCards?.find(card => card.decisionId === game.pending[0]!.id))
      .toMatchObject({ groupId: slot!.id, displayRoleId: 'eviltwin', storytellerDetails: { questionType: 'choosePlayer' } });
    game.answer(game.pending[0]!.id, [5], true);
    await expect.poll(() => game.state.journal.entries.filter(({event}) =>
      event.type === 'information.received' && event.actualMessage.type === 'playerRole').length).toBe(2);
    await night;
  } finally { game.close(); await Promise.allSettled([night]); }
});

const demons = officialCharacters.filter(role => role.team === 'demon' && !role.setup?.virtual && !role.setup?.rules?.includes('majority-self'));
async function setup(demon: CharacterPlugin, options: { secondDemon?: boolean; noMinions?: boolean } = {}) {
  const registry = Object.assign(createTestRegistry(),{systemAbilities:createOfficialRegistry().systemAbilities});
  for(const id of ['test-town-a','test-town-b']) registry.register({id,team:'townsfolk',hooks:{}});
  registry.register(demon);
  registry.register({ id: 'test-minion', team: 'minion', hooks: {} });
  registry.register({ id: 'chef', team: 'townsfolk', hooks: {} });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'demon-queue' as GameId, registry, random: createTestRandom(), deliveryDelay: {minSeconds: 0, maxSeconds: 0} });
  await game.start({ gameId: game.gameId, script: { roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15 },
    seats: ['washerwoman', 'librarian', demon.setup?.outsiderDelta === 1 ? 'butler' : 'investigator', demon.setup?.deferredMinionSetup ? 'monk' : 'poisoner', demon.id, demon.id === 'lordoftyphon' ? 'test-minion' : 'test-town-a', 'test-town-b'].map((role, index) => ({ seat: index + 1, role })),
    options: { spectatorVisibility: 'public' } });
  // Exercise multi-Demon and no-Minion states independently of setup-distribution rules.
  if (options.secondDemon) game.state.players[2]!.role = demon.id;
  if (options.noMinions) game.state.players[3]!.role = 'monk';
  const night = game.dispatch({ type: 'enterNight' }, host);
  void night.catch(() => {});
  if (demon.setup?.deferredMinionSetup) {
    // Finish the actual pre-setup assignment before inspecting recognition.
    await expect.poll(() => game.pending[0]?.kind).toBe('choose');
    game.answer(game.pending[0]!.id, [4]);
    await expect.poll(() => (game.pending[0]?.question as {type?: string} | undefined)?.type).toBe('chooseRole');
    game.answer(game.pending[0]!.id, 'poisoner');
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    game.answer(game.pending[0]!.id, {confirmed: true}, true);
  }
  await expect.poll(() => game.pending.length).toBe(1);
  return { game, night };
}

it.each(demons)('queues the expected recognition and bluff steps for $id before answering', async demon => {
  const { game, night } = await setup(demon);
  try {
    expect(game.snapshot(host).actions.filter(action => action.setup)).toMatchObject([
      { actorSeat: 4, state: 'running', setup: { kind: 'minionRecognition', recipientSeats: demon.id === 'lordoftyphon' ? [4, 6] : [4] } },
      ...(demon.id === 'taowu' ? [] : [
        { actorSeat: 5, state: 'queued', setup: { kind: 'demonRecognition', recipientSeats: [5] } },
        { actorSeat: 5, state: 'queued', setup: { kind: 'demonBluffs', recipientSeats: [5] } },
      ]),
    ]);
    for (const action of game.snapshot(host).actions) {
      expect(roleActionSchema.parse(JSON.parse(JSON.stringify(action)))).toEqual(action);
    }
    const own = game.snapshot({ kind: 'player', seat: 5 }).actions;
    expect(own.filter(action => action.setup)).toEqual([]);
    if (demon.setup?.deferredMinionSetup) expect(own).toMatchObject([{roleId: demon.id, targets: [4], roleTargets: ['poisoner']}]);
    else expect(own).toEqual([]);
    expect(game.snapshot({kind: 'player', seat: 2}).actions).toEqual([]);
    expect(game.snapshot({ kind: 'spectator' }).actions).toEqual([]);
    if (demon.id === 'taowu') {
      const before = game.state.journal.entries.length;
      game.answer(game.pending[0]!.id, true, true);
      await night;
      expect(game.state.journal.entries.slice(before).flatMap(({ event }) => event.type === 'information.received' ? [event] : []))
        .toMatchObject([{ recipientSeat: 4, channel: 'setup', actualMessage: { type: 'teamRecognition', audience: 'minions' } }]);
    }
  } finally { game.close(); await night.catch(() => {}); }
});

it.each([
  ['legion', ['legion', 'legion', 'legion', 'legion', 'washerwoman', 'librarian', 'chef']],
  ['lil-monsta', ['washerwoman', 'librarian', 'investigator', 'chef', 'monk', 'poisoner', 'test-minion']],
] as const)('uses the real special composition and recognition declaration for %s', async (id, roles) => {
  const registry = Object.assign(createTestRegistry(), {systemAbilities: createOfficialRegistry().systemAbilities});
  registry.register(officialCharacters.find(role => role.id === id)!);
  registry.register({id: 'chef', team: 'townsfolk', hooks: {}});
  registry.register({id: 'test-minion', team: 'minion', hooks: {}});
  const game = createGameSession({roomId: '100001' as RoomId, gameId: 'special-recognition' as GameId, registry, random: createTestRandom()});
  await game.start({gameId: game.gameId, script: {roles: registry.all().map(role => role.id), minPlayers: 7, maxPlayers: 7},
    seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  const night = game.dispatch({type: 'enterNight'}, host); void night.catch(() => {});
  try {
    await expect.poll(() => game.pending.length).toBe(id === 'lil-monsta' ? 2 : 1);
    const setups = game.snapshot(host).actions.flatMap(action => action.setup ? [action.setup.kind] : []);
    expect(setups).not.toContain('demonBluffs');
    if (id === 'legion') {
      expect(setups).toEqual(['demonRecognition']);
      expect(game.snapshot(host).actions.find(action => action.setup)?.setup?.recipientSeats).toEqual([1, 2, 3, 4]);
      game.answer(game.pending[0]!.id, true);
      await expect.poll(() => game.state.journal.entries.filter(entry => entry.event.type === 'information.received'
        && entry.event.actualMessage.type === 'teamRecognition' && entry.event.actualMessage.groupRole === 'legion')
        .map(entry => entry.event.type === 'information.received' && entry.event.recipientSeat)).toEqual([1, 2, 3, 4]);
    } else {
      expect(setups).toEqual(['minionRecognition']);
      expect(setups).not.toContain('demonRecognition');
      expect(game.state.grantedAbilities).toEqual(expect.arrayContaining([expect.objectContaining({seat: 0, role: 'lil-monsta'})]));
      expect(game.pending.every(point => point.kind === 'choose')).toBe(true);
      for (const decision of game.pending) game.answer(decision.id, 6);
      await expect.poll(() => (game.pending[0]?.question as {form?: {type: string}} | undefined)?.form?.type).toBe('confirmation');
      expect(game.state.demonHolderSeat).toBeUndefined();
      game.answer(game.pending[0]!.id, {confirmed: true}, true);
      await expect.poll(() => (game.pending[0]?.question as {form?: {type: string}} | undefined)?.form?.type).toBe('recognition');
      game.answer(game.pending[0]!.id, true, true);
      await night;
      expect(game.state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'teamRecognition'
        ? [{seat:entry.event.recipientSeat, message:entry.event.actualMessage}] : [])).toEqual([6,7].map(seat => ({seat, message:{type:'teamRecognition',audience:'minions',demons:[],minions:expect.arrayContaining([{seat:6},{seat:7}])}})));
    }
  } finally {game.close(); await night.catch(() => {});}
});

it('keeps independent progress and bluff choices for every Demon', async () => {
  const { game, night } = await setup(demons.find(role => role.id === 'imp')!, { secondDemon: true });
  try {
    const queue = () => game.snapshot(host).actions.filter(action => action.setup);
    expect(queue().map(action => action.actorSeat)).toEqual([4, 3, 3, 5, 5]);
    const ids = queue().map(action => action.id);
    expect(new Set(ids).size).toBe(5);
    const bluffs = [['chef', 'monk', 'butler'], ['investigator', 'chef', 'butler']];
    let bluffIndex=0;
    for (let step = 0; step < 5; step++) {
      await expect.poll(() => game.pending.length).toBe(1);
      expect(queue().map(action => action.state)).toEqual(ids.map((_, index) => index < step ? 'completed' : index === step ? 'running' : 'queued'));
      if (queue()[step]!.setup?.kind === 'demonBluffs') {
        const id = game.pending[0]!.id;
        for (const invalid of [['imp', 'monk', 'butler'], ['chef', 'chef', 'butler'], ['chef', 'monk', 'missing'], ['chef', 'monk']]) {
          expect(() => game.answer(id, invalid, true)).toThrow();
          expect(game.pending[0]?.id).toBe(id);
        }
      }
      game.answer(game.pending[0]!.id, queue()[step]!.setup?.kind==='demonBluffs' ? bluffs[bluffIndex++] : true, true);
    }
    await night;
    expect(queue().map(action => action.id)).toEqual(ids);
    expect(queue().every(action => action.state === 'completed')).toBe(true);
    expect(queue().filter(action => action.setup?.kind === 'demonBluffs').map(action => action.roleTargets)).toEqual(bluffs);
    for (const [index, seat] of [3, 5].entries()) {
      const entries = game.journalPage({ kind: 'player', seat }, { afterOffset: 0, epoch: 'initial', limit: 100 }).entries;
      const received = entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'demonBluffs');
      expect(received).toHaveLength(1);
      expect(received[0]!.event).toMatchObject({ actualMessage: { bluffs: bluffs[index] } });
    }
  } finally { game.close(); await night.catch(() => {}); }
});

it('keeps system decisions and delivered cards in their preplanned setup slots', async () => {
  const { game, night } = await setup(demons.find(role => role.id === 'imp')!);
  try {
    for (const kind of ['minionRecognition', 'demonRecognition', 'demonBluffs'] as const) {
      await expect.poll(() => game.snapshot(host).actions.find(action => action.setup?.kind === kind)?.state).toBe('running');
      const snapshot = game.snapshot(host);
      const slot = snapshot.actions.find(action => action.setup?.kind === kind)!;
      const decision = game.pending[0]!;
      expect(snapshot.actionCards?.find(card => card.decisionId === decision.id)?.groupId).toBe(slot.id);
      game.answer(decision.id, kind === 'demonBluffs' ? ['chef', 'monk', 'butler'] : true, true);
    }
    await night;
    const snapshot = game.snapshot(host);
    for (const slot of snapshot.actions.filter(action => action.setup)) {
      const cards = snapshot.actionCards?.filter(card => card.groupId === slot.id) ?? [];
      expect(cards.some(card => card.stage === 'delivered')).toBe(true);
      expect(cards.every(card => !card.displayRoleId)).toBe(true);
    }
  } finally { game.close(); await night.catch(() => {}); }
});

it('omits the Minion delivery when there are no Minions', async () => {
  const { game, night } = await setup(demons.find(role => role.id === 'imp')!, { noMinions: true });
  try {
    expect(game.snapshot(host).actions.map(action => action.setup?.kind)).toEqual(['demonRecognition', 'demonBluffs']);
  } finally { game.close(); await night.catch(() => {}); }
});
