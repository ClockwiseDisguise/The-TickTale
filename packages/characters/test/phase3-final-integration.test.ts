import {expect, it} from 'vitest';
import {createGameEngine, projectGameView, type CharacterPlugin, type GameId, type PluginContext} from '@ticktale/core';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {makeRegistry} from '../../core/test/night-test-kit.js';
import {officialInteractions} from '../src/interactions/index.js';
import {boffin} from '../src/minions/boffin.js';
import {golem} from '../src/outsiders/golem.js';
import {snakeCharmer} from '../src/townsfolk/snake-charmer.js';
import {alchemist} from '../src/townsfolk/alchemist.js';
import {philosopher} from '../src/townsfolk/philosopher.js';

const host = {kind: 'storyteller'} as const;
async function start(answers: unknown[], hidden = false, control?: (ctx: PluginContext) => void, acquired?: (ctx: PluginContext) => void) {
  const observe = (plugin: CharacterPlugin): CharacterPlugin => !acquired ? plugin : {...plugin, hooks: {...plugin.hooks,
    onSetup: async ctx => { const result = await plugin.hooks.onSetup?.(ctx); acquired(ctx); return result; }}};
  const registry = makeRegistry([boffin, observe(golem), snakeCharmer, alchemist, observe(philosopher),
    ...['town-a', 'town-b', 'town-c'].map(id => ({id, team: 'townsfolk' as const, hooks: {onSetup: (ctx: PluginContext) => { if (id === 'town-a') control?.(ctx); }}})),
    {id: 'minion', team: 'minion', hooks: {}}, {id: 'demon', team: 'demon', hooks: {}},
  ]);
  Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, gateway: createStubDecisionGateway(answers, {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items}});
  const roles = hidden ? ['alchemist', 'demon', 'town-a', 'town-b', 'minion'] : ['boffin', 'demon', 'town-a', 'town-b', 'town-c'];
  await engine.start({gameId: 'phase3-final' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 5},
    seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  return engine;
}
const abstentions = () => Array.from({length: 5}, () => ({votes: 0}));
it('Boffin knowing a Golem gift retains ordinary nomination rights on the next day', async () => {
  const engine = await start(['golem', ...abstentions()]);
  await engine.dispatch({type: 'enterDay', actor: host});
  await engine.dispatch({type: 'nominate', actor: {kind: 'player', seat: 1}, nominee: 3});
  await engine.dispatch({type: 'endDay', actor: host}); await engine.dispatch({type: 'enterNight', actor: host}); await engine.dispatch({type: 'enterDay', actor: host});
  expect(engine.getPublicDayPolicy(1).maxNominationsPerDay).toBe(1);
  expect(() => engine.assertCanAttemptNomination({nominator: 1, nominee: 4})).not.toThrow();
});
it('the actual Golem recipient retains its one-use public obligation and separate private ownership receipt', async () => {
  const engine = await start(['golem', ...abstentions()]); await engine.dispatch({type: 'enterDay', actor: host});
  await engine.dispatch({type: 'nominate', actor: {kind: 'player', seat: 2}, nominee: 3});
  expect(engine.getPublicDayPolicy(2).maxNominationsPerDay).toBe(0);
  expect(engine.getPublicDayPolicy(1).maxNominationsPerDay).toBe(1);
  const receipts = engine.state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event] : []);
  expect(receipts).toEqual(expect.arrayContaining([
    expect.objectContaining({recipientSeat: 1, actualMessage: {type: 'abilityGrant', role: 'golem', direction: 'given'}}),
    expect.objectContaining({recipientSeat: 2, actualMessage: {type: 'abilityGrant', role: 'golem', direction: 'received'}}),
  ]));
});
it('a hidden Alchemist-Boffin gift informs only the Demon of the granted role', async () => {
  const engine = await start(['boffin', 'golem'], true);
  const messages = (seat: number) => projectGameView(engine.state, {kind: 'player', seat}).journal.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  expect(messages(1)).not.toContainEqual(expect.objectContaining({role: 'golem'}));
  expect(messages(2)).toContainEqual({type: 'abilityGrant', role: 'golem', direction: 'received'});
  expect(messages(3)).not.toContainEqual(expect.objectContaining({role: 'golem'}));
  expect(engine.getPublicDayPolicy(1).maxNominationsPerDay).toBe(1);
});
it('a Demon with the real Boffin-granted Snake Charmer can choose itself and poison that ability', async () => {
  const engine = await start(['snakecharmer', [2]]);
  expect(engine.state.players[1]).toMatchObject({role: 'demon', alignment: 'evil', alive: true});
  const gift = engine.state.grantedAbilities!.find(grant => grant.role === 'snakecharmer')!;
  expect(engine.state.players[1]!.status.effects).toEqual(expect.arrayContaining([
    expect.objectContaining({kind: 'poisoned', state: 'active', abilityScope: gift.id, source: expect.objectContaining({key: 'snakecharmer-permanent-poison'})}),
  ]));
});

it.each(['drunk', 'poisoned'] as const)('a Boffin-Philosopher-Golem chain follows the Boffin %s status', async kind => {
  let control!: PluginContext;
  const engine = await start(['philosopher', 'golem', ...abstentions()], false, ctx => { control = ctx; });
  await control.update(draft => { draft.effects.create({target: 1, kind}); });
  expect(control.abilityIsEffective({seat: 2, alive: true}, 'philosopher')).toBe(false);
  await engine.dispatch({type: 'enterDay', actor: host});
  await engine.dispatch({type: 'nominate', actor: {kind: 'player', seat: 2}, nominee: 3});
  expect(engine.state.players[2]!.alive).toBe(true);
});
it.each(['drunk', 'poisoned'] as const)('a Boffin-Philosopher-Golem chain ignores the Demon own %s status', async kind => {
  let control!: PluginContext;
  const engine = await start(['philosopher', 'golem', ...abstentions()], false, ctx => { control = ctx; });
  await control.update(draft => { draft.effects.create({target: 2, kind}); });
  expect(control.abilityIsEffective({seat: 2, alive: true}, 'philosopher')).toBe(true);
  await engine.dispatch({type: 'enterDay', actor: host});
  await engine.dispatch({type: 'nominate', actor: {kind: 'player', seat: 2}, nominee: 3});
  expect(engine.state.players[2]!.alive).toBe(false);
});

it.each(['philosopher', 'golem'])('poison scoped to the %s grant stops the nested Golem without poisoning the Demon', async role => {
  let control!: PluginContext;
  const acquired = new Map<string, PluginContext>();
  const engine = await start(['philosopher', 'golem', ...abstentions()], false, ctx => { control = ctx; }, ctx => { acquired.set(ctx.ability.role, ctx); });
  await acquired.get(role)!.update(draft => { draft.effects.create({target: 2, kind: 'poisoned'}); });
  expect(control.players.find(player => player.seat === 2)!.status.poisoned).toBe(false);
  expect(control.abilityIsEffective({seat: 2, alive: true}, 'philosopher')).toBe(role !== 'philosopher');
  expect(control.abilityIsEffective({seat: 2, alive: true}, 'golem')).toBe(false);
  await engine.dispatch({type: 'enterDay', actor: host});
  await engine.dispatch({type: 'nominate', actor: {kind: 'player', seat: 2}, nominee: 3});
  expect(engine.state.players[2]!.alive).toBe(true);
});
