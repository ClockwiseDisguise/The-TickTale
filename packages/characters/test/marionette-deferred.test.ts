import { expect, it } from 'vitest';
import { createGameEngine, createInteractionRegistry, validateSetup, type CharacterPlugin, type GameId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { marionette } from '../src/minions/marionette.js';
import { summoner } from '../src/minions/summoner.js';
import { lilMonsta } from '../src/demons/lil-monsta.js';
import { summonerMarionette } from '../src/interactions/summoner/marionette.js';
import { lilMonstaMarionette } from '../src/interactions/lil-monsta/marionette.js';
import { drunk } from '../src/outsiders/drunk.js';
import { jiubao } from '../src/outsiders/jiubao.js';
import { puzzlemaster } from '../src/outsiders/puzzlemaster.js';
import { lycanthrope } from '../src/townsfolk/lycanthrope.js';

const goodRoles: CharacterPlugin[] = Array.from({ length: 12 }, (_, index) => ({ id: `plain-${index + 1}`, team: 'townsfolk', hooks: {} }));
const imp: CharacterPlugin = { id: 'imp', team: 'demon', hooks: {} };
const minion: CharacterPlugin = { id: 'other-minion', team: 'minion', hooks: {} };
function registry() {
  return Object.assign(makeRegistry([marionette, summoner, lilMonsta, imp, minion, ...goodRoles]), {
    interactions: createInteractionRegistry([summonerMarionette, lilMonstaMarionette], 'deferred-marionette'),
  });
}
const random = { next: () => 0, int: (min: number) => min, pick: <T>(values: readonly T[]) => values[0]!, shuffle: <T>(values: readonly T[]) => values };
function request(roles: string[], _reg: ReturnType<typeof registry>, source: 'summoner' | 'lil-monsta') {
  return { gameId: `deferred-${source}` as GameId, script: { roles: [...new Set([...roles, source, 'marionette', 'imp', ...goodRoles.map(role => role.id)])], minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), setupChoices: new Map([[1, { disguise: 'plain-9' }]]), options: { spectatorVisibility: 'public' as const } };
}
function identities(engine: ReturnType<typeof createGameEngine>, seat: number) {
  return engine.state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'identity' ? [entry.event.actualMessage] : []);
}

it.each([[7, false], [5, false], [7, true]] as const)('召唤师在 %i 号生成恶魔后才添加邻座提线木偶（无座预留 %s）', async (targetSeat, reserved) => {
  const reg = registry();
  const roles = ['marionette', 'plain-1', 'plain-2', 'plain-3', 'summoner', 'plain-4', 'plain-5', 'plain-6', 'plain-7', 'plain-8'];
  const setup = reserved
    ? { ...request(['plain-9', ...roles.slice(1)], reg, 'summoner'), reservedMinion: 'marionette', setupChoices: new Map() }
    : request(roles, reg, 'summoner');
  expect(validateSetup(setup, { registry: reg }).ok).toBe(true);
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random,
    gateway: createStubDecisionGateway([['plain-10', 'plain-11', 'plain-12'], [targetSeat], 'imp', [6]], { autoConfirm: true }) });
  await engine.start(setup);
  expect(engine.state.players[0]).toMatchObject({ role: 'plain-9', alignment: 'good' });
  expect(engine.state.players.some(player => player.role === 'marionette')).toBe(false);
  expect(engine.state.players.filter(player => player.alignment === 'evil')).toHaveLength(1);
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  for (let day = 1; day <= 2; day++) {
    await engine.dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } });
    await engine.dispatch({ type: 'endDay', actor: { kind: 'storyteller' } });
    await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  }
  expect(engine.state.players[targetSeat - 1]).toMatchObject({ role: 'imp', alignment: 'evil' });
  expect(engine.state.players[5]).toMatchObject({ role: 'marionette', alignment: 'evil' });
  expect(engine.state.players[0]).toMatchObject({ role: 'plain-9', alignment: 'good' });
  expect(engine.state.players.filter(player => player.alignment === 'evil')).toHaveLength(targetSeat === 5 ? 2 : 3);
  expect(identities(engine, 6).every(identity => identity.role === 'plain-4' && identity.alignment === 'good')).toBe(true);
  expect(identities(engine, 6)).toHaveLength(2);
});

it('预留的提线木偶不占座，跟随首次照看者入场，之后更换照看者也不会重复指定', async () => {
  const reg = registry();
  const roles = ['plain-1', 'plain-2', 'plain-3', 'plain-4', 'other-minion'];
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random,
    gateway: createStubDecisionGateway([[3], [4], [2], []], { autoConfirm: true }) });
  await engine.start({ ...request(roles, reg, 'lil-monsta'), reservedMinion: 'marionette', setupChoices: new Map() });
  expect(engine.state.players.map(player => player.role)).toEqual(roles);
  expect(engine.state.journal.entries.some(entry => entry.event.type === 'identity.changed')).toBe(false);
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  expect(engine.state.demonHolderSeat).toBe(3);
  expect(engine.state.players[3]).toMatchObject({ role: 'marionette', alignment: 'evil' });
  expect(identities(engine, 4).every(message => message.role === 'plain-4' && message.alignment === 'good')).toBe(true);
  for (const type of ['enterDay', 'endDay', 'enterNight'] as const) {
    await engine.dispatch({ type, actor: { kind: 'storyteller' } });
  }
  expect(engine.state.demonHolderSeat).toBe(2);
  expect(engine.state.players.filter(player => player.role === 'marionette').map(player => player.seat)).toEqual([4]);
});

it('Lil Monsta waits for its actual holder before adding a neighboring Marionette without revealing evil to either former good seat', async () => {
  const reg = registry(); const roles = ['marionette', 'plain-1', 'plain-2', 'plain-3', 'other-minion'];
  const setup = request(roles, reg, 'lil-monsta');
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random,
    gateway: createStubDecisionGateway([[3], [4]], { autoConfirm: true }) });
  await engine.start(setup);
  expect(engine.state.players[0]).toMatchObject({ role: 'plain-9', alignment: 'good' });
  expect(engine.state.players.some(player => player.role === 'marionette')).toBe(false);
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  expect(engine.state.demonHolderSeat).toBe(3);
  expect(engine.state.players[2]).toMatchObject({ role: 'plain-2', alignment: 'good' });
  expect(engine.state.players[3]).toMatchObject({ role: 'marionette', alignment: 'evil' });
  expect(engine.state.players[0]).toMatchObject({ role: 'plain-9', alignment: 'good' });
  expect(identities(engine, 4)).toEqual([{ type: 'identity', role: 'plain-3', alignment: 'good' }, { type: 'identity', role: 'plain-3', alignment: 'good' }]);
});

it.each([jiubao, puzzlemaster, lycanthrope])('延迟提线木偶先发 $id 身份，入夜后才指定目标', async role => {
  const reg = registry(); reg.register(role);
  const setup = request(['marionette', 'plain-1', 'plain-2', 'plain-3', 'other-minion'], reg, 'lil-monsta');
  setup.script.roles.push(role.id);
  setup.setupChoices.set(1, { disguise: role.id });
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random,
    gateway: createStubDecisionGateway([[2], [3], [4]], { autoConfirm: true }) });
  const choices = () => engine.state.journal.entries.flatMap(({ event }) =>
    event.type === 'ruling.made' && event.role === role.id && event.rule === 'choosePlayer' ? [event.answer] : []);
  await engine.start(setup);
  expect(identities(engine, 1)).toEqual([{ type: 'identity', role: role.id, alignment: 'good' }]);
  expect(choices()).toEqual([]);
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  expect(choices()).toEqual([[2]]);
});

it('延迟提线木偶发成酒鬼时，发牌只选择酒鬼的认知身份', async () => {
  const reg = registry(); reg.register(drunk);
  const setup = request(['marionette', 'plain-1', 'plain-2', 'plain-3', 'other-minion'], reg, 'lil-monsta');
  setup.script.roles.push('drunk');
  setup.setupChoices.set(1, { disguise: 'drunk' });
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random,
    gateway: createStubDecisionGateway(['plain-9']) });
  await engine.start(setup);
  expect(engine.state.players[0]?.role).toBe('drunk');
  expect(identities(engine, 1)).toEqual([{ type: 'identity', role: 'plain-9', alignment: 'good' }]);
});

it('only explicitly deferred no-Demon setups relax the demon-neighbor setup rule', () => {
  const reg = registry(); const roles = ['marionette', 'plain-1', 'plain-2', 'plain-3', 'summoner', 'plain-4', 'plain-5', 'plain-6', 'plain-7', 'plain-8'];
  reg.register({ ...summoner, setup: { noStartingDemon: true } });
  expect(validateSetup(request(roles, reg, 'summoner'), { registry: reg }).issues.some(issue => issue.code === 'demon-neighbor-required')).toBe(true);
});

it('a Drunk who already learned a Townsfolk identity keeps that same delivered identity when becoming the deferred Marionette', async () => {
  const reg = registry(); reg.register(drunk); reg.register({ ...minion, setup: { outsiderDelta: 1 } });
  const setup = request(['marionette', 'plain-1', 'plain-2', 'drunk', 'other-minion'], reg, 'lil-monsta');
  setup.setupChoices.set(4, { disguise: 'plain-10' });
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random, gateway: createStubDecisionGateway([[3], [4]], { autoConfirm: true }) });
  await engine.start(setup);
  expect(engine.state.players[3]).toMatchObject({ role: 'drunk', alignment: 'good' });
  expect(identities(engine, 4)).toEqual([{ type: 'identity', role: 'plain-10', alignment: 'good' }]);
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  expect(engine.state.players[3]).toMatchObject({ role: 'marionette', alignment: 'evil' });
  expect(identities(engine, 4)).toEqual([{ type: 'identity', role: 'plain-10', alignment: 'good' }, { type: 'identity', role: 'plain-10', alignment: 'good' }]);
});

it('candidate policy rejects an impossible living Demon but allows a dead Lil Monsta holder without a living-neighbor quota', async () => {
  const reg = registry();
  const state = testState('night', 1, ['plain-1', 'other-minion', 'plain-2', 'summoner', 'plain-3'].map((role, index) => testPlayer(index + 1, { role, alignment: index === 1 || index === 3 ? 'evil' : 'good' })));
  const host = createTestHost(state, reg);
  const summonerCtx = host.factory.buildContext(state.players[3]!);
  await summonerCtx.gameFlags.set('marionette.deferred.pending', { reservedSeat: 1 });
  expect(summonerCtx.interactions.playerChoiceCandidates({ candidates: summonerCtx.players, count: 1 }).map(player => player.seat)).not.toContain(3);
  const chosen = summonerCtx.choose.player({ prompt: '召唤候选', candidates: summonerCtx.players });
  const decision = host.gateway.pending()[0]!;
  expect(() => host.gateway.answer(decision.id, [3])).toThrow();
  expect(state.players[2]).toMatchObject({ role: 'plain-2', alignment: 'good' });
  host.gateway.answer(decision.id, [2]); await chosen;
  state.players[2]!.alive = false;
  const grant = await summonerCtx.grantAbility!({ seat: 0, role: 'lil-monsta', granter: null });
  const lilCtx = host.factory.buildGrantedContext!(grant);
  expect(lilCtx.interactions.playerChoiceCandidates({ candidates: lilCtx.players, count: 1 }).map(player => player.seat)).toContain(3);
});

it('a dead Lil Monsta caretaker with no good neighbors completes the real night and ends the game without an impossible Marionette question', async () => {
  const reg = registry();
  reg.register({ ...minion, firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.kill({ seat: 3, alive: true });
    await ctx.changeAlignment({ seat: 2, alive: true }, 'evil');
    await ctx.changeAlignment({ seat: 4, alive: true }, 'evil');
  } } });
  const engine = createGameEngine({ registry: reg, deferFirstNight: true, random, gateway: createStubDecisionGateway([[3]], { autoConfirm: true }) });
  await engine.start(request(['marionette', 'plain-1', 'plain-2', 'plain-3', 'other-minion'], reg, 'lil-monsta'));
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  expect(engine.state.demonHolderSeat).toBe(3);
  expect(engine.state.players.some(player => player.role === 'marionette')).toBe(false);
  const result = await engine.dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } });
  expect(result.verdict).toMatchObject({ winner: 'good', reason: 'all-demons-dead' });
});

it('a holder established by a different actual ability reconciles the pending Marionette immediately', async () => {
  const reg = registry(); reg.register({ id: 'hatter', team: 'outsider', hooks: {} });
  const state = testState('night', 1, ['plain-1', 'plain-2', 'plain-3', 'plain-4', 'hatter'].map((role, index) => testPlayer(index + 1, { role })));
  const host = createTestHost(state, reg, createStubDecisionGateway([[4]], { autoConfirm: true }));
  const ctx = host.factory.buildContext(state.players[4]!);
  await ctx.gameFlags.set('marionette.deferred.pending', { reservedSeat: 1 });
  await ctx.informPlayer({ seat: 4, alive: true }, { type: 'identity', role: 'plain-4', alignment: 'good' });
  ctx.setDemonHolder(3); await ctx.interactions.emit({ type: 'reconcile' });
  expect(state.players[3]).toMatchObject({ role: 'marionette', alignment: 'evil' });
  expect(ctx.knownIdentityFor({ seat: 4, alive: true })).toEqual({ role: 'plain-4', alignment: 'good' });
});
