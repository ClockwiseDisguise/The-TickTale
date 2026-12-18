import {expect, it} from 'vitest';
import {createDayBus, createGameEngine, type CharacterPlugin, type GameId} from '@ticktale/core';
import {evilInformation} from '../src/system/evil-information.js';
import {officialInteractions} from '../src/interactions/index.js';
import {princess} from '../src/townsfolk/princess.js';
import {mastermind} from '../src/minions/mastermind.js';
import {scarletWoman} from '../src/minions/scarlet-woman.js';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {executeSeat} from '../../core/src/day/execution.js';
import {createTestHost} from '../../core/test/production-test-host.js';
import {makeRegistry, testPlayer, testState} from '../../core/test/night-test-kit.js';

async function fixture(id: string, answers: unknown[] = [], roles = [id, 'town', 'town', 'minion', 'demon'], extra: CharacterPlugin[] = []) {
  const loaders = {cultleader: async () => (await import('../src/townsfolk/cult-leader.js')).cultLeader,
    psychopath: async () => (await import('../src/minions/psychopath.js')).psychopath,
    boomdandy: async () => (await import('../src/minions/boomdandy.js')).boomdandy,
    alhadikhia: async () => (await import('../src/demons/al-hadikhia.js')).alHadikhia};
  const plugin: CharacterPlugin = await loaders[id as keyof typeof loaders]();
  const registry = makeRegistry([plugin, ...extra, {id: 'town', team: 'townsfolk', hooks: {}}, {id: 'minion', team: 'minion', hooks: {}}, {id: 'demon', team: 'demon', hooks: {}}]);
  Object.assign(registry, {interactions: officialInteractions});
  const state = testState('day', 1, roles.map((role, i) => testPlayer(i + 1, {role, alignment: ['minion', 'demon'].includes(registry.get(role)!.team) ? 'evil' : 'good'})));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, {autoConfirm: true}));
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const bus = createDayBus(state, {registry, buildContext: host.factory.buildContext, buildGrantedContext: grant => host.factory.buildGrantedContext!(grant)});
  for (const player of state.players) await registry.get(player.role)?.hooks.onSetup?.(ctx(player.seat));
  const night = () => host.factory.buildNightContext({owner: state.players[0]!, role: id, nightNumber: 2, night: {insert() {}, suppress() {}, suppressWake() {}, awaken() {}}});
  return {state, registry, host, ctx, plugin, bus, night};
}
it.each([['rock', 'paper', true], ['rock', 'rock', false], ['rock', 'scissors', false]])('execution contest %s/%s, death=%s', async (own, other, dies) => {
  const h = await fixture('psychopath', [own, other]);
  const votes = h.state.players.map(p => p.votes);
  const outcome = await executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2);
  expect(outcome.died).toBe(dies);
  expect(h.state.dayState.executedToday).toBe(true);
  expect(h.state.players.map(p => p.votes)).toEqual([dies ? 1 : votes[0], ...votes.slice(1)]);
});
it('an impaired execution contest does not open choices', async () => {
  const h = await fixture('psychopath');
  await h.ctx(2).update(d => { d.effects.create({target: 1, kind: 'poisoned'}); });
  expect((await executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2)).died).toBe(true);
});
it('public killing is used once each day, including an impaired use', async () => {
  const h = await fixture('psychopath');
  await h.ctx(2).update(d => { d.effects.create({target: 1, kind: 'poisoned'}); });
  await h.bus.emit({type: 'publicClaim', player: {seat: 1, alive: true}, claim: {type: 'custom', tag: 'psychopath', text: '2'}});
  await h.ctx(2).update(d => { d.effects.purify(1, 'poisoned'); });
  await h.bus.emit({type: 'publicClaim', player: {seat: 1, alive: true}, claim: {type: 'custom', tag: 'psychopath', text: '3'}});
  expect(h.state.players[1]!.alive).toBe(true); expect(h.state.players[2]!.alive).toBe(true);
});
it('all good joiners win a cult without consuming dead votes', async () => {
  const h = await fixture('cultleader', ['join', 'join', 'join', 'decline', 'decline']);
  h.state.players[1]!.alive = false; h.state.players[1]!.votes = 0;
  const claim = {type: 'custom', tag: 'cultleader'} as const;
  await h.bus.emit({type: 'publicClaim', player: {seat: 1, alive: true}, claim});
  await h.plugin.dayAbilities!.declarations![0]!.perform!(h.ctx(), claim);
  const verdict = await h.plugin.hooks.winClaim!(h.ctx(), {trigger: 'publicClaim', current: null});
  expect(verdict?.winner).toBe('good'); expect(h.state.players[1]!.votes).toBe(0);
});
it('Al-Hadikhia reveals targets sequentially and kills all three who chose to live', async () => {
  const h = await fixture('alhadikhia', [[2, 3, 4], 'live', 'live', 'live']);
  h.state.phase = 'night';
  await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players.slice(1, 4).map(p => p.alive)).toEqual([false, false, false]);
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced').length).toBeGreaterThanOrEqual(3);
});
it('Al-Hadikhia can choose nobody without public disclosure', async () => {
  const h = await fixture('alhadikhia', [[]]); h.state.phase = 'night';
  await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players.every(p => p.alive)).toBe(true);
  expect(h.state.journal.entries.some(e => e.event.type === 'ability.announced')).toBe(false);
});
it('Al-Hadikhia stops before reviving a dead Demon after the last living Demon dies', async () => {
  const h = await fixture('alhadikhia', [[1, 3, 2], 'die'], ['alhadikhia', 'town', 'demon', 'town', 'town']);
  h.state.phase = 'night'; h.state.players[2]!.alive = false;
  await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players[2]!.alive).toBe(false);
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced')).toHaveLength(1);
});
it('Al-Hadikhia stops the final death sequence at the two-survivor evil victory', async () => {
  const h = await fixture('alhadikhia', [[2, 3, 1], 'live', 'live', 'live'], ['alhadikhia', 'town', 'town', 'minion']);
  h.state.phase = 'night'; await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players.map(p => p.alive)).toEqual([true, false, false, true]);
});

it('system bluff delivery obeys a plugin declaration without a role special case', async () => {
  const plugins: CharacterPlugin[] = [{id: 'shared-demon', team: 'demon', recognition: {bluffs: false, project: (_ctx, plan) => plan}, hooks: {}},
    {id: 'ordinary-minion', team: 'minion', hooks: {}}, ...Array.from({length: 8}, (_, i) => ({id: `town-${i}`, team: 'townsfolk' as const, hooks: {}}))];
  const registry = makeRegistry(plugins); Object.assign(registry, {systemAbilities: [evilInformation]});
  const engine = createGameEngine({registry, gateway: createStubDecisionGateway([true, true], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await expect(engine.start({gameId: 'phase4-bluff' as GameId, script: {roles: plugins.map(p => p.id), minPlayers: 7, maxPlayers: 7},
    seats: ['shared-demon', 'ordinary-minion', ...Array.from({length: 5}, (_, i) => `town-${i}`)].map((role, i) => ({seat: i + 1, role})),
    options: {spectatorVisibility: 'public'}})).resolves.toBeDefined();
  expect(engine.state.journal.entries.some(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'demonBluffs')).toBe(false);
});

it('a fake Cult Leader runs the same public ceremony but cannot claim victory', async () => {
  const h = await fixture('cultleader', ['join', 'join', 'join', 'join', 'join'], ['town', 'town', 'town', 'minion', 'demon']);
  const claim = {type: 'custom', tag: 'cultleader'} as const;
  await h.bus.emit({type: 'publicClaim', player: {seat: 1, alive: true}, claim});
  await h.plugin.dayAbilities!.declarations![0]!.perform!(h.ctx(), claim);
  expect(h.state.journal.entries.filter(e => e.event.type === 'group-choice.resolved')).toHaveLength(5);
  expect(await h.plugin.hooks.winClaim!(h.ctx(), {trigger: 'publicClaim', current: null})).toBeNull();
});
it('Boomdandy executes the normal death pipeline, retains the Demon and leaves a tie alone', async () => {
  const h = await fixture('boomdandy', [[2, 3], 5, 5, 2, 2, 3]);
  await executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2);
  expect(h.state.players.filter(p => p.alive).map(p => p.seat)).toEqual([2, 3, 5]);
  expect(h.state.players[0]!.votes).toBe(1);
  expect(h.state.journal.entries.filter(e => e.event.type === 'group-choice.resolved')).toHaveLength(5);
});
it('Princess protection covers reviving three targets and the final all-alive kill batch', async () => {
  const h = await fixture('alhadikhia', [[3, 4, 5], 'live', 'live', 'live'], ['alhadikhia', 'princess', 'town', 'town', 'town'], [princess]);
  await h.bus.emit({type: 'nomination', nominator: {seat: 2, alive: true}, nominee: {seat: 3, alive: true}});
  await executeSeat(h.state, 3, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2);
  h.state.phase = 'night'; await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players.slice(2).every(p => p.alive)).toBe(true);
});
it('rejects a survivor list without any living Demon before the explosion', async () => {
  const h = await fixture('boomdandy', [[2,3,4]], ['boomdandy','town','town','town','legion','legion'],
    [{id: 'legion', team: 'demon', hooks: {}}]);
  await expect(executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2))
    .rejects.toThrow(/scripted answer did not pass validation/);
  expect(h.state.players.slice(1).every(player => player.alive)).toBe(true);
});
it('Boomdandy reduces multiple living Demons to three survivors without protecting every Demon', async () => {
  const h = await fixture('boomdandy', [[2, 3, 4], 2, 2, 3, 3, 4, 4],
    ['boomdandy', 'legion', 'legion', 'legion', 'legion', 'legion'], [{id: 'legion', team: 'demon', hooks: {}}]);
  await executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 2);
  expect(h.state.players.filter(p => p.alive).map(p => p.seat)).toEqual([2, 3, 4]);
});
it.each([['live', 'evil'], ['die', 'good']])('Mastermind trial resolves choice=%s to %s without ordinary deaths', async (last, winner) => {
  const h = await fixture('alhadikhia', [[3, 4, 5], 'live', 'live', last], ['alhadikhia', 'mastermind', 'town', 'town', 'town'], [mastermind]);
  await executeSeat(h.state, 1, {registry: h.registry, bus: h.bus, deathResolver: h.host.deathResolver}, 3);
  h.state.phase = 'night'; await h.plugin.hooks.onNight!(h.night());
  expect(h.state.players.slice(1).every(p => p.alive)).toBe(true);
  expect(await mastermind.hooks.winClaim!(h.ctx(2), {trigger: 'dawn', current: null})).toMatchObject({winner});
});
it('reviving the original Al-Hadikhia returns its Scarlet Woman successor to Scarlet Woman', async () => {
  const h = await fixture('alhadikhia', [], ['alhadikhia', 'scarlet-woman', 'town', 'town', 'town'], [scarletWoman]);
  await h.ctx(3).kill(h.ctx().self);
  expect(h.state.players[1]!.role).toBe('alhadikhia');
  await h.ctx(3).revive({seat: 1, alive: false});
  expect(h.state.players[1]!.role).toBe('scarlet-woman');
});
