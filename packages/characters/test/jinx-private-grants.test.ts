import { expect, it } from 'vitest';
import { projectGameView, projectKnownDayAbilities, recordGameEvent, type NightContext } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

function fixture(roles: string[], answers: unknown[]) {
  const registry = createOfficialRegistry();
  const state = testState('day', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alignment: ['demon', 'minion'].includes(registry.get(role)!.team) ? 'evil' : 'good',
  })));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const ctx = (seat: number) => host.factory.buildContext(state.players[seat - 1]!);
  const read = (seat?: number) => projectGameView(state, seat ? { kind: 'player', seat } : { kind: 'spectator' }).journal
    .flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  return { registry, state, host, ctx, read };
}

function cannibalVote(h: ReturnType<typeof fixture>, voteVisibility: 'public' | 'blind' = 'public') {
  return projectKnownDayAbilities(h.registry, {
    seat: 1, role: 'cannibal', day: 2, entries: h.state.journal.entries, publiclyAlive: true, voteVisibility,
  }).vote;
}

it('keeps the original Minion identity and grants the actual Scarlet Woman succession privately', async () => {
  const h = fixture(['plaguedoctor', 'assassin', 'imp', 'chef', 'monk', 'soldier'], ['scarlet-woman', [2]]);
  await h.ctx(3).kill(h.ctx(1).self);
  expect(h.ctx(2).self.role).toBe('assassin');
  expect(h.ctx(2).abilityIsEffective(h.ctx(2).self, 'scarlet-woman')).toBe(true);
  const message = { type: 'abilityGrant', role: 'scarlet-woman', direction: 'received' };
  expect(h.read(2)).toEqual([message]);
  for (const seat of [undefined, 1, 3, 4, 5, 6]) expect(h.read(seat)).toEqual([]);
  await h.ctx(4).kill(h.ctx(3).self);
  expect(h.ctx(2).self.role).toBe('imp');
  expect(h.read(2)[0]).toEqual(message);
});

it('privately tells the Cannibal about the Butler grant and runs the next master choice', async () => {
  const h = fixture(['cannibal', 'butler', 'imp', 'soldier'], [[4]]);
  await h.ctx(3).kill(h.ctx(2).self);
  await h.registry.get('cannibal')!.hooks.onExecution!(h.ctx(1), { player: h.ctx(2).self, died: true,
    deceasedIdentity: { role: 'butler', team: 'outsider', alignment: 'good' } });
  expect(h.read(1)).toEqual([{ type: 'abilityGrant', role: 'butler', direction: 'received' }]);
  expect(h.read(2)).toEqual([]);
  expect(h.read()).toEqual([]);
  const grant = h.state.grantedAbilities!.find(item => item.role === 'butler')!;
  expect(grant).toMatchObject({ mode: 'actual', seat: 1 });
  h.state.phase = 'night';
  const ctx = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 2 }) as NightContext;
  await h.registry.get('butler')!.hooks.onNight!(ctx);
  expect(ctx.state.butler).toMatchObject({ master: { seat: 4 } });
  h.state.phase = 'day';
  recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'execution.resolved', seat: 4, died: false } });
  expect(cannibalVote(h)).toEqual({ master: 4, unlocked: false });
  expect(cannibalVote(h, 'blind')).toEqual({ master: 4, unlocked: true });
  recordGameEvent(h.state, { audience: { kind: 'seat', seat: 1 }, event: { type: 'information.received',
    recipientSeat: 1, channel: 'ability', actualMessage: { type: 'abilityGrant', role: 'butler', direction: 'received' } } });
  expect(cannibalVote(h)).toEqual({ master: null, unlocked: false });
});

it('does not record a simulated Butler as a real extra ability', async () => {
  const h = fixture(['cannibal', 'assassin', 'imp', 'monk'], ['butler', [4]]);
  await h.ctx(3).kill(h.ctx(2).self);
  await h.registry.get('cannibal')!.hooks.onExecution!(h.ctx(1), { player: h.ctx(2).self, died: true,
    deceasedIdentity: { role: 'assassin', team: 'minion', alignment: 'evil' } });
  expect(h.state.grantedAbilities).toMatchObject([{ role: 'butler', mode: 'simulated', hiddenFromOwner: true }]);
  expect(h.read(1)).toEqual([]);
  h.state.phase = 'night';
  const ctx = Object.assign(h.host.factory.buildGrantedContext!(h.state.grantedAbilities![0]!), { nightNumber: 2 }) as NightContext;
  await h.registry.get('butler')!.hooks.onNight!(ctx);
  const choice = projectGameView(h.state, { kind: 'player', seat: 1 }).journal.find(entry => entry.event.type === 'choice.made');
  expect(choice?.event).toMatchObject({ displayRole: 'cannibal', selection: { seats: [4] } });
  expect(cannibalVote(h)).toBeUndefined();
});
