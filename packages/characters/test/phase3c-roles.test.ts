import {expect, it, vi} from 'vitest';
import {createDayBus, createDayPolicies, createNightScheduler, evaluateWinCondition, runNight, type CharacterPlugin} from '@ticktale/core';
import {executeSeat} from '../../core/src/day/execution.js';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {makeRegistry, testPlayer, testState} from '../../core/test/night-test-kit.js';
import {createTestHost} from '../../core/test/production-test-host.js';
import {officialInteractions} from '../src/interactions/index.js';
import {organGrinder} from '../src/minions/organ-grinder.js';
import {leviathan} from '../src/demons/leviathan.js';
import {farmer} from '../src/townsfolk/farmer.js';
import {banshee} from '../src/townsfolk/banshee.js';
import {ravenkeeper} from '../src/townsfolk/ravenkeeper.js';
import {sage} from '../src/townsfolk/sage.js';
import {soldier} from '../src/townsfolk/soldier.js';
import {monk} from '../src/townsfolk/monk.js';
import {innkeeper} from '../src/townsfolk/innkeeper.js';
import {exorcist} from '../src/townsfolk/exorcist.js';
import {grandmother} from '../src/townsfolk/grandmother.js';
import {mayor} from '../src/townsfolk/mayor.js';
import {king} from '../src/townsfolk/king.js';
import {butler} from '../src/outsiders/butler.js';
import {alchemist} from '../src/townsfolk/alchemist.js';
import {runVoting} from '../../core/src/day/voting.js';
import {goon} from '../src/outsiders/goon.js';

function fixture(role: string, answers: unknown[] = [], extras: CharacterPlugin[] = [], roles?: string[]) {
  const registry = makeRegistry([organGrinder, leviathan, {id: 'plain', team: 'townsfolk', hooks: {}},
    {id: 'minion', team: 'minion', hooks: {}}, {id: 'demon', team: 'demon', hooks: {}}, ...extras]);
  Object.assign(registry, {interactions: officialInteractions});
  const initial = roles ?? [role, 'plain', 'plain', 'minion', role === 'leviathan' ? 'plain' : 'demon'];
  const state = testState('day', 1, initial.map((id, index) => testPlayer(index + 1, {role: id, alignment: ['demon', 'minion'].includes(registry.get(id)!.team) ? 'evil' : 'good'})));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, {autoConfirm: true}));
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const bus = createDayBus(state, {registry, buildContext: host.factory.buildContext, buildGrantedContext: host.factory.buildGrantedContext});
  const night = async () => {state.phase = 'night'; const scheduler = createNightScheduler(state, registry); await runNight(state, {registry, scheduler, buildContext: request => host.factory.buildNightContext(request)});};
  const execute = (seat: number, nominator?: number) => executeSeat(state, seat, {registry, bus, deathResolver: host.deathResolver}, nominator);
  const verdict = (trigger: 'execution' | 'dusk') => evaluateWinCondition(state, {registry, buildContext: host.factory.buildContext, buildGrantedContext: host.factory.buildGrantedContext}, {trigger});
  return {state, registry, host, ctx, bus, night, execute, verdict};
}
it('a sober Organ Grinder declares secret voting', () => {
  const h = fixture('organgrinder'); expect(organGrinder.hooks.passive?.voteVisibility?.(h.ctx())).toBe('blind');
});
it('Organ Grinder can become drunk until dusk, then resume its voting policy', async () => {
  const h = fixture('organgrinder', [[1]]); await h.night();
  expect(h.ctx().self.status.drunk).toBe(true); expect(organGrinder.hooks.passive?.voteVisibility?.(h.ctx())).toBe('public');
  h.state.phase = 'day'; await h.bus.emit({type: 'dusk'});
  expect(h.ctx().self.status.drunk).toBe(false); expect(organGrinder.hooks.passive?.voteVisibility?.(h.ctx())).toBe('blind');
});
it('an externally impaired Organ Grinder does not provide secrecy', async () => {
  const h = fixture('organgrinder'); await h.ctx(5).update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});});
  expect(organGrinder.hooks.passive?.voteVisibility?.(h.ctx())).toBe('public');
});
it('Leviathan announces its presence and day only once per dawn', async () => {
  const h = fixture('leviathan'); await h.bus.emit({type: 'dawn'}); await h.bus.emit({type: 'dawn'});
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'ability.announced')).toHaveLength(1);
});
it('Leviathan counts a protected good execution that did not kill, then a second good execution', async () => {
  const h = fixture('leviathan', [], [{id: 'survivor', team: 'townsfolk', hooks: {passive: {deathImmunity: () => true}}}], ['leviathan', 'survivor', 'plain', 'minion', 'plain']);
  expect((await h.execute(2)).died).toBe(false);
  expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'execution', current: null})).toBeNull();
  h.state.dayNumber++; h.state.dayState.executedToday = false; await h.execute(3);
  expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'execution', current: null})).toMatchObject({winner: 'evil'});
});
it('Leviathan wins at the fifth dusk but not earlier, and poisoning suppresses its claim', async () => {
  const h = fixture('leviathan'); h.state.dayNumber = 4;
  expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'dusk', current: null})).toBeNull();
  h.state.dayNumber = 5; expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'dusk', current: null})).toMatchObject({winner: 'evil'});
  await h.ctx(5).update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});});
  expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'dusk', current: null})).toBeNull();
});
it('Leviathan declares no ordinary night kill', () => {expect(leviathan.hooks.onNight).toBeUndefined();});
it('Leviathan kills and activates a selected Banshee through the true death pipeline', async () => {
  const h = fixture('leviathan', [[2]], [banshee], ['leviathan', 'banshee', 'plain', 'minion', 'plain']);
  await h.night(); expect(h.state.players[1]!.alive).toBe(false);
  expect(createDayPolicies(h.state, h.registry, h.host.factory).actual(2)).toMatchObject({allowWhileDead: true, maxVotesPerNomination: 2});
});
it('Leviathan lets a living Farmer use succession without a fabricated death', async () => {
  const h = fixture('leviathan', [[2], [3]], [farmer], ['leviathan', 'farmer', 'plain', 'minion', 'plain']);
  await h.night(); expect(h.state.players[1]!.alive).toBe(true); expect(h.state.players[2]!.role).toBe('farmer');
  expect(h.ctx().history.deaths).toHaveLength(0);
});
it('Leviathan lets a living Ravenkeeper choose and learn without dying', async () => {
  const h = fixture('leviathan', [[2], [3]], [ravenkeeper], ['leviathan', 'ravenkeeper', 'plain', 'minion', 'plain']);
  await h.night(); expect(h.state.players[1]!.alive).toBe(true); expect(h.ctx().history.deaths).toHaveLength(0);
  expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2 && entry.event.actualMessage.type === 'playerRole')).toBe(true);
});
it('Leviathan gives a living Sage truthful killer information without a death event', async () => {
  const h = fixture('leviathan', [[2], {type: 'demonKillerAmongTwo', players: [{seat: 1}, {seat: 3}]}], [sage], ['leviathan', 'sage', 'plain', 'minion', 'plain']);
  await h.night(); expect(h.state.players[1]!.alive).toBe(true); expect(h.ctx().history.deaths).toHaveLength(0);
  expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2 && entry.event.actualMessage.type === 'demonKillerAmongTwo')).toBe(true);
});
it.each([1, 4])('Leviathan execution of Soldier requires the Leviathan nomination (nominator=%s)', async nominator => {
  const h = fixture('leviathan', [], [soldier], ['leviathan', 'soldier', 'plain', 'minion', 'plain']);
  await h.execute(2, nominator); expect((await h.verdict('execution')).verdict?.winner ?? null).toBe(nominator === 1 ? 'good' : null);
});
it.each([['monk', [[3]]], ['innkeeper', [[3, 5], [5]]], ['exorcist', [[3]]]] as const)('Leviathan respects a real %s choice after dawn cleared ordinary night protection', async (role, answers) => {
  const plugin = {monk, innkeeper, exorcist}[role];
  const h = fixture('leviathan', [...answers], [plugin], ['leviathan', role, 'plain', 'minion', 'plain']);
  await h.night(); h.state.phase = 'day'; h.state.dayNumber = 2; await h.bus.emit({type: 'dawn'});
  await h.execute(3, 1); expect((await h.verdict('execution')).verdict?.winner).toBe('good');
});
it('Grandmother loses when the grandchild actually dies by execution with Leviathan in play', async () => {
  const h = fixture('leviathan', [], [grandmother], ['leviathan', 'grandmother', 'plain', 'minion', 'plain']);
  await h.ctx(2).update(draft => {draft.state.grandmother = {seat: 3};});
  await h.execute(3); expect((await h.verdict('execution')).verdict?.winner).toBe('evil');
});
it('Mayor wins on the fifth unexecuted day with Leviathan even above three living players', async () => {
  const h = fixture('leviathan', [], [mayor], ['leviathan', 'mayor', 'plain', 'minion', 'plain']);
  h.state.dayNumber = 5; expect((await h.verdict('dusk')).verdict?.winner).toBe('good');
});
it('King gets its real information with just one dead player while Leviathan is in play', async () => {
  const h = fixture('leviathan', [{type: 'kingRole', role: 'plain'}], [king], ['leviathan', 'king', 'plain', 'minion', 'plain']);
  await h.ctx(5).kill(h.state.players[2]!); await h.night();
  expect(h.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2 && entry.event.actualMessage.type === 'kingRole')).toBe(true);
});
it.each([false, true])('blind Butler votes follow the actual master hand at settlement (%s)', async masterVotes => {
  const h = fixture('organgrinder', [[3], {votes: 0}, {votes: 0}, {votes: 0}, 'inFavor', {votes: masterVotes ? 1 : 0}], [butler], ['organgrinder', 'butler', 'plain', 'minion', 'demon']);
  h.state.phase = 'night'; await butler.hooks.onNight!(h.ctx(2) as never); h.state.phase = 'day';
  const outcome = await runVoting(h.state, {nominator: 1, nominee: 3}, {bus: h.bus, gateway: h.host.gateway, visibility: 'blind'});
  expect(outcome.votes).toBe(masterVotes ? 2 : 0);
});
it('blind Butler publicly allows a hand without exposing the master hand', () => {
  const policy = butler.dayAbilities!.project!({seat: 2, publiclyAlive: true, voteVisibility: 'blind', entries: [], raisedSeats: []} as never);
  expect(policy.vote?.unlocked).toBe(true);
});
it('Alchemist and actual Organ Grinder are both drunk when neither has external drunkenness', async () => {
  const h = fixture('alchemist', [{id: 'organgrinder'}], [alchemist], ['alchemist', 'organgrinder', 'plain', 'minion', 'demon']);
  await alchemist.hooks.onSetup!(h.ctx());
  expect(h.ctx().self.status.drunk).toBe(true); expect(h.ctx(2).self.status.drunk).toBe(true);
  expect(createDayPolicies(h.state, h.registry, h.host.factory).voteVisibility!()).toBe('public');
});
it('external drunkenness on one linked role frees the other and recovery reconciles once', async () => {
  const h = fixture('alchemist', [{id: 'organgrinder'}], [alchemist], ['alchemist', 'organgrinder', 'plain', 'minion', 'demon']);
  await alchemist.hooks.onSetup!(h.ctx()); let effect: any;
  await h.ctx(5).update(draft => {effect = draft.effects.create({target: 2, kind: 'drunk'});});
  expect(h.ctx().self.status.drunk).toBe(false); expect(h.ctx(2).self.status.drunk).toBe(true);
  expect(createDayPolicies(h.state, h.registry, h.host.factory).voteVisibility!()).toBe('blind');
  await h.ctx(5).update(draft => {draft.effects.end(effect);});
  expect(h.ctx().self.status.drunk).toBe(true); expect(h.ctx(2).self.status.drunk).toBe(true);
});
it('losing the Alchemist gift ends its linked drunkenness on the real Organ Grinder', async () => {
  const h = fixture('alchemist', [{id: 'organgrinder'}], [alchemist], ['alchemist', 'organgrinder', 'plain', 'minion', 'demon']);
  await alchemist.hooks.onSetup!(h.ctx()); const grant = h.state.grantedAbilities!.find(g => g.role === 'organgrinder')!;
  await h.ctx().revokeAbility!(grant.id);
  expect(h.ctx(2).self.status.drunk).toBe(false);
});
it('removing the actual Organ Grinder refreshes the now illegal Alchemist gift privately', async () => {
  const h = fixture('alchemist', [{id: 'organgrinder'}, {id: 'minion'}], [alchemist], ['alchemist', 'organgrinder', 'plain', 'minion', 'demon']);
  await alchemist.hooks.onSetup!(h.ctx()); await h.ctx(5).changeRole(h.state.players[1]!, 'minion');
  expect(h.state.grantedAbilities?.some(grant => grant.role === 'organgrinder')).toBe(false);
  expect(h.state.grantedAbilities?.some(grant => grant.role === 'minion')).toBe(true);
  expect(h.ctx().self.status.drunk).toBe(false);
});
it('a living but registered-dead Organ Grinder keeps its real secrecy ability', async () => {
  const h = fixture('organgrinder'); await h.ctx().appearDead();
  expect(organGrinder.hooks.passive?.voteVisibility?.(h.ctx())).toBe('blind');
});
it.each([1, 2])('linked drunkenness is restored after seat %s dies and revives', async seat => {
  const h = fixture('alchemist', [{id: 'organgrinder'}], [alchemist], ['alchemist', 'organgrinder', 'plain', 'minion', 'demon']);
  await alchemist.hooks.onSetup!(h.ctx()); await h.ctx(5).kill(h.state.players[seat - 1]!);
  expect(h.ctx(seat === 1 ? 2 : 1).self.status.drunk).toBe(false);
  await h.ctx(5).revive(h.state.players[seat - 1]!);
  expect([h.ctx().self.status.drunk, h.ctx(2).self.status.drunk]).toEqual([true, true]);
});
it('Leviathan public selection candidates do not reveal unannounced night deaths', async () => {
  const h = fixture('leviathan', [[3]], [farmer], ['leviathan', 'farmer', 'plain', 'minion', 'plain']);
  h.state.phase = 'night'; await h.ctx(4).kill(h.state.players[4]!); const open = vi.spyOn(h.host.gateway, 'open');
  await h.night();
  const request = open.mock.calls.map(([request]) => request).find(request => request.kind === 'choose')!;
  expect((request.question as {candidates: {seat: number; alive: boolean}[]}).candidates.find(player => player.seat === 5)).toEqual({seat: 5, alive: true});
});
it('Leviathan does not acquire execution marks from executions during poisoning', async () => {
  const h = fixture('leviathan'); let poison: any;
  await h.ctx(4).update(draft => {poison = draft.effects.create({target: 1, kind: 'poisoned'});});
  await h.execute(2); h.state.dayNumber++; h.state.dayState.executedToday = false; await h.execute(3);
  await h.ctx(4).update(draft => {draft.effects.end(poison);});
  expect(await leviathan.hooks.winClaim!(h.ctx(), {trigger: 'execution', current: null})).toBeNull();
});
it.each([4, 5])('Leviathan completes a public attempt without retrying on hidden target eligibility (%s)', async seat => {
  const h = fixture('leviathan', [[seat]], [farmer], ['leviathan', 'farmer', 'plain', 'minion', 'plain']);
  h.state.phase = 'night'; await h.ctx(4).kill(h.state.players[4]!); const open = vi.spyOn(h.host.gateway, 'open'); await h.night();
  expect(open.mock.calls.filter(([request]) => request.kind === 'choose')).toHaveLength(1);
  expect(h.state.players[1]!.alive).toBe(true); expect(h.state.players[2]!.role).toBe('plain');
});
it.each(['good', 'evil'] as const)('Leviathan notifies a chosen Goon only when qualified at choice time (%s)', async alignment => {
  const h = fixture('leviathan', [[2]], [farmer, goon], ['leviathan', 'goon', 'plain', 'minion', 'plain']);
  h.state.players[1]!.alignment = alignment; const chosen = vi.spyOn(goon.hooks, 'onChosen');
  try {await h.night(); expect(chosen).toHaveBeenCalledTimes(alignment === 'good' ? 1 : 0); expect(h.ctx().self.status.drunk).toBe(alignment === 'good');}
  finally {vi.restoreAllMocks();}
});
it('a poisoned actual Leviathan still triggers a qualified sober Goon while its own benefit fails', async () => {
  const h = fixture('leviathan', [[2]], [farmer, goon], ['leviathan', 'goon', 'plain', 'minion', 'plain']);
  await h.ctx(4).update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});}); const chosen = vi.spyOn(goon.hooks, 'onChosen');
  try {await h.night(); expect(chosen).toHaveBeenCalledTimes(1); expect(h.state.players[1]!.alignment).toBe('evil'); expect(h.state.players[2]!.role).toBe('plain');}
  finally {vi.restoreAllMocks();}
});
it('a storyteller-held Organ Grinder can self-drunk without a physical seat or owner malady', async () => {
  const h = fixture('plain', [true]);
  const gift = await h.ctx(5).grantAbility!({role: 'organgrinder', seat: 0, granter: null, impairmentMode: 'none'});
  const ctx = h.host.factory.buildGrantedContext!(gift);
  expect(organGrinder.hooks.passive!.voteVisibility!(ctx)).toBe('blind');
  await h.night(); expect(organGrinder.hooks.passive!.voteVisibility!(ctx)).toBe('public');
  expect(h.state.players.every(player => player.status.effects.length === 0)).toBe(true);
  await h.bus.emit({type: 'dusk'}); expect(organGrinder.hooks.passive!.voteVisibility!(ctx)).toBe('blind');
});
