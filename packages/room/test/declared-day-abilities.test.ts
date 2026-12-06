import { expect, it, vi } from 'vitest';
import type { CharacterPlugin, GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '../src/game-session.js';
import { knownDayAbilities } from '../src/day-abilities.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
import { nominateForTest, reviewDeclarationForTest as approveDeclarationForTest } from './day-test-helpers.js';

const host = {kind: 'storyteller'} as const;
const actor = {kind: 'player', seat: 1} as const;
const clocks = new WeakMap<ReturnType<typeof createGameSession>, (milliseconds: number) => void>();
async function reviewDeclarationForTest(game: ReturnType<typeof createGameSession>, allow = true) {
  const review = await approveDeclarationForTest(game, allow);
  if (allow) {
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    clocks.get(game)!(2250); game.tick();
  }
  return review;
}
function customPlugin(visit = vi.fn()): CharacterPlugin {
  return {
    id: 'unlisted-researcher', team: 'townsfolk', actsWhileDead: true,
    dayAbilities: {
      declarations: [{id: 'unlisted-ceremony', matches: claim => claim.type === 'custom' && claim.tag === 'unlisted-ceremony',
        allowDead: true, stages: ['chat', 'nominations', 'debate', 'execution', 'complete'], interrupts: ['debate', 'vote'],
        quota: {key: 'unlisted-budget', limit: 2}}],
      visits: [{id: 'unlisted-visit', matches: request => request.type === 'unlisted-visit', allowDead: true,
        stages: ['chat', 'nominations', 'complete']}],
      project: view => ({abilities: [{role: view.role, epoch: 'custom', remaining: 9}]}),
    },
    hooks: {onPrivateVisit: async (_ctx, event) => {if (event.request.type === 'unlisted-visit') visit();}},
  };
}
async function day(plugin = customPlugin()) {
  let now = 1000;
  const registry = createTestRegistry(); registry.register(plugin);
  const game = createGameSession({roomId: 'declared-room' as RoomId, gameId: 'declared-game' as GameId,
    registry, random: createTestRandom(), manualProgression: true, now: () => now});
  clocks.set(game, milliseconds => { now += milliseconds; });
  const roles = [plugin.id, 'librarian', 'investigator', 'poisoner', 'imp'];
  await game.start({gameId: game.gameId, script: {roles, minPlayers: 5, maxPlayers: 5},
    seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host);
  return {game, registry};
}
const ceremony = (intentId: string) => ({type: 'publicClaim', intentId,
  claim: {type: 'custom', tag: 'unlisted-ceremony', text: '公开表演'}} as const);

it('projects an arbitrary plugin without a host role list or fixed five-use limit', () => {
  const registry = createTestRegistry(); registry.register(customPlugin());
  expect(knownDayAbilities({registry, seat: 1, role: 'unlisted-researcher', day: 1, entries: []}))
    .toEqual([{role: 'unlisted-researcher', epoch: 'custom', remaining: 9}]);
});

it('keeps visible capability epochs unchanged when unrelated hidden journal events are added', async () => {
  async function observe(hidden: boolean) {
    const plugin = customPlugin();
    const registry = createTestRegistry();
    registry.register({...plugin, dayAbilities: {...plugin.dayAbilities,
      project: view => ({abilities: [{role: view.role, remaining: 9, epoch: view.entries.at(-1)?.id ?? 'initial'}]})}});
    if (hidden) registry.register({id: 'librarian', team: 'townsfolk', hooks: {onSetup: ctx => ctx.action.run('unrelated', async () => {
      ctx.action.resolve({outcome: 'effective'});
    })}});
    const game = createGameSession({roomId: 'same-room' as RoomId, gameId: 'same-game' as GameId, registry,
      random: createTestRandom(), manualProgression: true});
    const roles = [plugin.id, 'librarian', 'investigator', 'poisoner', 'imp'];
    try {
      await game.start({gameId: game.gameId, script: {roles, minPlayers: 5, maxPlayers: 5},
        seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
      await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host);
      const snapshot = game.snapshot(actor);
      return {abilities: snapshot.dayAbilities, entries: game.journalPage(actor,
        {afterOffset: 0, epoch: snapshot.journalEpoch, limit: 100}).entries};
    } finally {game.close();}
  }
  const original = await observe(false), changed = await observe(true);
  expect(changed.entries).toEqual(original.entries);
  expect(changed.abilities).toEqual(original.abilities);
});

it('consumes declared public quotas for approved and rejected dead-player performances', async () => {
  const {game} = await day();
  try {
    await game.dispatch({type: 'storytellerKill', target: 2}, host);
    const fakeActor = {kind: 'player', seat: 2} as const;
    const rejected = game.dispatch(ceremony('rejected'), fakeActor);
    await reviewDeclarationForTest(game, false); await rejected;
    const accepted = game.dispatch(ceremony('accepted'), fakeActor);
    await reviewDeclarationForTest(game); await accepted;
    await expect(game.dispatch(ceremony('third'), fakeActor)).rejects.toThrow();
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
    await game.dispatch(ceremony('accepted'), fakeActor);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  } finally {game.close();}
});

it('accepts an arbitrary declared private visit after death without a host request whitelist', async () => {
  const visit = vi.fn(); const {game} = await day(customPlugin(visit));
  try {
    await game.dispatch({type: 'storytellerKill', target: 1}, host);
    const command = {type: 'privateVisit', intentId: 'private', request: {type: 'unlisted-visit'}} as const;
    await game.dispatch(command, actor); await game.dispatch(command, actor);
    expect(visit).toHaveBeenCalledTimes(1);
  } finally {game.close();}
});

it('uses one intent identity for review, plugin presentation, engine resolution and replay', async () => {
  const plugin = customPlugin(); const calls = vi.fn();
  const {game} = await day({...plugin, dayAbilities: {...plugin.dayAbilities, declarations: [{id: 'pulse',
    matches: claim => claim.type === 'custom' && claim.tag === 'pulse',
    presentation: () => ({ability: 'pulse', target: 2, intentId: 'plugin-local-id'}),
    resultText: (_claim, died) => died ? 'target died' : 'no death', logResolution: true}]},
    hooks: {onPublicClaim: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || event.claim.tag !== 'pulse') return;
      calls(); await ctx.kill(ctx.players.find(player => player.seat === 2)!);
    }}});
  const command = {type: 'publicClaim', intentId: 'network-action', claim: {type: 'custom', tag: 'pulse'}} as const;
  try {
    const work = game.dispatch(command, actor); await reviewDeclarationForTest(game); await work;
    expect(game.snapshot(actor).declarationResult).toMatchObject({intentId: 'network-action', text: 'target died'});
    await game.dispatch(command, actor);
    expect(calls).toHaveBeenCalledTimes(1);
    const resolutions = game.state.journal.entries.filter(entry => entry.event.type === 'declaration.resolved');
    expect(resolutions).toHaveLength(1);
    expect(resolutions[0]!.event).toMatchObject({intentId: 'network-action', died: true});
  } finally {game.close();}
});

it('matches declaration permissions against publicly known target life rather than hidden actual life', async () => {
  const plugin = customPlugin();
  const {game, registry} = await day({...plugin, dayAbilities: {...plugin.dayAbilities, declarations: [{id: 'perceived-target',
    matches: claim => 'guesses' in claim && claim.guesses[0]?.target.alive === true,
    quota: {key: 'perceived-target-budget', limit: 2}}]}});
  registry.register({id: 'juggler', team: 'townsfolk', hooks: {}, dayAbilities: {}});
  try {
    game.state.players[1]!.alive = false;
    const command = {type: 'publicClaim', intentId: 'visible-target-life',
      claim: {type: 'roleGuess', guesses: [{target: 2, role: 'imp'}]}} as const;
    const work = game.dispatch(command, actor); await reviewDeclarationForTest(game); await work;
    expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['perceived-target-budget']);
  } finally {game.close();}
});

it('permits a new declared action to interrupt the existing vote writer', async () => {
  const {game} = await day();
  try {
    await game.dispatch({type: 'nominations'}, host);
    await nominateForTest(game, {type: 'nominate', nominee: 5}, {kind: 'player', seat: 3});
    const vote = game.dispatch({type: 'startVote'}, host);
    await expect.poll(() => game.snapshot(actor).voting?.id).toBeTruthy();
    expect(game.supportsDeclarationInterrupt(ceremony('interruption').claim)).toBe(true);
    const interrupt = game.interruptDeclaration(ceremony('interruption'), actor);
    await reviewDeclarationForTest(game); await interrupt;
    const id = game.snapshot(actor).voting!.id;
    while (game.snapshot(actor).voting?.cursor !== undefined && game.snapshot(actor).voting!.cursor < game.snapshot(actor).voting!.order.length) game.advanceVote(id);
    await vote;
    expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim'
      && entry.event.claim.type === 'custom' && entry.event.claim.tag === 'unlisted-ceremony')).toBe(true);
  } finally {game.close();}
});
