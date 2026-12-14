import { expect, it } from 'vitest';
import type { DayAbilityKnowledgeInput, JournalEntry, JournalEvent } from '@ticktale/core';
import { journalCategory, projectKnownDayAbilities } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

function entry(seq: number, event: JournalEvent, day = 1, phase: 'day' | 'night' = 'day'): JournalEntry {
  return { id: `visible-${seq}`, seq, day, phase, category: journalCategory(event),
    audience: event.type === 'public.claim' || event.type === 'life.announced' || event.type === 'nomination.made' ? { kind: 'public' } : { kind: 'seat', seat: 1 }, event };
}
function project(role: string, entries: readonly JournalEntry[] = [], day = 1, publiclyAlive = true, raisedSeats: readonly number[] = [], identityOrigin?: DayAbilityKnowledgeInput['identityOrigin']) {
  return projectKnownDayAbilities(createOfficialRegistry(), { seat: 1, role, entries, day, publiclyAlive, raisedSeats, identityOrigin });
}
const identity = (role: string): JournalEvent => ({ type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role, alignment: 'good' } });

it('Artist and Fisherman show consumed uses only after an owner receipt', () => {
  expect(project('artist', [entry(1, identity('artist')), entry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'artistAnswer', question: '?', answer: 'yes' } })]).abilities).toMatchObject([{ role: 'artist', remaining: 0 }]);
  expect(project('fisherman', [entry(1, identity('fisherman'))]).abilities).toMatchObject([{ role: 'fisherman', remaining: 1 }]);
});

it('Philosopher delegates the new acquisition made before the public revival announcement', () => {
  const entries = [entry(1, identity('philosopher'), 0, 'night'),
    entry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'philosopher', choiceKind: 'role', selection: { role: 'artist' } }, 0, 'night'),
    entry(3, { type: 'life.announced', seat: 1, alive: false }),
    entry(4, { type: 'choice.made', chooserSeat: 1, displayRole: 'philosopher', choiceKind: 'role', selection: { role: 'fisherman' } }, 1, 'night'),
    entry(5, { type: 'life.announced', seat: 1, alive: true }, 2)];
  expect(project('philosopher', entries, 2).abilities).toMatchObject([{ role: 'fisherman', epoch: 'visible-4', remaining: 1 }]);
  expect(project('philosopher', entries.filter(value => value.seq !== 4), 2).abilities).toEqual([]);
});

it('Slayer and Virgin consume known uses from public performance or nomination without private state', () => {
  const shot = entry(3, { type: 'public.claim', seat: 1, claim: { type: 'slayer', target: 2, intentId: 'shot' } });
  expect(project('slayer', [entry(1, identity('slayer')), shot]).remaining).toBe(0);
  expect(project('slayer', [entry(1, identity('slayer')), entry(2, { type: 'life.announced', seat: 1, alive: false }), shot], 1, false).remaining).toBe(1);
  expect(project('virgin', [entry(1, identity('virgin')), entry(2, { type: 'nomination.made', nominator: 2, nominee: 1 })]).remaining).toBe(0);
});

it('Juggler exposes five first-day units and a zero known quota on later days', () => {
  const entries = [entry(1, identity('juggler'), 1, 'night'), entry(2, { type: 'public.claim', seat: 1, claim: { type: 'roleGuess', guesses: [{ target: { seat: 2 }, role: 'imp' }, { target: { seat: 3 }, role: 'sage' }] } }, 2)];
  entries.push(entry(3, { type: 'public.claim', seat: 1, claim: { type: 'roleGuess', ability: 'damsel', guesses: [{ target: { seat: 3 }, role: 'damsel' }] } }, 2));
  expect(project('juggler', entries, 2)).toMatchObject({ abilities: [{ firstDay: 2, remaining: 3 }], declarationRemaining: { juggler: 3 } });
  expect(project('juggler', entries, 3).declarationRemaining).toEqual({ juggler: 0 });
});

it('Klutz uses public death and reopens after revival and a new death', () => {
  const entries = [entry(1, identity('klutz')), entry(2, { type: 'life.announced', seat: 1, alive: false }), entry(3, { type: 'public.claim', seat: 1, claim: { type: 'custom', tag: 'klutz', text: '2' } })];
  expect(project('klutz', entries, 1, false).abilities).toMatchObject([{ remaining: 0, publiclyDead: true }]);
  entries.push(entry(4, { type: 'life.announced', seat: 1, alive: true }, 2), entry(5, { type: 'life.announced', seat: 1, alive: false }, 2));
  expect(project('klutz', entries, 2, false).abilities).toMatchObject([{ remaining: 1, publiclyDead: true }]);
});

it('Butler projects the publicly chosen master and public raised hand even when no true effect exists', () => {
  const entries = [entry(1, identity('butler')), entry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'butler', choiceKind: 'player', selection: { seats: [2] } }, 0, 'night')];
  expect(project('butler', entries, 1, true, [2]).vote).toEqual({ master: 2, unlocked: true });
  expect(project('butler', entries, 1, true, []).vote).toEqual({ master: 2, unlocked: false });
});

it('Butler retains the known master across a public revival until another choice arrives', () => {
  const entries = [entry(1, identity('butler')), entry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'butler', choiceKind: 'player', selection: { seats: [2] } }, 0, 'night'),
    entry(3, { type: 'life.announced', seat: 1, alive: false }), entry(4, { type: 'life.announced', seat: 1, alive: true }, 2)];
  expect(project('butler', entries, 2, true, [2]).vote).toEqual({ master: 2, unlocked: true });
});

it('an authorized identity boundary drops a previous Butler master without inventing an identity receipt', () => {
  const entries = [entry(1, identity('butler')), entry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'butler', choiceKind: 'player', selection: { seats: [2] } }, 0, 'night')];
  const changed = { id: 'known-identity-next', seq: 2, day: 2, phase: 'day' as const };
  expect(project('butler', entries, 2, true, [2], changed).vote).toEqual({ master: null, unlocked: false });
  entries.push(entry(3, { type: 'choice.made', chooserSeat: 1, displayRole: 'butler', choiceKind: 'player', selection: { seats: [3] } }, 2, 'night'));
  expect(project('butler', entries, 3, true, [3], changed).vote).toEqual({ master: 3, unlocked: true });
});

it('a known identity boundary supplies the new resource epoch and first-day timing', () => {
  const changed = { id: 'known-identity-next', seq: 2, day: 3, phase: 'night' as const };
  const entries = [entry(1, identity('artist')), entry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'artistAnswer', question: '?', answer: 'yes' } })];
  expect(project('artist', entries, 4, true, [], changed).abilities).toMatchObject([{ remaining: 1, epoch: 'known-identity-next' }]);
  expect(project('juggler', entries, 4, true, [], changed).abilities).toMatchObject([{ remaining: 5, epoch: 'known-identity-next', firstDay: 4 }]);
});

it('a known Philosopher identity boundary cannot reuse an earlier acquisition', () => {
  const entries = [entry(1, identity('philosopher')), entry(2, { type: 'choice.made', chooserSeat: 1, displayRole: 'philosopher', choiceKind: 'role', selection: { role: 'artist' } }, 0, 'night')];
  expect(project('philosopher', entries, 2, true, [], { id: 'new-philosopher', seq: 2, day: 2, phase: 'day' }).abilities).toEqual([]);
});

it('declaration policies retain disguise-safe dead admission, shared quotas and interrupt permissions', () => {
  const registry = createOfficialRegistry();
  const shot = registry.get('slayer')!.dayAbilities!.declarations![0]!;
  expect(shot.matches({ type: 'slayer', target: 2, intentId: 'fake' })).toBe(true);
  expect(shot).toMatchObject({ allowDead: true, interrupts: ['debate', 'vote'], quota: { key: 'slayer', limit: 1 }, logResolution: true });
  const klutz = registry.get('klutz')!.dayAbilities!.declarations![0]!;
  expect(klutz.quota?.key).toBe('custom');
  const gossip = registry.get('gossip')!.dayAbilities!.declarations![0]!;
  expect(gossip.matches({ type: 'statement', text: '?' })).toBe(true);
  expect(gossip.matches({ type: 'custom', tag: 'gossip', text: '?' })).toBe(true);
  expect(gossip.matches({ type: 'custom', tag: 'other' })).toBe(false);
});

it('actual day resources delegate through real and simulated borrowed abilities', async () => {
  const registry = createOfficialRegistry();
  const state = testState('day', 1, [testPlayer(1, { role: 'philosopher' }), testPlayer(2, { role: 'drunk' }), testPlayer(3, { role: 'imp', alignment: 'evil' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway(['artist',
    { reference: { type: 'artistAnswer', question: '?', answer: 'yes' }, message: { type: 'artistAnswer', question: '?', answer: 'no' } }], { autoConfirm: true }));
  const philo = host.factory.buildContext(state.players[0]!);
  const slayerGrant = await philo.grantAbility!({ role: 'slayer', statePath: ['philosopherAbility'] });
  await philo.update(d => { d.state.philosopher = { role: 'slayer', effective: true, grant: slayerGrant.id }; d.state.philosopherAbility = { usesRemaining: { slayer: 0 } }; });
  expect(registry.get('slayer')!.dayAbilities!.actual!(host.factory.buildGrantedContext!(slayerGrant), 'slayer')).toEqual({ eligible: false, remaining: 0 });
  const drunk = host.factory.buildContext(state.players[1]!);
  await registry.get('drunk')!.hooks.onSetup!(drunk);
  expect(registry.get('drunk')!.dayAbilities!.actual!(drunk, 'artist')).toEqual({ eligible: true, remaining: 1 });
  await registry.get('drunk')!.hooks.onPrivateVisit!(drunk, { player: { seat: 2, alive: true }, request: { type: 'artist', question: '?' } });
  expect(registry.get('drunk')!.dayAbilities!.actual!(drunk, 'artist')).toEqual({ eligible: false, remaining: 0 });
  const demon = host.factory.buildContext(state.players[2]!);
  await demon.kill({ seat: 2, alive: true });
  await demon.revive({ seat: 2, alive: false });
  expect(registry.get('drunk')!.dayAbilities!.actual!(drunk, 'artist')).toEqual({ eligible: true, remaining: 1 });
  await demon.kill({ seat: 1, alive: true });
  await demon.revive({ seat: 1, alive: false });
  expect(state.grantedAbilities?.find(item => item.id === slayerGrant.id)).toBeUndefined();
});

it('Saint preview follows the delegated ability mode instead of promising a simulated loss', () => {
  const registry = createOfficialRegistry();
  const state = testState('day', 1, [testPlayer(1, { role: 'philosopher' })]);
  const ctx = createTestHost(state, registry).factory.buildContext(state.players[0]!);
  expect(registry.get('saint')!.dayAbilities!.preview!(ctx.simulate('saint', ['simulation'])).join('')).toContain('本次不会触发');
});
