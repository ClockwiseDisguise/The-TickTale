import { expect, it } from 'vitest';
import { createDayPolicies, recordGameEvent, type CharacterPlugin } from '@ticktale/core';
import { officialInteractions } from '../src/interactions/index.js';
import { createDayBus } from '../../core/src/day/day-bus.js';
import { acceptNomination } from '../../core/src/day/nomination.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { golem } from '../src/outsiders/golem.js';
import { banshee } from '../src/townsfolk/banshee.js';
import { vortox } from '../src/demons/vortox.js';
import { vizier } from '../src/minions/vizier.js';
import { politician } from '../src/outsiders/politician.js';
import { magician } from '../src/townsfolk/magician.js';
import { philosopher } from '../src/townsfolk/philosopher.js';
import type { NightContext } from '@ticktale/core';

function fixture(role: string, answers: unknown[] = [], extras: CharacterPlugin[] = []) {
  const registry = makeRegistry([golem, banshee, vizier,
    { id: 'plain', team: 'townsfolk', hooks: {} }, { id: 'minion', team: 'minion', hooks: {} },
    { id: 'demon', team: 'demon', hooks: {} }, ...extras]);
  Object.assign(registry, { interactions: officialInteractions });
  const state = testState('day', 1, [role, 'plain', 'plain', 'minion', 'demon'].map((id, i) => testPlayer(i + 1, {
    role: id, alignment: ['minion', 'demon'].includes(registry.get(id)!.team) ? 'evil' : 'good',
  })));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers));
  recordGameEvent(state, { audience: { kind: 'seat', seat: 1 }, event: { type: 'information.received', recipientSeat: 1,
    channel: 'setup', actualMessage: { type: 'identity', role, alignment: state.players[0]!.alignment } } });
  const bus = createDayBus(state, { registry, buildContext: host.factory.buildContext, buildGrantedContext: host.factory.buildGrantedContext });
  const policies = createDayPolicies(state, registry, host.factory);
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const kill = (seat: number, demon = false) => ctx(5).kill(state.players[seat - 1]!, demon ? { tags: ['demon-ability'] } : undefined);
  const poison = () => ctx(5).update(d => { d.effects.create({ target: 1, kind: 'poisoned' }); });
  const nominate = (target: number) => acceptNomination(state, { nominator: 1, nominee: target }, { bus, gateway: host.gateway, policies });
  const vote = () => bus.emit({ type: 'postVote', nominator: state.players[2]!, nominee: state.players[1]!,
    ballots: [{ voter: state.players[2]!, votes: 0 }], rawBallots: [{ voter: state.players[2]!, votes: 1 }],
    votes: 0, threshold: 3, result: 'rejected', tied: false, invalidated: false });
  return { state, registry, host, ctx, bus, policies, kill, poison, nominate, vote };
}

it('Golem kills a non-Demon on accepted nomination without executing or cancelling the ballot', async () => {
  const h = fixture('golem');
  expect(await h.nominate(2)).toBeNull();
  expect(h.state.players[1]!.alive).toBe(false);
  expect(h.state.journal.entries.some(entry => entry.event.type === 'life.announced' && entry.event.seat === 2 && !entry.event.alive)).toBe(true);
  expect(h.state.dayState.executedToday).toBe(false);
  expect(h.state.dayState.acceptedNomination).toMatchObject({ nominator: 1, nominee: 2 });
});
it('Golem honors a target registering as Demon', async () => {
  const mask: CharacterPlugin = { id: 'mask', team: 'outsider', hooks: { onIdentityRegistration: async (_ctx, event) =>
    event.reading === 'team' ? { ...event.truth, team: 'demon' } : event.truth } };
  const h = fixture('golem', [], [mask]); h.state.players[1]!.role = 'mask';
  await h.nominate(2); expect(h.state.players[1]!.alive).toBe(true);
});
it('Golem retains its one-use nomination obligation when an impaired nomination caused no kill', async () => {
  const h = fixture('golem'); await h.poison(); await h.nominate(2);
  expect(h.state.players[1]!.alive).toBe(true);
  h.state.dayNumber = 2; delete h.state.dayState.acceptedNomination;
  await expect(h.nominate(3)).rejects.toThrow();
});
it('an actual granted Golem runs from the carrier without changing their identity', async () => {
  const h = fixture('plain'); await h.ctx().grantAbility!({ role: 'golem' });
  await h.nominate(2); expect(h.state.players[1]!.alive).toBe(false); expect(h.state.players[0]!.role).toBe('plain');
});
it('Banshee immediately announces a true Demon death and provides repeatable two-vote policy', async () => {
  const h = fixture('banshee'); h.state.phase = 'night'; await h.kill(1, true);
  expect(h.state.journal.entries.some(e => e.audience.kind === 'public' && e.event.type === 'life.announced' && e.event.seat === 1 && !e.event.alive)).toBe(true);
  expect(h.policies.actual(1)).toMatchObject({ allowWhileDead: true, maxNominationsPerDay: 2, maxVotesPerNomination: 2, consumeDeadVote: false });
  expect(h.policies.public(1)).toMatchObject({ allowWhileDead: true, maxVotesPerNomination: 2 });
});
it.each([true, false])('Vortox in play only publishes the Banshee death for a Demon kill (kill=%s)', async byDemon => {
  const h = fixture('banshee', [], [vortox]);
  h.state.phase = 'night';
  h.state.players[4]!.role = 'vortox';
  if (byDemon) await h.kill(1, true);
  else await h.ctx(2).kill(h.ctx(1).self);
  const publicEvents = h.state.journal.entries.filter(entry => entry.audience.kind === 'public').map(entry => entry.event);
  expect(publicEvents.filter(event => event.type === 'life.announced' && event.seat === 1 && !event.alive)).toHaveLength(byDemon ? 1 : 0);
  expect(publicEvents.filter(event => event.type === 'ability.announced')).toHaveLength(byDemon ? 1 : 0);
  expect(JSON.stringify(publicEvents)).not.toMatch(/vortox|涡流|sourceSeat/i);
});
it.each(['poisoned', 'other-death'])('Banshee does not activate after %s', async condition => {
  const h = fixture('banshee'); h.state.phase = 'night';
  if (condition === 'poisoned') await h.poison();
  await h.kill(1, condition === 'poisoned');
  expect(h.policies.actual(1)).toMatchObject({ allowWhileDead: false, maxVotesPerNomination: 1 });
});
it('Banshee revival clears its previously activated extra rights', async () => {
  const h = fixture('banshee'); await h.kill(1, true); await h.ctx(2).revive(h.state.players[0]!);
  expect(h.policies.actual(1)).toMatchObject({ allowWhileDead: false, maxVotesPerNomination: 1 });
});
it('Vizier is protected during day but can die at night', async () => {
  const h = fixture('vizier'); await h.kill(1); expect(h.state.players[0]!.alive).toBe(true);
  h.state.phase = 'night'; await h.kill(1); expect(h.state.players[0]!.alive).toBe(false);
});
it('Vizier may force execution after a good raw hand was reduced to zero weight', async () => {
  const h = fixture('vizier', [[2]]); expect(await h.vote()).toMatchObject({ immediateExecution: { seat: 2 } });
});
it('an impaired Vizier cannot choose a forced execution', async () => {
  const h = fixture('vizier'); await h.poison(); expect(await h.vote()).toEqual({ immediateExecution: null });
});
it('Vizier announces its seat only once after the first dawn', async () => {
  const h = fixture('vizier'); await h.bus.emit({ type: 'dawn' }); await h.bus.emit({ type: 'dawn' });
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced')).toHaveLength(1);
});

it('Courtier impairment privately informs Vizier while preserving day protection', async () => {
  const h = fixture('vizier', [], [{ id: 'courtier', team: 'townsfolk', hooks: {} }]);
  h.state.players[2]!.role = 'courtier';
  await h.ctx(3).update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
  await h.kill(1);
  expect(h.state.players[0]!.alive).toBe(true);
  expect(h.state.journal.entries.some(e => e.audience.kind === 'seat' && e.audience.seat === 1
    && e.event.type === 'information.received' && e.event.actualMessage.type === 'abilityState' && !e.event.actualMessage.active)).toBe(true);
  await h.ctx(3).update(draft => { draft.effects.purify(1); });
  await h.poison();
  await h.ctx(5).update(draft => { draft.effects.purify(1); });
  const notices = h.state.journal.entries.flatMap(entry => entry.event.type === 'information.received'
    && entry.event.actualMessage.type === 'abilityState' ? [[entry.audience, entry.event.actualMessage.active]] : []);
  expect(notices).toEqual([[{ kind: 'seat', seat: 1 }, false], [{ kind: 'seat', seat: 1 }, true]]);
});
it('Preacher silence disables Vizier execution power but preserves its jinxed day protection', async () => {
  const h = fixture('vizier', [], [{ id: 'preacher', team: 'townsfolk', hooks: {} }]);
  h.state.players[2]!.role = 'preacher'; await h.ctx(3).silenceAbility(h.state.players[0]!);
  expect(h.ctx().ability.active).toBe(false);
  await h.kill(1); expect(h.state.players[0]!.alive).toBe(true);
  expect(await h.vote()).toEqual({ immediateExecution: null });
});

it.each([['alsaahir'], ['investigator'], ['investigator', 'alsaahir']])('hides the Vizier announcement with %s in the script alone', async (...roles) => {
  const h = fixture('vizier', [], roles.map(id => ({ id, team: 'townsfolk', hooks: {} })));
  await h.bus.emit({ type: 'dawn' });
  expect(h.state.journal.entries.some(entry => entry.event.type === 'ability.announced')).toBe(false);
});
it('sends the current choice only to an effective Vizier and replaces the previous execution restriction', async () => {
  const h = fixture('vizier', [[2]], [{ id: 'fearmonger', team: 'minion', hooks: {} }]);
  h.state.players[2]!.role = 'fearmonger';
  await h.poison();
  await h.ctx(3).interactions.onTargetsChosen([h.state.players[1]!]);
  await h.ctx(5).update(draft => { draft.effects.purify(1); });
  h.state.dayNumber++;
  await h.ctx(3).interactions.onTargetsChosen([h.state.players[3]!]);
  const notices = h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'abilityChoice');
  expect(notices).toMatchObject([{ audience: { kind: 'seat', seat: 1 }, event: { actualMessage: { players: [{ seat: 4 }] } } }]);
  expect(await h.vote()).toMatchObject({ immediateExecution: { seat: 2 } });
});
it('a Fearmonger choice is privately shared and excludes that target from Vizier execution', async () => {
  const h = fixture('vizier', [], [{ id: 'fearmonger', team: 'minion', hooks: {} }]);
  h.state.players[2]!.role = 'fearmonger';
  await h.ctx(3).interactions.onTargetsChosen([h.state.players[1]!]);
  expect(h.state.journal.entries.some(entry => entry.audience.kind === 'seat' && entry.audience.seat === 1
    && entry.event.type === 'information.received' && entry.event.actualMessage.type === 'abilityChoice')).toBe(true);
  expect(await h.vote()).toEqual({ immediateExecution: null });
});
it('a Magician is immune to a Vizier immediate execution', async () => {
  const h = fixture('vizier', [], [magician]); h.state.players[1]!.role = 'magician';
  expect(await h.vote()).toEqual({ immediateExecution: null });
});
it('a Politician can register evil to a Vizier through the ordinary registration gateway', async () => {
  const h = fixture('vizier', [{ alignment: 'evil' }], [politician]);
  h.state.players[2]!.role = 'politician';
  expect((await h.ctx().registration.identity(h.state.players[2]!, 'alignment', 'selectedRole')).alignment).toBe('evil');
});

it('a Philosopher acquiring Banshee receives actual and public repeatable dead rights after a Demon death', async () => {
  const h = fixture('philosopher', ['banshee', { confirmed: true }], [philosopher]); h.state.phase = 'night';
  await philosopher.hooks.onFirstNight!(Object.assign(h.ctx(), { nightNumber: 1 }) as NightContext);
  await h.kill(1, true);
  expect(h.policies.actual(1)).toMatchObject({ allowWhileDead: true, maxVotesPerNomination: 2 });
  expect(h.policies.public(1)).toMatchObject({ allowWhileDead: true, maxVotesPerNomination: 2 });
});
it('a Philosopher acquiring Golem cannot nominate again after its one accepted nomination', async () => {
  const h = fixture('philosopher', ['golem', { confirmed: true }], [philosopher]); h.state.phase = 'night';
  await philosopher.hooks.onFirstNight!(Object.assign(h.ctx(), { nightNumber: 1 }) as NightContext);
  h.state.phase = 'day'; await h.nominate(2);
  expect(h.state.players[1]!.alive).toBe(false);
  h.state.dayNumber++; delete h.state.dayState.acceptedNomination;
  expect(h.policies.actual(1).maxNominationsPerDay).toBe(0);
  expect(h.policies.public(1).maxNominationsPerDay).toBe(0);
  await expect(h.nominate(3)).rejects.toThrow();
});
it('a Fearmonger impaired at choice time does not create a restriction after recovery', async () => {
  const h = fixture('vizier', [[2]], [{ id: 'fearmonger', team: 'minion', hooks: {} }]); h.state.players[2]!.role = 'fearmonger';
  await h.ctx(5).update(d => { d.effects.create({ target: 3, kind: 'poisoned' }); });
  await h.ctx(3).interactions.onTargetsChosen([h.state.players[1]!]);
  await h.ctx(5).update(d => { d.effects.purify(3); });
  expect(await h.vote()).toMatchObject({ immediateExecution: { seat: 2 } });
});
it('a storyteller-carried actual Vizier never announces a nonexistent player seat', async () => {
  const h = fixture('plain'); await h.ctx().grantAbility!({ seat: 0, role: 'vizier' });
  expect(h.state.journal.entries.some(entry => entry.event.type === 'ability.announced' && entry.event.text.includes('0号'))).toBe(false);
});
it('a simulated granted Vizier does not publicly announce a true role', async () => {
  const h = fixture('plain'); await h.ctx().grantAbility!({ role: 'vizier', mode: 'simulated' });
  await h.bus.emit({type: 'dawn'});
  expect(h.state.journal.entries.some(entry => entry.event.type === 'ability.announced')).toBe(false);
});
it('an ineffective Philosopher Golem never acquires an actual nomination limit', async () => {
  const h = fixture('philosopher', ['golem', { confirmed: true }], [philosopher]); h.state.phase = 'night'; await h.poison();
  await philosopher.hooks.onFirstNight!(Object.assign(h.ctx(), {nightNumber: 1}) as NightContext);
  h.state.phase = 'day'; await h.nominate(2);
  expect(h.state.players[1]!.alive).toBe(true);
  expect(h.policies.actual(1).maxNominationsPerDay).toBe(1);
});
it('a silenced Fearmonger no longer forbids its previously selected target', async () => {
  const h = fixture('vizier', [[2]], [{id: 'fearmonger', team: 'minion', hooks: {}}]); h.state.players[2]!.role = 'fearmonger';
  await h.ctx(3).interactions.onTargetsChosen([h.state.players[1]!]);
  await h.ctx(5).silenceAbility(h.state.players[2]!);
  expect(await h.vote()).toMatchObject({immediateExecution: {seat: 2}});
});
it('Banshee public rights survive changes to the displayed announcement wording', async () => {
  const h = fixture('banshee'); await h.kill(1, true);
  h.state.journal.entries = h.state.journal.entries.map(entry => entry.event.type === 'ability.announced'
    ? {...entry, event: {...entry.event, text: 'Translated public announcement'}} : entry);
  expect(h.policies.public(1)).toMatchObject({allowWhileDead: true, maxVotesPerNomination: 2});
});
